// Cloud-Sync-/Backup-Merge erhält GoBD-Zustand (Steuer-Audit 2026-10-18, F7/B7b).
//   node test/test-sync-gobd-merge.js
// Soll: §146 Abs. 4 AO — ein Jahresabschluss geht beim Zusammenführen nicht verloren, eine
// Manipulation am Protokoll bleibt erkennbar, ein festgeschriebener Datensatz wird nicht still
// überschrieben; §14 Abs. 4 Nr. 4 UStG — der Nummernzähler läuft nie rückwärts.
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');

function makeLS(init) {
    const m = new Map(Object.entries(init || {}));
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); },
        removeItem: k => { m.delete(k); }, key: i => Array.from(m.keys())[i] ?? null, get length() { return m.size; } };
}
const c = ladeModule(['js/utils.js', 'js/steuerstatus.js', 'js/rechnung-summen.js', 'js/store.js', 'js/cloud-sync.js'], {
    localStorage: makeLS({ oyi_companies: JSON.stringify([{ id: 'co_a', name: 'A' }]), oyi_active_company: 'co_a', oyi_device_id: 'dev' }),
    sessionStorage: makeLS(), setTimeout: () => 0, clearTimeout: () => {}, confirm: () => true, navigator: {},
    TextEncoder, crypto: require('crypto').webcrypto, MutationObserver: class { observe() {} },
    document: { body: {}, readyState: 'complete', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] }
});
c.Utils.showToast = () => {};
const S = c.Store, M = c.CloudSync._test.merge;
S.setCompany('co_a');
S.set('settings', { ustMode: 'regel' });
const k = n => 'co_a__reselling_' + n;
let n = 0; const ok = t => { n++; console.log('✓ ' + t); };

