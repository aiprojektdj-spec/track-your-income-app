// Tests fuer Server-StB-UI (ServerStore.foreignLoad/Unload, StbShare) und api/data.js StB-Endpunkte
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function loadServerStore(fetchMock) {
    const ls = {};
    const storeCache = {};
    const deletedKeys = [];
    let applied = null;
    const ctx = {
        console,
        setTimeout: () => 0,
        clearTimeout: () => 0,
        setInterval: () => 0,
        localStorage: {
            getItem: (k) => (k in ls ? ls[k] : null),
            setItem: (k, v) => { ls[k] = String(v); },
            removeItem: (k) => { delete ls[k]; }
        },
        navigator: { onLine: true },
        fetch: fetchMock,
        Store: {
            _cache: storeCache,
            syncApplyKeys: (m) => { applied = m; Object.assign(storeCache, m); },
            _idbDelete: (k) => { deletedKeys.push(k); }
        },
        ServerAbbild: require(path.join(root, 'js/server-abbild.js')),
        module: { exports: {} },
        exports: {}
    };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'js/server-store.js'), 'utf8'), ctx);
    return { ServerStore: ctx.module.exports, ls, storeCache, deletedKeys, getApplied: () => applied };
}

(async () => {
    // 1. ServerStore.foreignLoad paginiert, baut Listen ueber ord__ auf, laesst geloescht weg und aktiviert keinen Spiegel
    let calls = [];
    const env1 = loadServerStore(async (url, opts) => {
        const body = JSON.parse(opts.body);
        calls.push(body);
        if (body.seq === 0) {
            return {
                status: 200,
                json: async () => ({
                    seq: 3, bis: 2, mehr: true,
                    rows: [
                        { t: 'r', art: 'sales', id: 's1', data: { id: 's1', betrag: 10 }, geloescht: false },
                        { t: 'r', art: 'sales', id: 's2', data: { id: 's2', betrag: 20 }, geloescht: true }
                    ]
                })
            };
        }
        return {
            status: 200,
            json: async () => ({
                seq: 3, bis: 3, mehr: false,
                rows: [
                    { t: 's', key: 'ord__sales', data: ['s1'] },
                    { t: 's', key: 'company_name', data: 'Mandant GmbH' }
                ]
            })
        };
    });

    env1.ls.oyi_companies = JSON.stringify([{ id: 'co_eigene', name: 'Eigene' }]);
    const co = await env1.ServerStore.foreignLoad({ id: 'co_mandant1', name: 'Mandant GmbH', farbe: 'javascript:alert(1)' });
    assert.equal(co._readonly, true);
    assert.equal(co._source, 'server');
    assert.equal(co.farbe, '#10b981');
    assert.equal(calls.length, 2);
    assert.equal(env1.ServerStore.aktiv('co_mandant1'), false, 'kein Spiegel fuer StB-Mandant');
    assert.deepEqual(JSON.parse(env1.storeCache.co_mandant1__reselling_sales), [{ id: 's1', betrag: 10 }]);
    assert.equal(JSON.parse(env1.storeCache.co_mandant1__reselling_company_name), 'Mandant GmbH');

    // Kollision mit eigener Firma abweisen
    await assert.rejects(() => env1.ServerStore.foreignLoad({ id: 'co_eigene', name: 'Kollision' }), /Kollision/);

    // 2. foreignUnload entfernt nur server-_readonly Firma und ihre Keys
    env1.ServerStore.foreignUnload();
    const restCos = JSON.parse(env1.ls.oyi_companies);
    assert.deepEqual(restCos.map((c) => c.id), ['co_eigene']);
    assert.equal('co_mandant1__reselling_sales' in env1.storeCache, false);
    assert.ok(env1.deletedKeys.includes('co_mandant1__reselling_sales'));

    // Mandantenwechsel ohne Verlassen: Daten von A verschwinden, Cloud-Mandant bleibt gelistet
    await env1.ServerStore.foreignLoad({ id: 'co_mandant1' });
    env1.ls.oyi_companies = JSON.stringify(JSON.parse(env1.ls.oyi_companies).concat({ id: 'co_cloud', _readonly: true }));
    await env1.ServerStore.foreignLoad({ id: 'co_mandant2' });
    assert.deepEqual(JSON.parse(env1.ls.oyi_companies).map((c) => c.id).sort(), ['co_cloud', 'co_eigene', 'co_mandant2']);
    assert.equal(Object.keys(env1.storeCache).some((k) => k.startsWith('co_mandant1__')), false);

    // 3. StbShare.checkGrants kombiniert /api/sync und /api/data
    const stbCtx = {
        console,
        crypto: require('node:crypto').webcrypto,
        TextEncoder,
        btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
        atob: (s) => Buffer.from(s, 'base64').toString('binary'),
        localStorage: {
            getItem: (k) => (k === 'whop_access_token' ? 'tok_1' : null),
            setItem: () => {},
            removeItem: () => {}
        },
        fetch: async (url) => {
            if (url === '/api/sync') {
                return { status: 403, json: async () => ({ error: 'pro_required' }) };
            }
            if (url === '/api/data') {
                return {
                    status: 200,
                    json: async () => ({
                        firmen: [
                            { id: 'co_own', rolle: 'owner' },
                            { id: 'co_stb', rolle: 'stb_lesen', name: 'Mandant' }
                        ]
                    })
                };
            }
            throw new Error('unexpected url ' + url);
        },
        module: { exports: {} },
        exports: {}
    };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'js/stb-share.js'), 'utf8'), stbCtx);
    const grants = await stbCtx.module.exports.checkGrants();
    assert.equal(grants.length, 1);
    assert.equal(grants[0].id, 'co_stb');

    // einloesen: kein "for update" auf stb_einladungen - Postgres wendet dabei die UPDATE-Policy an,
    // eingeloeste/abgelaufene Codes waeren unsichtbar ('ungueltig' statt 'abgelaufen')
    const sql = fs.readFileSync(path.join(root, 'supabase/migrations/20261202000001_r7_stb_rolle.sql'), 'utf8');
    const einloesen = sql.slice(sql.indexOf('function stb_einladung_einloesen'), sql.indexOf('function stb_mitglieder_lesen'));
    assert.ok(!/for update\s*;/i.test(einloesen), 'einloesen darf nicht mit for update lesen');
    assert.ok(/update stb_einladungen[\s\S]*?eingeloest_am is null[\s\S]*?if not found/.test(einloesen), 'Einloesen muss atomar sein');

    assert.ok(/set widerrufen_am = now\(\)\s+where company_id = p_company and widerrufen_am is null and eingeloest_am is null/.test(sql),
        'offene Einladungen muessen widerrufbar sein');

    // Eigene Firma: Pruefung vor dem Verbrauchen des Codes
    assert.ok(einloesen.indexOf("'eigene_firma'") > 0 && einloesen.indexOf("'eigene_firma'") < einloesen.indexOf('update stb_einladungen'), 'Owner darf eigenen Code nicht verbrauchen');
    const widerruf = sql.slice(sql.indexOf('function stb_zugang_widerrufen'));
    assert.ok(/update stb_einladungen set widerrufen_am = now\(\)/.test(widerruf), 'Widerruf entwertet die Einladung');

    const dataJs = fs.readFileSync(path.join(root, 'api/data.js'), 'utf8');
    assert.ok(/randomBytes\(8\)/.test(dataJs) && /STB-\[0-9A-F\]\{16\}/.test(dataJs), 'Code hat 64 Bit');
    assert.ok(/stb_zugang_widerrufen[\s\S]{0,500}store\.revokeGrant\(userId, stbUser\)/.test(dataJs), 'Widerruf beendet auch den E2E-Grant');

    // 4. Nach 403 wird der Mandanten-Spiegel entfernt, bei Serverfehler nicht
    for (const [status, erwartet] of [[403, 1], [500, 0], [200, 0]]) {
        let entladen = 0;
        const ls = { oyi_companies: JSON.stringify([{ id: 'co_m', _readonly: true, _source: 'server' }]) };
        const ctx = {
            console,
            localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } },
            fetch: async () => ({ status, json: async () => ({}) }),
            ServerStore: { foreignUnload: () => { entladen++; } },
            location: { reload: () => {} },
            TextEncoder,
            module: { exports: {} }, exports: {}
        };
        vm.runInNewContext(fs.readFileSync(path.join(root, 'js/stb-share.js'), 'utf8'), ctx);
        await ctx.module.exports.pruefeServerZugang();
        assert.equal(entladen, erwartet, 'Status ' + status);
    }

    console.log('✓ test-stb-server-ui.js: alle Pruefungen bestanden');
})();
