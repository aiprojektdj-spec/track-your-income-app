// P1 Spiegel (R4, plan/server-umbau-2026-10-22.md):  node test/test-server-store.js
// =============================================================================
// Lädt js/store.js, js/server-abbild.js und js/server-store.js unverändert in einen vm-Kontext,
// ersetzt IndexedDB-Outbox und api/data.js durch Nachbauten im RAM (Versionsprüfung wie
// datensatz_schreiben) und prüft:
//   1. Haken: Store._idbPut/_idbPutAsync/_idbPutBatch/_idbDelete melden den Schlüssel
//   2. Einschalten: firma_anlegen, dann Vollabgleich mit Version null
//   3. Änderung/Löschung: nur der geänderte Datensatz, mit bekannter Version
//   4. Konflikt: Server-Version übernehmen, erneut senden; nach 3 Versuchen Abweichung
//   5. Netzfehler: Op bleibt in der Outbox; gesperrt → Abweichung, Op raus
//   6. Outbox: ein neuerer Stand desselben Datensatzes wird nicht weggelöscht
//   7. Prüfsumme Browser = Server nach dem Spiegeln; nicht eingeschaltete Firma bleibt still
// =============================================================================
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const { ladeModule } = require('./_lade-module.js');

const ls = new Map();
const localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };

// ── api/data.js im RAM ────────────────────────────────────────────────────────
const srv = { recs: new Map(), sets: new Map(), calls: [], netzWeg: false, erzwinge: null };
const Abbild = require('../js/server-abbild.js');
function pushServer(ops) {
    return ops.map((op) => {
        if (srv.erzwinge && srv.erzwinge(op)) return Object.assign({ t: op.t }, srv.erzwinge(op));
        const map = op.t === 's' ? srv.sets : srv.recs, k = op.t === 's' ? op.key : op.art + '/' + op.id, alt = map.get(k);
        if (op.t === 's' && op.geloescht) {
            if (!alt) return { status: 'fehlt' };
            if (alt && op.version !== alt.version) return { status: 'konflikt', version: alt.version, data: alt.data, geloescht: !!alt.geloescht };
            map.set(k, Object.assign({}, alt, { geloescht: true, version: alt.version + 1 }));
            return { status: 'ok', version: map.get(k).version };
        }
        if (op.geloescht && !op.data && !alt) return { status: 'fehlt' };
        if ((alt && op.version !== alt.version) || (!alt && op.version)) return { status: 'konflikt', version: alt ? alt.version : null };
        const data = op.geloescht && !op.data ? alt.data : op.data;
        map.set(k, { art: op.art, id: op.id, key: op.key, data: JSON.parse(JSON.stringify(data)), geloescht: !!op.geloescht, version: alt ? alt.version + 1 : 1 });
        return { status: 'ok', version: map.get(k).version };
    });
}
const toasts = [];
async function fetch(url, opts) {
    const b = JSON.parse(opts.body);
    srv.calls.push(b);
    if (srv.netzWeg) throw new Error('offline');
    if (srv.erzwingeHttp) {
        const resHttp = srv.erzwingeHttp(b);
        if (resHttp) return { status: resHttp.status, json: async () => (resHttp.json || {}) };
    }
    let json = {}, status = 200;
    if (b.action === 'firma_anlegen') json = { status: 'angelegt' };
    else if (b.action === 'push') { json = { results: pushServer(b.ops) }; if (json.results.some((r) => r.status === 'konflikt')) status = 409; }
    else if (b.action === 'pruefsumme') {
        const recs = [...srv.recs.values()], sets = [...srv.sets.values()];
        json = { pruefsumme: crypto.createHash('sha256').update(Abbild.pruefzeilen(recs, sets), 'utf8').digest('hex') };
    }
    return { status, json: async () => json };
}

const ctx = ladeModule(['js/store.js', 'js/server-meldungen.js', 'js/server-abbild.js', 'js/server-store.js'], {
    localStorage, fetch, setTimeout: () => 0, clearTimeout: () => {}, crypto: crypto.webcrypto, TextEncoder,
    navigator: { onLine: true }, document: { addEventListener() {}, readyState: 'complete' },
    CompanyManager: { getAll: () => [{ id: 'co_t', name: 'Testfirma', land: 'DE' }, { id: 'co_e1', name: 'GbR-Firma', land: 'DE' }] },
    Utils: { showToast: (m, t) => toasts.push({ m, t }) }
});
const { Store, ServerStore } = ctx;

