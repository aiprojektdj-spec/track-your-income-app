// Review-Befunde zu Loeschlauf, Export und StB-Einladung:  node test/test-review-nachlauf.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const ok = (m) => console.log('✓ ' + m);

(async () => {
    // 1: Einladungscode auf dem Kaufbildschirm einloesbar
    const gate = read('js/whop-auth.js').split('function _showNoMembershipScreen')[1].split('function _injectWidget')[0];
    assert.ok(/id="stbRedeemCode"/.test(gate) && /data-action="stb-redeem"/.test(gate) && /id="stbRedeemStatus"/.test(gate), '1 Eingabe fehlt');
    const felder = { stbRedeemCode: { value: 'stb-0123abcd4567ef89' }, stbRedeemStatus: { textContent: '' } };
    let reload = 0, antwort = { status: 'ungueltig' };
    const ctx = {
        console, TextEncoder, TextDecoder, module: { exports: {} }, localStorage: { getItem: () => 'tok', setItem() {}, removeItem() {} },
        document: { getElementById: (id) => felder[id] || null },
        location: { reload: () => { reload++; } },
        fetch: async () => ({ status: 200, json: async () => antwort })
    };
    vm.runInNewContext(read('js/stb-share.js'), ctx);
    await ctx.module.exports._redeemCode();
    assert.ok(/nicht gefunden/.test(felder.stbRedeemStatus.textContent) && !reload, '1 Fehler sichtbar');
    antwort = { status: 'ok', company_id: 'co_1' };
    await ctx.module.exports._redeemCode();
    assert.strictEqual(reload, 1, '1 nach Erfolg neu laden');
    ok('1 Einladungscode am Gate');

    // 3: Rueckkehrer
    const mig = read('supabase/migrations/20261203000001_loeschung_server.sql');
    const rest = mig.split('function sync_server_rest_loeschen')[1].split('$$;')[0];
    assert.ok(/suspended_reason = '', status = '', anonymisiert_am = now\(\)/.test(rest), '3 Status leeren');
    const trig = mig.split('function sync_admin_payments_anonym')[1].split('end $$;')[0];
    assert.ok(/new\.created_at is null or new\.created_at <= m\.anonymisiert_am/.test(trig), '3 nur alte Zahlungen');
    ok('3 Rueckkehrer (statisch, ohne DB)');

    // 4: negative Zahlen bleiben Zahlen
    const buildCSV = new Function('return ({' + read('js/utils.js').match(/\n    buildCSV\(rows\) \{[\s\S]*?\n    \},/)[0] + '}).buildCSV')();
    const zeile = buildCSV([['-12,5', -3, '-1+2', '-A1', '=1', '+49', '@x']]).slice(1).split(';');
    assert.deepStrictEqual(zeile, ['"-12,5"', '-3', "'-1+2", "'-A1", "'=1", "'+49", "'@x"]);
    ok('4 negative Zahlen ohne Apostroph');

    // 6: grosse pull-Antwort geht gzip raus
    process.env.SUPABASE_URL = 'https://x.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
    const db = require('../api/_db.js'), auth = require('../api/_auth.js'), store = require('../api/_sync-store.js');
    auth.pruefe = async () => ({ ok: true, userId: 'user_A', pro: true });
    store.configProblem = () => 'aus';
    let gross = 'x'.repeat(5e6);
    const rufe = [];
    db.rpc = async (n, a) => { rufe.push(n); return n === 'aenderungen_seit' ? { rows: [gross], mehr: false } : { status: 'ok' }; };
    const handler = require('../api/data.js');
    const ruf = async (body, kopf) => {
        const res = { h: {}, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; },
                      json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
        await handler({ method: 'POST', headers: kopf || {}, body }, res);
        return res;
    };
    let r = await ruf({ action: 'pull', company: 'co_1' }, { 'accept-encoding': 'gzip, br' });
    assert.strictEqual(r.h['Content-Encoding'], 'gzip');
    assert.strictEqual(JSON.parse(zlib.gunzipSync(r.body)).rows[0].length, 5e6);
    r = await ruf({ action: 'pull', company: 'co_1' });
    assert.ok(!r.h['Content-Encoding'] && r.body.rows, '6 ohne accept-encoding unveraendert');
    ok('6 grosse Antwort komprimiert');

    // 7: offene Einladungen widerrufen
    r = await ruf({ action: 'stb_einladungen_widerrufen', company: 'co_1' });
    assert.ok(r.code === 200 && rufe.includes('stb_einladungen_widerrufen'), '7 Endpunkt');
    const r7 = read('supabase/migrations/20261202000001_r7_stb_rolle.sql');
    assert.ok(/set widerrufen_am = now\(\)\s+where company_id = p_company and widerrufen_am is null and eingeloest_am is null/.test(r7), '7 SQL');
    assert.ok(/alter function stb_einladungen_widerrufen\(text, text\)\s+owner to stackr_app/.test(r7), '7 Eigentuemer');
    assert.ok(/grant execute on function stb_einladungen_widerrufen\(text, text\)\s+to service_role/.test(r7), '7 grant');
    assert.ok(/data-action="stb-revoke-invites"/.test(read('js/stb-share.js')), '7 Knopf');
    ok('7 offene Einladungen widerrufbar');

    // 8: server_loeschen mit laengerem Limit
    let limit;
    const nix = async () => [];
    await require('../api/_loeschung.js')._intern.loescheNutzer('user_B', {
        db: { rpc: async (n, a, t) => { if (n === 'server_loeschen') limit = t; } },
        store: { listScopesAlle: nix, del: nix, clearScopes: nix, listGranteesBy: nix, listGrantsFor: nix, delPubkey: nix },
        storage: { sweep: nix }
    }, 0);
    assert.ok(limit >= 30000, '8 Limit ' + limit);
    ok('8 laengeres Limit fuer server_loeschen');
})().catch((e) => { console.error(e); process.exit(1); });
