// E5 (Server-Audit-Log auf Zweitgeraeten, StB und Z3-Export) + I5 Device-Reset IDB-Cleanup
//   node test/test-protokoll-server-audit.js
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const { ladeModule } = require('./_lade-module.js');

function mkStorage(init) {
    const m = new Map(init || []);
    return {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k)
    };
}

let pass = 0;
function ok(msg) { pass++; console.log('✓ ' + msg); }

(async () => {
    const browserEintrag = {
        id: 'aud_1', timestamp: '2026-10-01T10:00:00.000Z', _dev: 'dev_a',
        action: 'erstellt', entityType: 'einkauf', entityId: 'p1',
        oldValues: null, newValues: { beschreibung: 'Sneaker' }, details: 'Alt-Browser-Eintrag',
        prevHash: 'GENESIS', checksum: 'cs1'
    };
    const h0 = '0'.repeat(64);
    const h1 = crypto.createHash('sha256').update('1').digest('hex');
    const h2 = crypto.createHash('sha256').update('2').digest('hex');
    const serverRows = [
        { seq: 1, ts: '2026-10-28T09:00:00Z', user_id: 'u1', aktion: 'browser_audit', art: 'einkauf', entity_id: 'p1', alt: null, neu: browserEintrag, details: JSON.stringify(browserEintrag), prev_hash: h0, hash: h1 },
        { seq: 2, ts: '2026-12-01T11:30:00Z', user_id: 'u1', aktion: 'anlegen', art: 'sales', entity_id: 's1', alt: null, neu: { datum: '2026-12-01', verkaufspreis: 120 }, details: null, prev_hash: h1, hash: h2 }
    ];

    const calls = [];
    const toasts = [];
    const files = [];
    const ls = mkStorage([
        ['oyi_companies', JSON.stringify([{ id: 'co_s', name: 'Server GmbH' }])],
        ['oyi_active_company', 'co_s']
    ]);
    const dom = {
        auditFilterAction: { value: '', addEventListener() {} },
        auditFilterEntity: { value: '', addEventListener() {} },
        auditFilterVon: { value: '', addEventListener() {} },
        auditFilterBis: { value: '', addEventListener() {} },
        auditVerifyBtn: { _handlers: {}, addEventListener(ev, fn) { this._handlers[ev] = fn; } },
        z3Von: { value: '2026' },
        z3Bis: { value: '2026' },
        content: { innerHTML: '' }
    };

    const ctx = ladeModule(['js/store.js', 'js/server-abbild.js', 'js/server-store.js', 'js/rechnung-summen.js', 'js/protokoll.js'], {
        localStorage: ls,
        fetch: async (url, o) => {
            const b = JSON.parse(o.body);
            calls.push(b);
            if (b.action === 'audit') {
                const rest = serverRows.filter((r) => r.seq > (b.seq || 0));
                return { status: 200, json: async () => ({ bis: rest.length ? rest[rest.length - 1].seq : b.seq, mehr: false, rows: rest }) };
            }
            return { status: 200, json: async () => ({}) };
        },
        setTimeout: () => 0,
        clearTimeout: () => {},
        crypto: crypto.webcrypto,
        TextEncoder,
        navigator: { onLine: true },
        document: {
            addEventListener() {},
            readyState: 'complete',
            getElementById: (id) => dom[id] || null,
            querySelectorAll: () => []
        },
        Utils: {
            escapeHtml: (s) => String(s == null ? '' : s),
            formatDate: (s) => String(s || '').slice(0, 10),
            todayISO: () => '2026-12-08',
            showToast: (m, t) => toasts.push({ m, t }),
            buildCSV: (rows) => ({ __rows: rows }),
            downloadBytes: () => {},
            downloadFile: () => {}
        },
        StackrZip: {
            build: (dateien) => {
                dateien.forEach((d) => files.push(d));
                return new Uint8Array([1, 2]);
            }
        },
        App: { showModal: () => {}, closeModal: () => {}, currentPage: 'protokoll', navigate: () => {} },
        RechnungSummen: require('../js/rechnung-summen.js')
    });

    const { Store, ServerStore, Protokoll } = ctx;
    Store._companyId = 'co_s';
    Store._cache = {
        'co_s__audit_log': '[]', // Zweitgeraet: lokales Log leer!
        'co_s__reselling_sales': JSON.stringify([{ id: 's1', datum: '2026-12-01', verkaufspreis: 120 }])
    };
    ls.setItem(ServerStore.LS_FIRMEN, JSON.stringify(['co_s']));
    ServerStore._setzeFuehrt('co_s', true);

    assert.strictEqual(Protokoll._isServerAudit(), true, 'Server-Audit erkannt');
    const htmlLoading = Protokoll.render();
    assert.ok(/Serverseitiges Prüfprotokoll aktiv/.test(htmlLoading), 'Server-Hinweis statt Cloud-Anker');

    // Audit laden (inkrementell ab seq 0)
    const erg = await ServerStore.auditLesen('co_s');
    assert.strictEqual(erg.mapped.length, 2);
    assert.strictEqual(erg.mapped[0].id, 'aud_1');
    assert.strictEqual(erg.mapped[0].details, 'Alt-Browser-Eintrag', 'browser_audit behaelt Klartext-Beschreibung');
    assert.strictEqual(erg.mapped[1].action, 'erstellt');
    assert.strictEqual(erg.mapped[1].entityType, 'verkauf');
    const chain = ServerStore.verifyServerAuditChain('co_s');
    assert.deepStrictEqual([chain.valid, chain.broken, chain.total], [true, 0, 2]);
    ok('ServerStore.auditLesen lädt und mappt Browser- und Server-Protokolleinträge');

    // Render auf Zweitgerät zeigt beide Server-Einträge trotz leerem Store._cache['...__audit_log']
    const htmlVoll = Protokoll.render();
    assert.ok(htmlVoll.includes('Alt-Browser-Eintrag') && htmlVoll.includes('s1'), 'Zweitgerät zeigt vollständiges Server-Log');

    // Verify-Button prüft Server-Kette ohne Fehlalarm
    Protokoll.init();
    toasts.length = 0;
    await dom.auditVerifyBtn._handlers.click();
    assert.ok(toasts.some((t) => t.t === 'success' && /2 Log-Einträge/.test(t.m)), JSON.stringify(toasts));

    // Gebrochene Server-Kette wird erkannt
    ServerStore._auditCache.co_s.rows[1].prev_hash = 'f'.repeat(64);
    assert.strictEqual(ServerStore.verifyServerAuditChain('co_s').valid, false);
    ok('Protokoll-UI und Integritätsprüfung nutzen Server-Hash-Kette');

    // Z3-Export via _doZ3() wartet auf auditLesen und exportiert aenderungsprotokoll.csv
    ServerStore._auditCache = Object.create(null);
    files.length = 0;
    await Protokoll._doZ3();
    const auditCsv = files.find((f) => f.name === 'aenderungsprotokoll.csv');
    assert.ok(auditCsv && auditCsv.data.__rows.length === 3, 'Kopfzeile + 2 Server-Einträge im Z3-Export');
    ok('Z3-Export (_doZ3) lädt Server-Audit-Log vor ZIP-Erstellung nach');

    // StB-Read-Only-Modus erkennt Server-Audit ebenfalls
    ls.setItem(ServerStore.LS_FIRMEN, '[]');
    ls.setItem(ServerStore.LS_FUEHRT, '[]');
    ls.setItem('oyi_companies', JSON.stringify([{ id: 'co_stb', name: 'Mandant', _readonly: true, _source: 'server' }]));
    Store._companyId = 'co_stb';
    assert.strictEqual(Protokoll._isServerAudit(), true, 'StB-Server-Mandant nutzt Server-Audit');
    ok('StB-Read-Only-Modus nutzt Server-Audit-Log');

    // I5: whop-auth.js Device-Reset löscht stackr_server_store mit
    const waSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'whop-auth.js'), 'utf8');
    assert.ok(/var dbNames = \[[^\]]*'stackr_server_store'/.test(waSrc), 'Device-Reset löscht stackr_server_store');
    ok('I5: whop-auth.js löscht stackr_server_store beim Gerätewechsel');

    console.log('\n' + pass + '/5 Prüfungen bestanden ✅');
})().catch((e) => { console.error(e); process.exit(1); });