// Outbox/Meta im RAM, gleiche Schnittstelle wie der IndexedDB-Speicher
const kopie = (x) => JSON.parse(JSON.stringify(x));
const mem = { meta: {}, out: {} };
ServerStore._speicher = {
    getMeta: async (c) => (mem.meta[c] ? kopie(mem.meta[c]) : null),
    putMeta: async (c, m) => { mem.meta[c] = kopie(m); },
    alleOps: async () => Object.values(mem.out).map(kopie),
    putOps: async (l) => l.forEach((e) => { mem.out[e.k] = kopie(e); }),
    ersetzeOps: async (l) => l.forEach((e) => { if (mem.out[e.k] && mem.out[e.k].rev === e.rev) mem.out[e.k] = kopie(e); }),
    loescheOps: async (l) => l.forEach((e) => { if (mem.out[e.k] && mem.out[e.k].rev === e.rev) delete mem.out[e.k]; })
};

let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };
const setze = (k, v) => { Store._cache[k] = JSON.stringify(v); };
const pushes = () => srv.calls.filter((c) => c.action === 'push');
async function lokalGleichServer() {
    const r = await ServerStore.pruefen('co_t');
    assert.ok(r.gleich, 'Prüfsumme Browser = Server: ' + JSON.stringify(r));
}

