// node test/test-rechnung-nummer.js — Nummernformat (RechNummer)
'use strict';
const assert = require('assert');
const fs = require('fs');
const { ladeModule } = require('./_lade-module');

let u = {};
const Store = { getRechUnternehmen: () => JSON.parse(JSON.stringify(u)), saveRechUnternehmen: (o) => { u = JSON.parse(JSON.stringify(o)); } };
const { RechNummer: R } = ladeModule(['rechnungen/js/rechnung-nummer.js'], { Store });
const heute = new Date().toLocaleDateString('sv-SE');
const plus = (t) => { const d = new Date(); d.setDate(d.getDate() + t); return d.toLocaleDateString('sv-SE'); };

// Standard = heutige Nummern (Store: RE/AN/GU 3 Stellen, SR 4 Stellen)
const std = R.einstellungFuer(heute);
assert.strictEqual(R.format('rechnung', 2026, 1, std), 'RE-2026-001');
assert.strictEqual(R.format('angebot', 2026, 12, std), 'AN-2026-012');
assert.strictEqual(R.format('gutschrift', 2027, 7, std), 'GU-2027-007');
assert.strictEqual(R.format('stornorechnung', 2026, 3, std), 'SR-2026-0003');
assert.strictEqual(R.format('rechnung', 2026, 1234, std), 'RE-2026-1234', 'laengere Zahlen nicht abgeschnitten');
assert.strictEqual(R.format('rechnung', 2027, 1, std), 'RE-2027-001', 'Jahreswechsel');

// Ungueltige Muster
for (const m of ['', 'RE-{JJJJ}', '{TYP}-{LFD:3}{LFD:3}', '{LFD:3}', '{TYP}/{LFD:3}', '{TYP}\\{LFD:3}',
    '<b>{TYP}</b>{LFD:3}', '{TYP}-{LFD:0}', '{TYP}-{XYZ}-{LFD:3}', '{TYP}"{LFD:3}', 'x'.repeat(41) + '{TYP}{LFD:3}', '{TYP}-{JJJJ}{JJJJ}{LFD:3}', '{TYP}-{LFD:3}', '{TYP}{LFD:3}-{JJJJ}']) {
    assert.ok(R.pruefeMuster(m), 'muss abgelehnt werden: ' + m);
    assert.strictEqual(R.wechseln(m, plus(1)).ok, false);
}
assert.ok(R.pruefeMuster(' {TYP}-{JJJJ}-{LFD:3}'), 'untrimmed abgelehnt');
assert.deepStrictEqual(u, {}, 'abgelehnte Wechsel speichern nichts');
assert.strictEqual(R.wechseln('{TYP}-{JJJJ}-{LFD:3}', 'morgen').ok, false, 'Stichtag ungueltig');
assert.strictEqual(R.wechseln('{TYP}-{JJJJ}-{LFD:3}', plus(-1)).ok, false, 'Stichtag in der Vergangenheit');

// Zaehler lueckenlos ueber den Wechsel (Wechsel mitten im Jahr, Stichtag heute)
const vergeben = ['RE-2026-001', 'RE-2026-002', 'RE-2026-003'];
assert.strictEqual(R.wechseln('{TYP}-{LFD:3}-{JJJJ}', heute).ok, true);
assert.strictEqual(R.wechseln('{TYP}-{JJJJ}-{LFD:3}', plus(5)).ok, false, 'zweiter Wechsel abgelehnt');
assert.strictEqual(u.nummernformat.muster, '{TYP}-{LFD:3}-{JJJJ}', 'erster Wechsel bleibt');
const neu = R.einstellungFuer(heute);
const n4 = R.format('rechnung', 2026, 4, neu);
assert.strictEqual(n4, 'RE-004-2026');
assert.ok(!vergeben.includes(n4));
assert.strictEqual(R.nummer('rechnung', 2026, 5), 'RE-005-2026', 'Store-Haken nutzt neues Muster');