{
    const a = M('co_a', { keys: { [k('closed_years')]: [2025] }, meta: { [k('closed_years')]: 1000 } },
                        { keys: { [k('closed_years')]: [2024] }, meta: { [k('closed_years')]: 2000 } });
    assert.deepStrictEqual(Array.from(a.keys[k('closed_years')]), [2024, 2025]);
    ok('Jahresabschlüsse beider Geräte bleiben erhalten (2024 + 2025)');
}
{
    const z = M('co_a', { keys: { 'co_a__rechnungsbuch_invoice_counter': { _year: 2026, RE: 5, SR: 1 } }, meta: { 'co_a__rechnungsbuch_invoice_counter': 1000 } },
                        { keys: { 'co_a__rechnungsbuch_invoice_counter': { _year: 2026, RE: 3, SR: 2 } }, meta: { 'co_a__rechnungsbuch_invoice_counter': 2000 } });
    const v = z.keys['co_a__rechnungsbuch_invoice_counter'];
    assert.strictEqual(v.RE, 5); assert.strictEqual(v.SR, 2);
    ok('B7b: Nummernzähler je Präfix per Maximum (RE 5, SR 2)');
}
{
    // Nummernformat: Format auf Geraet A gesetzt, Firmenname auf Geraet B (neuer) geaendert -> beides bleibt (LWW fuer den Rest)
    const uk = 'co_a__rechnungsbuch_unternehmen';
    const nf = { muster: '{TYP}-{JJJJ}-{LFD:4}', ab: '2026-12-20', vorher: null };
    const r = M('co_a', { keys: { [uk]: { firmenname: 'alt', nummernformat: nf } }, meta: { [uk]: 1000 } },
                        { keys: { [uk]: { firmenname: 'neu' } }, meta: { [uk]: 2000 } });
    assert.strictEqual(r.keys[uk].firmenname, 'neu'); assert.strictEqual(r.keys[uk].nummernformat.muster, nf.muster);
    const r2 = M('co_a', { keys: { [uk]: { firmenname: 'lokal neuer' } }, meta: { [uk]: 3000 } },
                         { keys: { [uk]: { firmenname: 'remote', nummernformat: nf } }, meta: { [uk]: 2000 } });
    assert.strictEqual(r2.keys[uk].firmenname, 'lokal neuer'); assert.strictEqual(r2.keys[uk].nummernformat.ab, '2026-12-20');
    const r3 = M('co_a', { keys: { [uk]: { firmenname: 'a' } }, meta: { [uk]: 3000 } }, { keys: { [uk]: { firmenname: 'b' } }, meta: { [uk]: 2000 } });
    assert.strictEqual(r3.keys[uk].firmenname, 'a'); assert.strictEqual(r3.keys[uk].nummernformat, undefined);
    ok('Nummernformat bleibt beim Sync erhalten, Firmendaten bleiben LWW');
}
{
    S.saveSale({ datum: '2026-02-01', verkaufspreis: 119, steuersatz: 19 });
    S.saveSale({ datum: '2026-02-02', verkaufspreis: 59, steuersatz: 19 });
    const log = JSON.parse(JSON.stringify(S.getAuditLog()));
    log[0].newValues.verkaufspreis = 11.9;   // nachträgliche Manipulation
    const b = M('co_a', { keys: { 'co_a__audit_log': log }, meta: {} }, { keys: { 'co_a__audit_log': [] }, meta: {} });
    S._cache[S._auditKey] = JSON.stringify(b.keys['co_a__audit_log']);
    const v = S.verifyAuditChain();
    assert.ok(!v.valid && v.broken >= 1, 'Manipulation nach Merge nicht mehr erkennbar');
    ok('Manipulierter Protokolleintrag bleibt nach dem Re-Chaining als Bruch erkennbar');
}
{
    S.set('closed_years', [2025]);
    const lokal = { id: 's1', datum: '2025-06-01', verkaufspreis: 119, steuersatz: 19, updatedAt: 1000 };
    const geaendert = Object.assign({}, lokal, { verkaufspreis: 19, updatedAt: 2000 });
    const cc = M('co_a', { keys: { [k('sales')]: [lokal] }, meta: {} }, { keys: { [k('sales')]: [geaendert] }, meta: {} });
    assert.strictEqual(cc.keys[k('sales')][0].verkaufspreis, 119);
    assert.strictEqual(cc.conflicts.length, 1);
    const storno = Object.assign({}, lokal, { gegengebucht: 'g1', storniertAm: 'x', stornoGrund: 'y', updatedAt: 3000 });
    const sc = M('co_a', { keys: { [k('sales')]: [lokal] }, meta: {} }, { keys: { [k('sales')]: [storno] }, meta: {} });
    assert.strictEqual(sc.keys[k('sales')][0].gegengebucht, 'g1', 'Storno eines anderen Geräts muss durchkommen');
    ok('Festgeschriebener Verkauf: fremde Änderung = Konflikt, fremder Storno wird übernommen');
}
{
    // Entwurf-Rueckfall (Task 5a): fertiggestelltes Dokument gewinnt gegen Entwurf, egal welches updatedAt
    const dk = 'co_a__rechnungsbuch_dokumente';
    const entwurf = { id: 'd1', typ: 'rechnung', status: 'entwurf', nummer: '', updatedAt: 3000 };
    const fertig  = { id: 'd1', typ: 'rechnung', status: 'offen', nummer: 'RE-2026-001', updatedAt: 1000 };
    for (const [l, r] of [[fertig, entwurf], [entwurf, fertig]]) {
        const m = M('co_a', { keys: { [dk]: [l] }, meta: {} }, { keys: { [dk]: [r] }, meta: {} });
        assert.strictEqual(m.keys[dk][0].nummer, 'RE-2026-001');
        assert.strictEqual(m.keys[dk][0].status, 'offen');
    }
    // alle anderen Faelle wie bisher: zwei Entwuerfe = LWW; Geloescht-Flag wandert mit
    const e2 = Object.assign({}, entwurf, { geloescht: true, updatedAt: 4000 });
    const m2 = M('co_a', { keys: { [dk]: [entwurf] }, meta: {} }, { keys: { [dk]: [e2] }, meta: {} });
    assert.strictEqual(m2.keys[dk][0].geloescht, true, 'geloeschter Entwurf bleibt geloescht');
    const m3 = M('co_a', { keys: { [dk]: [e2] }, meta: {} }, { keys: { [dk]: [entwurf] }, meta: {} });
    assert.strictEqual(m3.keys[dk][0].geloescht, true, 'Sync bringt geloeschten Entwurf nicht zurueck');
    ok('Entwurf: Fertiggestellt gewinnt in beide Richtungen; geloeschter Entwurf bleibt geloescht');
}
console.log('\n' + n + '/6 Sync-GoBD-Merge-Tests bestanden');