(async () => {
    // 1. Haken
    ServerStore._dirty.clear();
    localStorage.setItem(ServerStore.LS_FIRMEN, JSON.stringify(['co_t']));
    Store._idbPut('co_t__reselling_sales', '[]');
    Store._idbDelete('co_t__reselling_expenses');
    Store._idbPutAsync('co_t__reselling_brands', '[]').catch(() => {});
    Store._idbPutBatch([{ k: 'co_t__rechnungsbuch_invoices', v: '[]' }]);
    Store._idbPut('co_anders__reselling_sales', '[]');
    Store._idbPut('co_t__audit_log', '[]');
    assert.deepStrictEqual([...ServerStore._dirty].sort(),
        ['co_t__rechnungsbuch_invoices', 'co_t__reselling_brands', 'co_t__reselling_expenses', 'co_t__reselling_sales']);
    ServerStore._dirty.clear();
    localStorage.removeItem(ServerStore.LS_FIRMEN);
    ok('Haken in _idbPut/_idbPutAsync/_idbPutBatch/_idbDelete, nur eingeschaltete Firma, kein audit_log');

    // 2. Einschalten
    Store._cache = {};
    setze('co_t__reselling_sales', [{ id: 's1', datum: '2026-01-05', preis: 10 }, { id: 's2', preis: 20 }]);
    setze('co_t__reselling_settings', { ku: true });
    setze('co_t__rechnungsbuch_invoice_counter', 7);
    setze('co_t__audit_log', [{ id: 'a1' }]);
    setze('co_fremd__reselling_sales', [{ id: 'x' }]);
    await ServerStore.spiegelEin('co_t');
    assert.strictEqual(srv.calls[0].action, 'firma_anlegen');
    assert.strictEqual(srv.calls[0].name, 'Testfirma');
    const erst = pushes()[0];
    assert.deepStrictEqual(erst.ops.map((o) => ServerStore._opKey(o)).sort(), ['r/sales/s1', 'r/sales/s2', 's/ord__sales', 's/rech_invoice_counter', 's/settings']);
    assert.ok(erst.ops.every((o) => o.version === null));
    assert.strictEqual(Object.keys(mem.out).length, 0, 'Outbox leer');
    await lokalGleichServer();
    ok('Einschalten: firma_anlegen + Vollabgleich, Prüfsumme gleich');

    // 3. Änderung und Löschung
    srv.calls = [];
    setze('co_t__reselling_sales', [{ id: 's1', datum: '2026-01-05', preis: 11 }]);
    ServerStore.notiere('co_t__reselling_sales');
    await ServerStore.verarbeite();
    const ops = pushes()[0].ops;
    assert.deepStrictEqual(ops.map((o) => [ServerStore._opKey(o), o.version, !!o.geloescht]), [['r/sales/s1', 1, false], ['r/sales/s2', 1, true], ['s/ord__sales', 1, false]]);
    assert.ok(!ops[1].data, 'Löschung ohne Inhalt');
    srv.calls = [];
    await ServerStore.verarbeite();
    assert.strictEqual(pushes().length, 0, 'nichts geändert → nichts gesendet');
    await lokalGleichServer();
    ok('nur geänderte Datensätze, mit bekannter Version; Löschung als geloescht');

    // 4. Konflikt (anderes Gerät hat geschrieben)
    srv.recs.get('sales/s1').version = 5;
    setze('co_t__reselling_sales', [{ id: 's1', datum: '2026-01-05', preis: 12 }]);
    ServerStore.notiere('co_t__reselling_sales');
    await ServerStore.verarbeite();
    assert.strictEqual(Object.keys(mem.out).length, 1, 'nach Konflikt noch in der Outbox');
    await ServerStore.verarbeite();
    assert.strictEqual(Object.keys(mem.out).length, 0);
    assert.strictEqual(srv.recs.get('sales/s1').data.preis, 12);
    assert.strictEqual(srv.recs.get('sales/s1').version, 6);
    srv.erzwinge = (op) => op.id === 's1' && { status: 'konflikt', version: 9 };
    setze('co_t__reselling_sales', [{ id: 's1', datum: '2026-01-05', preis: 13 }]);
    ServerStore.notiere('co_t__reselling_sales');
    for (let i = 0; i < 5; i++) await ServerStore.verarbeite();
    assert.strictEqual(Object.keys(mem.out).length, 0, 'nach 3 Versuchen aufgegeben');
    assert.ok(/r\/sales\/s1: konflikt/.test(localStorage.getItem(ServerStore.LS_ABWEICHUNG)));
    srv.erzwinge = null;
    await ServerStore.abgleich('co_t');
    await ServerStore.verarbeite();
    assert.strictEqual(srv.recs.get('sales/s1').data.preis, 13, 'aufgegebener Konflikt geht beim nächsten Abgleich erneut raus');
    ok('Konflikt: Server-Version übernehmen und erneut senden, nach 3 Versuchen Abweichung');

    // 5. Netzfehler und gesperrt
    srv.netzWeg = true;
    setze('co_t__reselling_settings', { ku: false });
    ServerStore.notiere('co_t__reselling_settings');
    await ServerStore.verarbeite();
    assert.strictEqual(Object.keys(mem.out).length, 1, 'offline: bleibt');
    srv.netzWeg = false;
    await ServerStore.verarbeite();
    assert.strictEqual(Object.keys(mem.out).length, 0);
    assert.strictEqual(srv.sets.get('settings').data.ku, false);
    srv.erzwinge = (op) => op.id === 's9' && { status: 'gesperrt', grund: 'GoBD' };
    setze('co_t__reselling_sales', [{ id: 's1', datum: '2026-01-05', preis: 13 }, { id: 's9' }]);
    ServerStore.notiere('co_t__reselling_sales');
    await ServerStore.verarbeite();
    assert.strictEqual(Object.keys(mem.out).length, 0);
    assert.ok(/r\/sales\/s9: gesperrt \(GoBD\)/.test(localStorage.getItem(ServerStore.LS_ABWEICHUNG)));
    srv.erzwinge = null;
    ok('Netzfehler: Op bleibt; gesperrt → Abweichung');

    // 6. Neuerer Stand während des Sendens
    mem.out['co_t|r/sales/s1'] = { k: 'co_t|r/sales/s1', rev: 999, op: {} };
    await ServerStore._speicher.loescheOps([{ k: 'co_t|r/sales/s1', rev: 998 }]);
    await ServerStore._speicher.ersetzeOps([{ k: 'co_t|r/sales/s1', rev: 998, op: { alt: 1 } }]);
    assert.strictEqual(mem.out['co_t|r/sales/s1'].rev, 999);
    delete mem.out['co_t|r/sales/s1'];
    ok('Outbox: neuerer Stand bleibt stehen');

    // 7. Abgleich nach Fremdschreibung + fremde Firma still
    srv.calls = [];
    setze('co_t__eigenbelege_belege', [{ id: 'e1', betrag: 3 }]);   // z. B. aus eigenbelege/index.html
    setze('co_fremd__reselling_sales', [{ id: 'y' }]);
    ServerStore.notiere('co_fremd__reselling_sales');
    await ServerStore.abgleich('co_t');
    assert.deepStrictEqual(pushes().flatMap((p) => p.ops.map((o) => ServerStore._opKey(o))), ['r/eb_belege/e1', 's/ord__eb_belege']);
    assert.ok(!srv.calls.some((c) => c.company === 'co_fremd'));
    Store._cache['co_t__reselling_sales'] = JSON.stringify([{ id: 's1', datum: '2026-01-05', preis: 13 }]);
    ServerStore.notiere('co_t__reselling_sales');
    await ServerStore.verarbeite();
    await lokalGleichServer();
    ok('Abgleich holt Fremdschreibungen nach; nicht eingeschaltete Firma wird nie gesendet');

    // 8. E2: gelöschte Einstellung + komplett geleerter Listenschlüssel
    srv.calls = [];
    delete Store._cache['co_t__reselling_settings'];
    delete Store._cache['co_t__eigenbelege_belege'];
    ServerStore.notiere('co_t__reselling_settings');
    ServerStore.notiere('co_t__eigenbelege_belege');
    await ServerStore.verarbeite();
    const opsDel = pushes().flatMap((p) => p.ops);
    assert.ok(opsDel.some((o) => o.t === 's' && o.key === 'settings' && o.geloescht === true), 'geloeschtes setting gesendet');
    assert.ok(opsDel.some((o) => o.t === 's' && o.key === 'ord__eb_belege' && Array.isArray(o.data) && o.data.length === 0), 'ord__ auf []');
    assert.ok(srv.sets.get('settings').geloescht === true);
    await lokalGleichServer();
    // Neu anlegen danach funktioniert mit aktueller Server-Version
    setze('co_t__reselling_settings', { ku: true });
    ServerStore.notiere('co_t__reselling_settings');
    await ServerStore.verarbeite();
    assert.strictEqual(srv.sets.get('settings').geloescht, false);
    await lokalGleichServer();
    ok('E2: gelöschte Einstellung & entfernter Listenschlüssel → Server-Stand & Prüfsumme stimmen');

    // 9. E3: 413 teilt gemischtes Paket (Halbierung), nur der zu große Einzel-Op fällt mit Toast raus
    toasts.length = 0;
    srv.calls = [];
    srv.erzwingeHttp = (b) => {
        if (b.action !== 'push') return null;
        if (b.ops.length > 1 || b.ops.some((o) => o.id === 's_riesig')) return { status: 413, json: { error: 'too_large' } };
        return null;
    };
    setze('co_t__reselling_sales', [
        { id: 's1', datum: '2026-01-05', preis: 14 },
        { id: 's_riesig', datum: '2026-01-06', preis: 99 },
        { id: 's11', datum: '2026-01-07', preis: 15 }
    ]);
    ServerStore.notiere('co_t__reselling_sales');
    await ServerStore.verarbeite();
    srv.erzwingeHttp = null;
    assert.strictEqual(srv.recs.get('sales/s1').data.preis, 14, 'gueltiger Teil trotz 413 gerettet');
    assert.strictEqual(srv.recs.get('sales/s11').data.preis, 15, 'zweiter Teil trotz 413 gerettet');
    assert.ok(!srv.recs.has('sales/s_riesig'), 'zu grosser Satz nicht uebernommen');
    assert.strictEqual(Object.keys(mem.out).length, 0, 'Outbox nicht blockiert');
    assert.ok(toasts.some((t) => t.t === 'error' && /4,5 MB/.test(t.m)), 'sichtbarer Fehler-Toast bei 413');
    ok('E3: 413 teilt Paket per Halbierung und meldet Einzel-Fehler per Toast');

    // 10. E1: rechtsform aus __gbr_einstellungen wird bei firma_anlegen mitgesendet
    srv.calls = [];
    setze('co_e1__gbr_einstellungen', { firmenform: 'GbR' });
    setze('co_e1__reselling_settings', { ku: false });
    await ServerStore.spiegelEin('co_e1');
    const faE1 = srv.calls.find((c) => c.action === 'firma_anlegen' && c.company === 'co_e1');
    assert.strictEqual(faE1.rechtsform, 'GbR');
    ok('E1: spiegelEin übergibt rechtsform an firma_anlegen');

    console.log('\n' + pass + '/10 Prüfungen bestanden ✅');
})().catch((e) => { console.error(e); process.exit(1); });