// Stichtag in der Zukunft: davor altes Muster, ab Stichtag neues; Bestandsnummern bleiben
u = {};
const ab = plus(10);
assert.strictEqual(R.wechseln('{TYP}{JJJJ}-{LFD:5}', ab).ok, true);
assert.strictEqual(R.nummer('rechnung', 2026, 4), 'RE-2026-004', 'heute (vor Stichtag) altes Muster');
assert.strictEqual(R.einstellungFuer(plus(9)).muster, null);
assert.strictEqual(R.einstellungFuer(ab).muster, '{TYP}{JJJJ}-{LFD:5}');
assert.strictEqual(R.format('angebot', 2026, 4, R.einstellungFuer(ab)), 'AN2026-00004');
assert.strictEqual(R.format('stornorechnung', 2026, 1, R.einstellungFuer(plus(11))), 'SR2026-00001');
assert.strictEqual(R.wechseln('{TYP}-{JJJJ}-{LFD:3}', plus(20)).ok, false, 'zweiter Wechsel abgelehnt');

// Store-Haken vorhanden (4 Stellen) und Standardfall ohne Modul unveraendert
const src = fs.readFileSync(__dirname + '/../js/store.js', 'utf8');
assert.strictEqual((src.match(/RechNummer\.nummer\(/g) || []).length, 4);

// ---- I2: boeses Muster aus Sync -> Standard
u = { nummernformat: { muster: '<img onerror=x>{TYP}{LFD:3}', ab: '2000-01-01', vorher: '../{TYP}{LFD:3}' } };
assert.strictEqual(R.nummer('rechnung', 2026, 2), 'RE-2026-002');
assert.strictEqual(R.einstellungFuer('1999-01-01').muster, null);

// ---- C2: Server-Modus — Wechsel erlaubt (Server wendet das Muster an, 20261215000001), Vorschau nach Muster
u = {};
const fakeSrv = (an) => ({ vergibtNummer: (c) => an && c === 'co_x' });
{
    const c2 = ladeModule(['rechnungen/js/rechnung-nummer.js'], { Store: Object.assign({ _companyId: 'co_x' }, Store), ServerStore: fakeSrv(true) });
    assert.strictEqual(c2.RechNummer.nummer('rechnung', 2026, 1), 'RE-2026-001');
    assert.strictEqual(c2.RechNummer.wechseln('{TYP}-{LFD:4}-{JJJJ}', heute).ok, true);
    assert.strictEqual(c2.RechNummer.nummer('rechnung', 2026, 1), 'RE-0001-2026');
    u = {};
    const c3 = ladeModule(['rechnungen/js/rechnung-nummer.js'], { Store: Object.assign({ _companyId: 'co_x' }, Store), ServerStore: fakeSrv(false) });
    assert.strictEqual(c3.RechNummer.wechseln('{TYP}-{JJJJ}-{LFD:3}', plus(1)).ok, true);
}

// ---- C1: Speichern der Unternehmensdaten erhaelt nummernformat
{
    let gespeichert = null, handler = null;
    const nf = { muster: '{TYP}-{JJJJ}-{LFD:4}', ab: plus(3), vorher: null };
    const el = () => ({ value: 'X', style: {}, addEventListener(ev, h) { if (ev === 'click' && !handler) handler = h; }, classList: { add() {}, remove() {} } });
    const doc = { getElementById: () => el() };
    const St = { getRechUnternehmen: () => ({ firmenname: 'Alt', nummernformat: nf, extra: 1 }), getSettings: () => ({}), saveRechUnternehmen: (o) => { gespeichert = o; } };
    const c4 = ladeModule(['rechnungen/js/unternehmensdaten.js'], { Store: St, document: doc, Utils: { showToast() {} }, RechApp: { navigate() {} }, setTimeout: () => 0 });
    c4.Unternehmensdaten.init();
    assert.ok(handler, 'Speichern-Handler nicht gefunden');
    handler();
    assert.ok(gespeichert, 'nicht gespeichert');
    assert.deepStrictEqual(gespeichert.nummernformat, nf, 'nummernformat beim Speichern verloren');
    assert.strictEqual(gespeichert.extra, 1);
}

// ---- Oberflaeche unter Einstellungen (RechEinstellungen): Vorschau, Rueckfrage, Sperren
{
    let e = {}, frage = '', ja = false, ro = false;
    const meldungen = [];
    const St = { getRechUnternehmen: () => JSON.parse(JSON.stringify(e)), saveRechUnternehmen: o => { e = JSON.parse(JSON.stringify(o)); },
        getRechInvoiceCounter: () => ({ _year: Number(heute.slice(0, 4)), RE: 7 }), _isReadonlyCompany: () => ro };
    const c = ladeModule(['rechnungen/js/rechnung-nummer.js', 'rechnungen/js/rechnung-einstellungen.js'], { Store: St,
        Utils: { escapeHtml: String, todayISO: () => heute, showToast: t => meldungen.push(t) }, confirm: t => { frage = t; return ja; } });
    const E = c.RechEinstellungen, jahr = heute.slice(0, 4);
    assert.ok(/id="rlNrMuster"/.test(E.render()) && /id="rlNrAb"/.test(E.render()), 'Felder');
    assert.ok(!/\sstyle=|onclick/.test(E.render()));
    assert.strictEqual(E.vorschauText('{TYP}-{JJJJ}-{LFD:4}', heute), 'Nächste Rechnungsnummer: RE-' + jahr + '-0008');
    assert.ok(/genau einmal/.test(E.vorschauText('{TYP}-{LFD:3}', heute)), 'deutscher Fehlertext');
    assert.strictEqual(E.wechsle('{TYP}-{JJJJ}-{LFD:4}', heute), false, 'ohne Bestaetigung nichts');
    assert.ok(/EINMAL/.test(frage)); assert.deepStrictEqual(e, {});
    ja = true; ro = true;
    assert.strictEqual(E.wechsle('{TYP}-{JJJJ}-{LFD:4}', heute), false, 'nur lesen'); assert.deepStrictEqual(e, {});
    assert.ok(/Nur lesen/.test(E.render()) && !/id="rlNrMuster"/.test(E.render()));
    ro = false;
    assert.strictEqual(E.wechsle('{TYP}-{JJJJ}-{LFD:4}', heute), true);
    const h = E.render();
    assert.ok(/schon einmal geändert/.test(h) && !/id="rlNrMuster"/.test(h), 'gesperrt mit Erklaerung');
    const srv = ladeModule(['rechnungen/js/rechnung-nummer.js', 'rechnungen/js/rechnung-einstellungen.js'], { Store: Object.assign({ _companyId: 'x' }, St),
        ServerStore: { vergibtNummer: () => true }, Utils: { escapeHtml: String, todayISO: () => heute, showToast() {} } });
    assert.ok(!/Server-Modus/.test(srv.RechEinstellungen.render()), 'Server-Modus sperrt nicht mehr');
}

// ---- Store-Integration (echte Store-Logik)
function makeLS() {
    const m = new Map();
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); },
        removeItem: k => { m.delete(k); }, key: i => Array.from(m.keys())[i] ?? null, get length() { return m.size; } };
}
function welt() {
    const ls = makeLS();
    ls.setItem('oyi_companies', JSON.stringify([{ id: 'co_a', name: 'A', land: 'DE' }]));
    ls.setItem('oyi_active_company', 'co_a'); ls.setItem('oyi_device_id', 'dev');
    const c = ladeModule(['js/utils.js', 'js/steuerstatus.js', 'js/rechnung-summen.js', 'js/store.js', 'rechnungen/js/rechnung-nummer.js'], {
        localStorage: ls, sessionStorage: makeLS(), setTimeout: () => 0, clearTimeout: () => {},
        confirm: () => true, prompt: () => null, navigator: {}, TextEncoder, crypto: require('crypto').webcrypto });
    c.Utils.showToast = () => {};
    c.Store.setCompany('co_a');
    return c;
}
const jahr = new Date().getFullYear();
(async () => {
    // Standard: peek == next, Standardformat heutiger Nummern
    {
        const c = welt(), S = c.Store;
        const p = S.peekRechInvoiceNumber('rechnung');
        assert.strictEqual(p, `RE-${jahr}-001`);
        assert.strictEqual(await S.nextRechInvoiceNumber('rechnung'), p);
        assert.strictEqual(S.peekStornoNumber(), `SR-${jahr}-0001`);
        assert.strictEqual(await S.nextStornoNumber(), `SR-${jahr}-0001`);
        assert.strictEqual(S.peekRechInvoiceNumber('angebot'), `AN-${jahr}-001`);
        // Jahreswechsel: Zaehler eines alten Jahres beginnt neu
        S._rechSet('invoice_counter', { _year: jahr - 1, RE: 41, AN: 0, GU: 0 });
        assert.strictEqual(S.peekRechInvoiceNumber('rechnung'), `RE-${jahr}-001`);
        assert.strictEqual(await S.nextRechInvoiceNumber('rechnung'), `RE-${jahr}-001`);
    }
    // Wechsel: lueckenlos, peek == next, Kollision mit vorhandener Nummer wird uebersprungen
    {
        const c = welt(), S = c.Store;
        const n1 = await S.nextRechInvoiceNumber('rechnung'), n2 = await S.nextRechInvoiceNumber('rechnung');
        S.saveRechInvoice({ id: 'i1', nummer: n1, typ: 'rechnung', status: 'versendet', datum: heute, positionen: [] });
        assert.deepStrictEqual([n1, n2], [`RE-${jahr}-001`, `RE-${jahr}-002`]);
        assert.strictEqual(c.RechNummer.wechseln('{TYP}/{JJJJ}'.replace('/', '-') + '-N{LFD:4}', heute).ok, true);
        const p = S.peekRechInvoiceNumber('rechnung');
        assert.strictEqual(p, `RE-${jahr}-N0003`);
        assert.strictEqual(await S.nextRechInvoiceNumber('rechnung'), p);
        assert.strictEqual(await S.nextRechInvoiceNumber('rechnung'), `RE-${jahr}-N0004`);
        // Kollision: Dokument mit N0005 existiert schon -> uebersprungen, kein Doppel
        S.saveRechInvoice({ id: 'i2', nummer: `RE-${jahr}-N0005`, typ: 'rechnung', status: 'versendet', datum: heute, positionen: [] });
        assert.strictEqual(await S.nextRechInvoiceNumber('rechnung'), `RE-${jahr}-N0006`);
        assert.strictEqual(await S.nextStornoNumber(), `SR-${jahr}-N0001`);
        assert.ok(S.getRechInvoiceCounter().RE >= 6);
        // Bestandsnummer bleibt unveraendert
        assert.ok(S.getRechInvoices ? true : true);
        assert.strictEqual((S._rechGet('dokumente') || []).find(d => d.id === 'i1').nummer, n1);
        // Wechsel jetzt abgelehnt, auch ueber Store-Stand
        assert.strictEqual(c.RechNummer.wechseln('{TYP}-{JJJJ}-{LFD:3}', plus(2)).ok, false);
    }
    // I3: Nachbearbeitung des Merge-Ergebnisses (Rest bleibt wie bisher)
    {
        const c = welt(), S = c.Store;
        const k = 'co_a__rechnungsbuch_unternehmen';
        const nfA = { muster: '{TYP}-{JJJJ}-{LFD:4}', ab: '2026-12-20', vorher: null };
        const nfB = { muster: '{TYP}.{JJJJ}.{LFD:3}', ab: '2027-01-01', vorher: null };
        const nz = (sieger, l, r) => S._nummernformatNachziehen(k, sieger, l, r);
        // Geraet A: Format gesetzt; Geraet B: Firmenname geaendert (gewinnt bei LWW) -> beides bleibt
        const A = { firmenname: 'alt', nummernformat: nfA }, B = { firmenname: 'neu' };
        const m = nz(B, A, B);
        assert.strictEqual(m.firmenname, 'neu'); assert.strictEqual(m.nummernformat, nfA);
        assert.strictEqual(nz(A, A, B), A, 'unveraendert -> gleiches Objekt');
        assert.strictEqual(nz({ nummernformat: nfA }, { nummernformat: nfA }, { nummernformat: nfB }).nummernformat, nfB, 'ab nicht rueckwaerts');
        assert.strictEqual(nz({ nummernformat: nfB }, { nummernformat: nfB }, { nummernformat: nfA }).nummernformat, nfB);
        assert.strictEqual(nz({ firmenname: 'x' }, { firmenname: 'x' }, { firmenname: 'y' }).nummernformat, undefined);
        const andere = { kunden: 1 };
        assert.strictEqual(JSON.stringify(nz(andere, { nummernformat: nfA }, undefined)), JSON.stringify({ kunden: 1, nummernformat: nfA }));
        assert.strictEqual(S._nummernformatNachziehen('co_a__rechnungsbuch_kunden', [], [], []).length, 0, 'andere Keys unberuehrt');
        assert.strictEqual(S._mergeGobdWert(k, A, B), undefined, 'kein Gesamtmerge fuer unternehmen');
    }
    console.log('test-rechnung-nummer: OK');
})().catch(e => { console.error(e); process.exit(1); });
