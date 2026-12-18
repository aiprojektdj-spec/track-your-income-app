// node test/test-rechnung-entwurf.js — Entwuerfe (RechFormular) und Fertigstellen
// Echte Store-Methoden (getRechInvoices, saveRechInvoice, stornoRechInvoice, ...) aus js/store.js,
// Zaehler/Speicher/Audit als Attrappe; RechFormular und RechnungSummen unveraendert geladen.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ladeModule } = require('./_lade-module');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'store.js'), 'utf8');
function methode(name) {
    const m = src.match(new RegExp('\\n    (?:async )?' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n    \\},'));
    assert.ok(m, name + ' nicht in js/store.js');
    return m[0].replace(/,\s*$/, '').replace(/^\s+/, '');
}
const echt = ['getRechInvoices', 'getRechEntwuerfe', 'saveRechInvoice', 'stornoRechInvoice', 'setVersandStatus', 'addRechTeilzahlung', 'createStornoRechnung']
    .map(methode).join(',\n');

const speicher = {};
const audit = [];
const webhooks = [];
let zaehler = 0, zuege = 0, id = 0;
const Store = new Function('return {' + echt + '};')();
Object.assign(Store, {
    _rechGet: (k) => speicher[k] ? JSON.parse(JSON.stringify(speicher[k])) : undefined,
    _rechSet: (k, v) => { speicher[k] = JSON.parse(JSON.stringify(v)); },
    _isReadonlyCompany: () => false, _refuseReadonly() {},
    _stampRecord: (r) => r, _addAuditEntry: (...a) => audit.push(a),
    _warnIfPeriodLocked() {}, isPeriodLocked: (d) => d === '2020-01-01', _isRechInvoiceLocked: (i) => ['versendet', 'bezahlt', 'storniert'].includes(i.status),
    generateId: () => 'id' + (++id),
    getSettings: () => ({ ustMode: 'regel' }),
    getRechCustomers: () => [{ id: 'k1', firma: 'K', strasse: 'S 1', plz: '12345', ort: 'O' }, { id: 'k2', firma: 'K2' }],
    getRechUnternehmen: () => ({ steuernummer: '1/2/3', adresse: 'A 1', plz: '1', ort: 'O' }),
    // Attrappe fuer Server/Store-Zug: lueckenlos, zaehlt Zuege
    async nextRechInvoiceNumber(typ) { zuege++; await null; return 'RE-2026-' + String(++zaehler).padStart(3, '0'); },
    createSaleFromInvoice() { throw new Error('Entwurf darf keinen Verkauf erzeugen'); }
});
const Webhooks = globalThis.Webhooks = { fire: (n, d) => webhooks.push([n, d.nummer]) };
const ctx = ladeModule(['js/rechnung-summen.js', 'rechnungen/js/rechnung-pruefung.js', 'rechnungen/js/rechnung-formular.js'], { Store, Webhooks });
const R = ctx.RechFormular;

const pos = [{ beschreibung: 'Arbeit', menge: 2, einzelpreis: 50, mwstSatz: 19 }];
const basis = { typ: 'rechnung', kundeId: 'k1', positionen: pos, datum: '2026-12-11' };
const docs = () => speicher.dokumente || [];
const main = async () => {
    // 1) Entwurf: keine Nummer, Zaehler unveraendert, in keiner Auswertung
    const e = R.speichereEntwurf(basis);
    assert.ok(e.ok, JSON.stringify(e));
    assert.strictEqual(e.dokument.status, 'entwurf');
    assert.strictEqual(e.dokument.nummer, '');
    assert.strictEqual(zaehler, 0); assert.strictEqual(zuege, 0);
    assert.strictEqual(Store.getRechInvoices().length, 0, 'Entwurf nicht in getRechInvoices (EUeR/USt/Offene Posten/Mahnung/Export)');
    assert.strictEqual(Store.getRechEntwuerfe().length, 1);
    assert.strictEqual(audit.length, 0, 'Entwurf erzeugt kein Protokoll');
    assert.strictEqual(webhooks.length, 0);

    // 2) Bearbeiten behaelt die id
    const e2 = R.speichereEntwurf(Object.assign({}, basis, { id: e.dokument.id, notizen: 'x' }));
    assert.ok(e2.ok); assert.strictEqual(e2.dokument.id, e.dokument.id);
    assert.strictEqual(docs().length, 1, 'kein Duplikat');
    assert.strictEqual(e2.dokument.notizen, 'x');

    // 3) Loeschen: erlaubt, keine Luecke; naechster Entwurf bekommt die erste Nummer
    assert.ok(R.entwurfLoeschen(e.dokument.id).ok);
    assert.strictEqual(Store.getRechEntwuerfe().length, 0, 'geloescht = nirgends sichtbar');
    assert.strictEqual(docs().length, 1, 'weicher Grabstein bleibt als Datensatz (Sync)');
    assert.strictEqual(docs()[0].geloescht, true); assert.strictEqual(docs()[0].nummer, '');
    assert.strictEqual(Store.getRechInvoices().length, 0);
    assert.strictEqual(R.speichereEntwurf(Object.assign({}, basis, { id: e.dokument.id })).ok, false, 'geloeschter Entwurf nicht bearbeitbar');
    assert.ok(!(await R.fertigstellen(e.dokument.id)).ok, 'geloeschter Entwurf nicht fertigstellbar');
    assert.strictEqual(zaehler, 0);
    assert.strictEqual(R.entwurfLoeschen('gibtsnicht').ok, false);

    // 4) Fertigstellen: genau eine Nummer, Status offen, Protokoll
    const d = R.speichereEntwurf(basis).dokument;
    const f = await R.fertigstellen(d.id);
    assert.ok(f.ok, JSON.stringify(f));
    assert.strictEqual(f.dokument.nummer, 'RE-2026-001'); assert.strictEqual(f.dokument.status, 'offen');
    assert.strictEqual(f.dokument.id, d.id);
    assert.strictEqual(zuege, 1);
    assert.strictEqual(Store.getRechInvoices().length, 1, 'fertiges Dokument zaehlt');
    assert.ok(audit.some(a => a[0] === 'status_geaendert' && /Entwurf fertiggestellt: RE-2026-001/.test(a[5])), 'Protokolleintrag');
    assert.deepStrictEqual(webhooks, [['rechnung', 'RE-2026-001']]);

    // 5) Doppelt (nacheinander und gleichzeitig) = eine Nummer
    const nochmal = await R.fertigstellen(d.id);
    assert.ok(nochmal.ok && nochmal.bereitsFertig); assert.strictEqual(nochmal.dokument.nummer, 'RE-2026-001');
    const d2 = R.speichereEntwurf(basis).dokument;
    const [a, b] = await Promise.all([R.fertigstellen(d2.id), R.fertigstellen(d2.id)]);
    assert.strictEqual(a.dokument.nummer, 'RE-2026-002'); assert.strictEqual(b.dokument.nummer, 'RE-2026-002');
    assert.strictEqual(zuege, 2, 'Doppelklick zieht keine zweite Nummer');

    // 6) Ablehnung: ohne Positionen, Betrag 0, ohne Kunde, unvollstaendige Kundenadresse
    const z0 = zuege;
    const leer = R.speichereEntwurf(Object.assign({}, basis, { positionen: [] })).dokument;
    const r1 = await R.fertigstellen(leer.id);
    assert.ok(!r1.ok && /Position/.test(r1.fehler), r1.fehler);
    const null0 = R.speichereEntwurf(Object.assign({}, basis, { positionen: [{ beschreibung: 'x', menge: 1, einzelpreis: 0, mwstSatz: 19 }] })).dokument;
    const r2 = await R.fertigstellen(null0.id);
    assert.ok(!r2.ok && /0 EUR/.test(r2.fehler), r2.fehler);
    const ohneK = R.speichereEntwurf(Object.assign({}, basis, { kundeId: '' })).dokument;
    assert.ok(!(await R.fertigstellen(ohneK.id)).ok);
    const adr = R.speichereEntwurf(Object.assign({}, basis, { kundeId: 'k2' })).dokument;
    const r3 = await R.fertigstellen(adr.id);
    assert.ok(!r3.ok && /Kundenadresse/.test(r3.fehler), r3.fehler);
    assert.strictEqual(zuege, z0, 'abgelehnt = keine Nummer verbrannt');
    assert.strictEqual(docs().find(x => x.id === leer.id).status, 'entwurf');

    // 7) Gestellte Dokumente sind keine Entwuerfe mehr: nicht loeschbar, nicht als Entwurf ueberschreibbar
    assert.strictEqual(R.entwurfLoeschen(d.id).ok, false);
    assert.strictEqual(R.speichereEntwurf(Object.assign({}, basis, { id: d.id })).ok, false);
    assert.strictEqual(R.speichereEntwurf({ typ: 'stornorechnung', positionen: pos }).ok, false);
    assert.strictEqual(R.speichereEntwurf(Object.assign({}, basis, { datum: '2020-01-01' })).ok, false, 'festgeschriebener Zeitraum');

    // 8) Store-Guards: Entwurf nicht stornieren/versenden/Teilzahlung/Storno-Rechnung
    const g = R.speichereEntwurf(basis).dokument;
    Store.stornoRechInvoice(g.id); Store.setVersandStatus(g.id);
    assert.strictEqual(Store.addRechTeilzahlung(g.id, 10, '2026-12-11'), null);
    assert.strictEqual(await Store.createStornoRechnung(g.id, 'x'), null);
    assert.strictEqual(Store.getRechEntwuerfe().find(x => x.id === g.id).status, 'entwurf');

    // 9) Invariante: ausser store.js liest niemand die Rohliste 'dokumente' (sonst umgeht er den Filter)
    const wurzel = path.join(__dirname, '..');
    const treffer = [];
    (function lauf(dir) {
        for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
            if (['node_modules', '.git', '.claude', 'vendor', 'test', '.superpowers', 'plan', 'docs', 'audits', 'output'].includes(n.name)) continue;
            const p = path.join(dir, n.name);
            if (n.isDirectory()) lauf(p);
            else if (/\.js$/.test(n.name) && /_rech(Get|Set)\(\s*'dokumente'/.test(fs.readFileSync(p, 'utf8'))) treffer.push(path.relative(wurzel, p).replace(/\\/g, '/'));
        }
    })(wurzel);
    assert.deepStrictEqual(treffer.filter(t => t !== 'js/store.js' && t !== 'rechnungen/js/rechnung-formular.js'), [], 'Rohzugriff auf dokumente ausserhalb Store');
    console.log('OK test-rechnung-entwurf');
};
main().catch((err) => { console.error(err); process.exit(1); });
