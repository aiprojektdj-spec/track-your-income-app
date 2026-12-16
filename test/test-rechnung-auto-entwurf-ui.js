// Auto-Entwuerfe, Oberflaeche (Stufe 2, Task 2): Schalter und "Rechnung aus Verkauf" mit vorhandenem Entwurf.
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

function welt() {
    const mem = {};
    const localStorage = { getItem: k => k in mem ? mem[k] : null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
    const Utils = { istDrittland: () => false, showToast() {}, escapeHtml: s => String(s), formatDate: x => x, formatCurrency: n => String(n) };
    const c = ladeModule(['js/einkauf-ust.js', 'js/eigenbeleg-status.js', 'js/steuerstatus.js', 'js/rechnung-summen.js', 'js/store.js',
        'rechnungen/js/rechnung-pruefung.js', 'rechnungen/js/rechnung-formular.js', 'rechnungen/js/rechnung-aus-verkauf.js',
        'rechnungen/js/rech-auto-entwurf.js', 'rechnungen/js/rechnung-einstellungen.js'],
        { localStorage, Utils, document: { getElementById: () => null, addEventListener() {} } });
    c.Store.set('settings', { ustMode: 'regel' });
    c.Store.getRechCustomers = () => [];
    return c;
}

check('Schalter speichert und setzt seit neu', () => {
    const c = welt();
    c.Store.saveRechSettings({ autoEntwurf: false, autoEntwurfSeit: '2020-01-01T00:00:00.000Z' });
    c.RechEinstellungen.setzeAutoEntwurf(true);
    const e = c.Store.getRechSettings();
    assert.strictEqual(e.autoEntwurf, true);
    assert.ok(e.autoEntwurfSeit > '2026-01-01');
    c.RechEinstellungen.setzeAutoEntwurf(false);
    assert.strictEqual(c.Store.getRechSettings().autoEntwurf, false);
    assert.ok(c.RechEinstellungen.render().includes('Bei jedem Verkauf einen Rechnungsentwurf anlegen'));
});

check('Wiedereinschalten: kein Rueckstau aus der Zeit dazwischen', () => {
    const c = welt();
    c.Store.saveRechSettings({ autoEntwurf: false, autoEntwurfSeit: '2020-01-01T00:00:00.000Z' });
    const alt = c.Store.saveSale({ datum: '2026-01-01', marke: 'A', verkaufspreis: 20 });
    c.RechEinstellungen.setzeAutoEntwurf(true);
    assert.strictEqual(c.RechAutoEntwurf.nachholen().neu, 0);
    assert.ok(alt.id);
});

check('Rechnung aus Verkauf liefert vorhandenen Entwurf', () => {
    const c = welt();
    c.Store.saveRechSettings({ autoEntwurfSeit: new Date(Date.now() - 86400000).toISOString() });
    const v = c.Store.saveSale({ datum: HEUTE, marke: 'A', verkaufspreis: 20 });
    c.RechAutoEntwurf.nachholen();
    const r = c.RechAusVerkauf.entwurfAus([v.id]);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.dokument.id, 'auto-' + v.id);
    assert.strictEqual(c.Store.getRechEntwuerfe().length, 1);
});

console.log(pass + '/' + total);
if (pass !== total) process.exit(1);
