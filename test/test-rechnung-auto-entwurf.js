// Automatische Rechnungsentwuerfe je Verkauf (Stufe 2, Task 1): nur Dokumente, keine Nummer, keine Buchung.
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module.js');

let pass = 0, total = 0;
function check(name, fn) {
    total++;
    try { fn(); pass++; console.log('✓ ' + name); }
    catch (e) { console.error('✗ FAIL ' + name + '\n  ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n  ')); }
}

const HEUTE = new Date().toLocaleDateString('sv-SE');
const GESTERN_ISO = new Date(Date.now() - 86400000).toISOString();

function welt(rech) {
    const mem = {};
    const localStorage = { getItem: k => k in mem ? mem[k] : null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
    const Utils = { istDrittland: () => false, showToast() {}, escapeHtml: s => String(s), formatDate: x => x, formatCurrency: n => String(n) };
    const c = ladeModule(['js/einkauf-ust.js', 'js/eigenbeleg-status.js', 'js/steuerstatus.js', 'js/rechnung-summen.js', 'js/store.js',
        'rechnungen/js/rechnung-pruefung.js', 'rechnungen/js/rechnung-formular.js', 'rechnungen/js/rechnung-aus-verkauf.js',
        'rechnungen/js/rech-auto-entwurf.js'],
        { localStorage, Utils, document: { getElementById: () => null, addEventListener() {} } });
    c.Store.set('settings', { ustMode: 'regel' });
    c.Store.getRechCustomers = () => [];
    c.Store.saveRechSettings(Object.assign({ autoEntwurfSeit: GESTERN_ISO }, rech));
    return c;
}
const verkauf = (S, o) => S.saveSale(Object.assign({ datum: HEUTE, marke: 'A', verkaufspreis: 20 }, o));
const holen = c => Object.assign({}, c.RechAutoEntwurf.nachholen());
const entwuerfe = c => c.Store.getRechEntwuerfe();

check('zweimal nachholen = ein Entwurf', () => {
    const c = welt(); const v = verkauf(c.Store);
    assert.deepStrictEqual(holen(c), { neu: 1, entfernt: 0 });
    assert.deepStrictEqual(holen(c), { neu: 0, entfernt: 0 });
    assert.strictEqual(entwuerfe(c).length, 1);
    assert.strictEqual(entwuerfe(c)[0].id, 'auto-' + v.id);
    assert.strictEqual(entwuerfe(c)[0].autoEntwurf, true);
});

check('geloeschter Entwurf kommt nicht wieder', () => {
    const c = welt(); const v = verkauf(c.Store);
    holen(c);
    assert.ok(c.RechFormular.entwurfLoeschen('auto-' + v.id).ok);
    assert.strictEqual(holen(c).neu, 0);
    assert.strictEqual(entwuerfe(c).length, 0);
});

check('Schalter aus = 0', () => {
    const c = welt({ autoEntwurf: false }); verkauf(c.Store);
    assert.deepStrictEqual(holen(c), { neu: 0, entfernt: 0 });
    assert.strictEqual(entwuerfe(c).length, 0);
});

check('Verkauf vor dem Einschalten = 0', () => {
    const c = welt(); verkauf(c.Store);
    c.Store.saveRechSettings({ autoEntwurfSeit: new Date(Date.now() + 60000).toISOString() });
    assert.strictEqual(holen(c).neu, 0);
    // ohne Zeitstempel wird er jetzt gesetzt: aeltere Verkaeufe zaehlen nicht
    c.Store.saveRechSettings({});
    const alle = c.Store.getAllSalesRaw();
    alle[0].createdAt = GESTERN_ISO;
    c.Store.set('sales', alle);
    assert.strictEqual(holen(c).neu, 0);
    assert.ok(c.Store.getRechSettings().autoEntwurfSeit > GESTERN_ISO);
});

check('Importierter Altverkauf (datum vor seit) = 0', () => {
    const c = welt(); verkauf(c.Store, { datum: '2020-01-01' });
    assert.strictEqual(holen(c).neu, 0);
});

check('Verkauf aus Rechnung (_invoiceId) = 0', () => {
    const c = welt(); verkauf(c.Store, { _invoiceId: 'r1' });
    assert.strictEqual(holen(c).neu, 0);
});

check('Storno entfernt unberuehrten Entwurf', () => {
    const c = welt(), S = c.Store;
    const storno = verkauf(S), bearbeitet = verkauf(S);
    assert.strictEqual(holen(c).neu, 2);
    const b = entwuerfe(c).find(d => d.id === 'auto-' + bearbeitet.id);
    c.RechFormular.speichereEntwurf(Object.assign({}, b, { notizen: 'x' }));
    S.set('sales', S.getAllSalesRaw().map(s => Object.assign({}, s, { storniert: true })));
    assert.deepStrictEqual(holen(c), { neu: 0, entfernt: 1 });
    assert.deepStrictEqual(Array.from(entwuerfe(c), d => d.id), ['auto-' + bearbeitet.id]);
    assert.ok(storno.id);
});

check('kein Verkauf, keine Nummer, getRechInvoices unveraendert', () => {
    const c = welt(), S = c.Store;
    verkauf(S);
    const sales = JSON.stringify(S.getAllSalesRaw()), rech = JSON.stringify(S.getRechInvoices());
    holen(c);
    assert.strictEqual(entwuerfe(c)[0].nummer, '');
    assert.strictEqual(entwuerfe(c)[0].status, 'entwurf');
    assert.strictEqual(JSON.stringify(S.getAllSalesRaw()), sales);
    assert.strictEqual(JSON.stringify(S.getRechInvoices()), rech);
});

check('zwei Geraete = gleiche ID', () => {
    const a = welt(), b = welt();
    verkauf(a.Store);
    b.Store.set('sales', a.Store.getAllSalesRaw());
    holen(a); holen(b);
    assert.strictEqual(entwuerfe(a)[0].id, entwuerfe(b)[0].id);
});

check('Nur-Lesen-Firma: nichts tun', () => {
    const c = welt(); verkauf(c.Store);
    c.Store._isReadonlyCompany = () => true;
    assert.deepStrictEqual(holen(c), { neu: 0, entfernt: 0 });
});

check('Storno entfernt unberuehrten Entwurf mit Kunden-Namenstreffer, Edit behaelt ihn', () => {
    const c = welt(), S = c.Store;
    S.getRechCustomers = () => [{ id: 'k1', firma: 'Anna' }];
    const a = verkauf(S, { kaeufer: 'Anna' }), b = verkauf(S, { kaeufer: 'Anna' }), d = verkauf(S, { kaeufer: 'Anna' });
    holen(c);
    assert.strictEqual(entwuerfe(c).find(x => x.id === 'auto-' + a.id).kundeId, 'k1');
    const aendere = (v, f) => c.RechFormular.speichereEntwurf(Object.assign({}, entwuerfe(c).find(x => x.id === 'auto-' + v.id), f));
    aendere(b, { notizen: 'wichtig' });
    aendere(d, { positionen: [{ beschreibung: 'X', menge: 2, einheit: 'Stück', einzelpreis: 1, mwstSatz: 19 }] });
    S.set('sales', S.getAllSalesRaw().map(s => Object.assign({}, s, { storniert: true })));
    assert.deepStrictEqual(holen(c), { neu: 0, entfernt: 1 });
    assert.deepStrictEqual(Array.from(entwuerfe(c), x => x.id).sort(), ['auto-' + b.id, 'auto-' + d.id].sort());
});

check('Verkauf lokal nicht gefunden = Entwurf bleibt', () => {
    const c = welt(), S = c.Store;
    verkauf(S); holen(c);
    S.set('sales', []);
    assert.deepStrictEqual(holen(c), { neu: 0, entfernt: 0 });
    assert.strictEqual(entwuerfe(c).length, 1);
});

check('createdAt fehlt = nur Datumsregel, seit lokal', () => {
    const c = welt(), S = c.Store;
    c.Store.saveRechSettings({ autoEntwurfSeit: new Date(2026, 11, 15, 0, 30).toISOString() });
    const neu = verkauf(S, { datum: '2026-12-15' }), alt = verkauf(S, { datum: '2026-12-14' });
    S.set('sales', S.getAllSalesRaw().map(s => { const k = Object.assign({}, s); delete k.createdAt; return k; }));
    assert.deepStrictEqual(holen(c), { neu: 1, entfernt: 0 });
    assert.strictEqual(entwuerfe(c)[0].id, 'auto-' + neu.id);
    assert.ok(alt.id);
});

check('Stempel unabhaengig von Schluesselreihenfolge (auch verschachtelt)', () => {
    const c = welt(), S = c.Store;
    const v = verkauf(S); holen(c);
    const mische = o => Array.isArray(o) ? o.map(mische) : (o && typeof o === 'object')
        ? Object.keys(o).reverse().reduce((a, k) => { a[k] = mische(o[k]); return a; }, {}) : o;
    const d = entwuerfe(c).find(x => x.id === 'auto-' + v.id);
    c.RechFormular.speichereEntwurf(mische(d));
    S.set('sales', S.getAllSalesRaw().map(s => Object.assign({}, s, { storniert: true })));
    assert.deepStrictEqual(holen(c), { neu: 0, entfernt: 1 });
});

console.log(pass + '/' + total);
if (pass !== total) process.exit(1);
