// Rechnungsliste: Filter, Summen (Teilzahlungen), Suche, Stornos/Entwuerfe, Zeilenaktionen, Verdrahtung
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ladeModule } = require('./_lade-module');

const Utils = { todayISO: () => '2026-06-15', escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    formatCurrency: n => Number(n).toFixed(2) + ' €', formatDate: d => d || '-' };
const pos = preis => [{ beschreibung: 'x', menge: 1, einzelpreis: preis, mwstSatz: 19 }];
const doc = (id, mehr) => Object.assign({ id, typ: 'rechnung', nummer: 'RE-' + id, status: 'offen', isKlein: true, datum: '2026-06-01', faelligkeit: '2026-07-01', kundeId: 'k1', positionen: pos(100) }, mehr);
const DOCS = [
    doc('1'),
    doc('2', { status: 'versendet', faelligkeit: '2026-06-01', teilzahlungen: [{ betrag: 30 }], kundeId: 'k2' }), // ueberfaellig, Rest 70
    doc('3', { status: 'ueberfaellig', faelligkeit: '2026-05-01', positionen: pos(1234.56) }),
    doc('4', { status: 'bezahlt' }),
    doc('5', { status: 'storniert', faelligkeit: '2026-05-01' }),
    doc('6', { typ: 'stornorechnung', nummer: 'SR-1', positionen: pos(-100) }),
    doc('7', { typ: 'angebot', nummer: 'AN-1', faelligkeit: '2026-05-01' }),
    doc('8', { status: 'entwurf', nummer: '', positionen: pos(999) }),
    doc('9', { typ: 'gutschrift', nummer: 'GS-1' })
];
const Store = {
    getSettings: () => ({ ustMode: 'klein' }),
    getRechInvoices: () => DOCS.filter(d => d.status !== 'entwurf'),
    getRechEntwuerfe: () => DOCS.filter(d => d.status === 'entwurf'),
    getRechCustomers: () => [{ id: 'k1', firma: 'Muster <GmbH>' }, { id: 'k2', ansprechpartner: 'Erika Beispiel' }],
    getRechUnternehmen: () => ({ firmenname: 'F' }),
    _isRechInvoiceLocked: i => ['versendet', 'bezahlt', 'storniert'].includes(i.status),
    _isReadonlyCompany: () => false
};
const ctx = ladeModule(['js/rechnung-summen.js', 'rechnungen/js/rechnung-liste.js'], { Utils, Store });
const L = ctx.RechListe;
const kunden = { k1: 'Muster <GmbH>', k2: 'Erika Beispiel' };
const f = (filter, suche) => L.filtern(DOCS, { filter, suche, kunden });
const ids = r => Array.from(r.zeilen, z => z.id).sort().join('');

// Summen: Teilzahlung mindert, Stornos/Entwuerfe/Angebote/Gutschrift zaehlen nicht
assert.strictEqual(f('alle').summeOffen, 100 + 70 + 1234.56);
assert.strictEqual(f('alle').summeUeberfaellig, 70 + 1234.56);
assert.strictEqual(f('entwuerfe', 'nichts').summeOffen, f('alle').summeOffen, 'Summen unabhaengig von Filter/Suche');
console.log('ok Summen offen/ueberfaellig mit Teilzahlungen');

assert.strictEqual(ids(f('alle')), '123456789');
assert.strictEqual(f('alle').zeilen[0].id, '8', 'Entwurf oben');
assert.strictEqual(ids(f('entwuerfe')), '8');
assert.strictEqual(ids(f('offen')), '123');
assert.strictEqual(ids(f('ueberfaellig')), '23');
assert.strictEqual(ids(f('bezahlt')), '4');
console.log('ok Filter: Stornos nie offen, Entwuerfe nur unter Entwuerfe/Alle');

assert.strictEqual(ids(f('alle', 're-2')), '2');
assert.strictEqual(ids(f('alle', 'erika')), '2');
assert.strictEqual(ids(f('alle', '1234,56')), '3');
assert.strictEqual(ids(f('alle', '1.234,56 €')), '3');
assert.strictEqual(ids(f('alle', '1234.56')), '3');
assert.strictEqual(ids(f('offen', 'erika')), '2');
assert.strictEqual(ids(L.filtern(DOCS, { typ: 'angebot', kunden })), '7');
assert.strictEqual(ids(L.filtern(DOCS, { status: 'storniert', kunden })), '5');
assert.strictEqual(ids(L.filtern(DOCS, { kundeId: 'k2', von: '2026-06-01', bis: '2026-06-01', kunden })), '2');
console.log('ok Suche nach Nummer, Kunde, Betrag und weitere Filter');

const html = L.render();
const zeilen = html.split('<li class="rl-zeile');
const zeile = nr => zeilen.find(z => z.includes('<strong>' + nr + '</strong>'));
const aktionen = z => Array.from(z.matchAll(/data-rl="([^"]+)"/g), m => m[1]);
assert.deepStrictEqual(aktionen(zeile('Entwurf')), ['weiter', 'entwurfLoeschen']);
assert.deepStrictEqual(aktionen(zeile('RE-1')), ['pdf', 'teilen', 'menue', 'vorschau', 'bearbeiten', 'bezahlt', 'teilzahlung', 'mahnung', 'versenden', 'duplizieren', 'xrechnung', 'storno']);
assert.deepStrictEqual(aktionen(zeile('RE-2')), ['mahnung', 'pdf', 'teilen', 'menue', 'vorschau', 'bezahlt', 'teilzahlung', 'mahnung', 'versenden', 'duplizieren', 'xrechnung', 'storno']);
assert.deepStrictEqual(aktionen(zeile('AN-1')), ['pdf', 'teilen', 'menue', 'vorschau', 'bearbeiten', 'bezahlt', 'umwandeln', 'duplizieren', 'storno']);
assert.deepStrictEqual(aktionen(zeile('SR-1')), ['pdf', 'teilen', 'menue', 'vorschau', 'bezahlt']);
assert.ok(!html.includes('<GmbH>') && html.includes('&lt;GmbH&gt;'), 'escaped');
assert.ok(!/ (style|onclick|onchange)=/.test(html), 'keine Inline-Styles/Handler');
assert.strictEqual((html.match(/aria-pressed=/g) || []).length, 5);
console.log('ok Zeilenaktionen, Escaping, CSP, aria-pressed');

// Jede Aktion der Liste hat einen Zweig in Dokumente.aktion
const lies = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const dok = lies('rechnungen/js/dokumente.js');
new Set(aktionen(html).filter(a => !['menue', 'filter', 'zuruecksetzen', 'neu-rechnung', 'neu-angebot'].includes(a))).forEach(a => {
    assert.ok(dok.includes("case '" + a + "':") || dok.includes("name === '" + a + "'"), 'Aktion fehlt: ' + a);
});
assert.ok(/'dokumente':\s+RechListe/.test(lies('rechnungen/js/app.js')));
['rechnung-teilen', 'rechnung-liste', 'rechnung-einstellungen', 'pdf-lader'].forEach(n => {
    assert.ok(lies('rechnungen/index.html').includes('js/' + n + '.js'), n + ' in index.html');
    assert.ok(lies('js/app-loader.js').includes('rechnungen/js/' + n + '.js'), n + ' im Loader');
});
assert.ok(!/style="|onclick=/.test(lies('rechnungen/js/rechnung-einstellungen.js')));
console.log('ok Verdrahtung');
