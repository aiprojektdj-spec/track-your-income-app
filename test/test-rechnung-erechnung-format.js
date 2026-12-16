// node test/test-rechnung-erechnung-format.js — Formatwahl pdf/zugferd/xrechnung (RechErechnung)
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');

let settings = { ustMode: 'regel' };
const Store = { getSettings: () => settings };
const { RechErechnung: R } = ladeModule(['rechnungen/js/rech-erechnung.js'], { Store });

const firma = { firma: 'Muster GmbH', land: 'DE' };
const re = (extra) => Object.assign({ typ: 'rechnung', isKlein: false }, extra || {});

// Standard: ZUGFeRD freigegeben (nach externer Validierung 2026-12-15); Flag aus => pdf
assert.strictEqual(R.zugferdFreigegeben, true);
R.zugferdFreigegeben = false;
assert.strictEqual(R.formatFuer(re(), firma, 1000), 'pdf', 'Flag aus: pdf statt zugferd');
assert.strictEqual(R.formatFuer(re({ leitwegId: '04011000-1234512345-35' }), firma, 10), 'xrechnung', 'Leitweg-ID gewinnt immer');
assert.strictEqual(R.formatFuer(re({ leitwegId: 'x', typ: 'angebot' }), firma, 10), 'pdf', 'Angebot nie xrechnung, auch mit alter Leitweg-ID');
for (const t of ['rechnung', 'gutschrift', 'stornorechnung']) assert.strictEqual(R.formatFuer(re({ leitwegId: 'x', typ: t }), firma, 10), 'xrechnung', t);
assert.strictEqual(typeof R.grenzeKleinbetrag, 'function');
assert.strictEqual(R.grenzeKleinbetrag(2025), 250);
assert.strictEqual(R.grenzeKleinbetrag(2030), 250);

R.zugferdFreigegeben = true;
try {
    assert.strictEqual(R.formatFuer(re(), firma, 1000), 'zugferd', 'B2B DE > 250');
    assert.strictEqual(R.formatFuer(re({ typ: 'gutschrift' }), firma, 1000), 'zugferd', 'Gutschrift');
    assert.strictEqual(R.formatFuer(re({ typ: 'stornorechnung' }), firma, -1000), 'zugferd', 'Storno negativ: Betrag zaehlt');
    assert.strictEqual(R.formatFuer(re({ typ: 'angebot' }), firma, 1000), 'pdf', 'Angebot');
    assert.strictEqual(R.formatFuer(re({ typ: 'mahnung' }), firma, 1000), 'pdf', 'sonstiger Typ');
    // Kunde
    assert.strictEqual(R.formatFuer(re(), { firma: '', land: 'DE' }, 1000), 'pdf', 'Privatkunde');
    assert.strictEqual(R.formatFuer(re(), { firma: '   ' }, 1000), 'pdf', 'Firma nur Leerzeichen');
    assert.strictEqual(R.formatFuer(re(), null, 1000), 'pdf', 'kein Kunde');
    assert.strictEqual(R.formatFuer(re(), { firma: 'X', land: 'FR' }, 1000), 'pdf', 'Ausland');
    assert.strictEqual(R.formatFuer(re(), { firma: 'X' }, 1000), 'zugferd', 'Land leer = DE');
    assert.strictEqual(R.formatFuer(re(), { firma: 'X', land: 'de' }, 1000), 'zugferd', 'Land klein geschrieben');
    // Kleinunternehmer
    assert.strictEqual(R.formatFuer(re({ isKlein: true }), firma, 1000), 'pdf', 'Kleinunternehmer (inv.isKlein)');
    settings = { ustMode: 'klein' };
    assert.strictEqual(R.formatFuer({ typ: 'rechnung' }, firma, 1000), 'pdf', 'Kleinunternehmer (Settings)');
    settings = { ustMode: 'regel' };
    assert.strictEqual(R.formatFuer({ typ: 'rechnung' }, firma, 1000), 'zugferd', 'Regelbesteuerer ohne isKlein');
    // Grenzwerte 250 Euro brutto
    assert.strictEqual(R.formatFuer(re(), firma, 250), 'pdf', '250,00');
    assert.strictEqual(R.formatFuer(re(), firma, 250.00), 'pdf');
    assert.strictEqual(R.formatFuer(re(), firma, 250.01), 'zugferd', '250,01');
    assert.strictEqual(R.formatFuer(re({ typ: 'stornorechnung' }), firma, -250), 'pdf', 'Storno -250,00');
    assert.strictEqual(R.formatFuer(re({ typ: 'stornorechnung' }), firma, -250.01), 'zugferd', 'Storno -250,01');
    assert.strictEqual(R.formatFuer(re(), firma, 0), 'pdf', 'Betrag 0');
    assert.strictEqual(R.formatFuer(re(), firma, NaN), 'pdf', 'ungueltiger Betrag: sicherer Weg');
    // Reverse Charge / Steuerbefreiung: 250-Grenze gilt nicht
    for (const t of ['§ 13b UStG', '§13 b UStG', 'nach 13b', '§ 6a UStG', '§ 3c UStG', '§13B']) assert.strictEqual(R.formatFuer(re({ steuerbefreiung: t }), firma, 100), 'zugferd', t);
    assert.strictEqual(R.formatFuer(re({ reverseCharge: true }), firma, 100), 'pdf', 'totes Flag wirkt nicht');
    // formatFuer nutzt grenzeKleinbetrag
    const orig = R.grenzeKleinbetrag;
    R.grenzeKleinbetrag = () => 500;
    assert.strictEqual(R.formatFuer(re(), firma, 300), 'pdf', 'Grenze kommt aus grenzeKleinbetrag');
    R.grenzeKleinbetrag = orig;
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Steuerschuldnerschaft des Leistungsempfaengers (§ 13b UStG)' }), firma, 100), 'zugferd', '13b Text');
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1a, § 6 UStG)' }), firma, 100), 'pdf', 'Ausfuhr bei DE-Kunde unter 250: weiter pdf');
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Innergemeinschaftliche Lieferung § 6a UStG' }), firma, 100), 'zugferd', '6a unter 250');
    // §4 Nr. 8-29 steuerfrei: kein E-Rechnungszwang
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Steuerfrei nach § 4 Nr. 14 UStG' }), firma, 1000), 'pdf', '4 Nr. 14');
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Steuerfrei nach § 4 Nr. 8 UStG' }), firma, 1000), 'pdf', '4 Nr. 8');
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Steuerfrei nach § 4 Nr. 29 UStG' }), firma, 1000), 'pdf', '4 Nr. 29');
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Steuerfrei nach § 4 Nr. 7 UStG' }), firma, 1000), 'zugferd', '4 Nr. 7 nicht ausgenommen');
    assert.strictEqual(R.formatFuer(re({ steuerbefreiung: 'Steuerfrei nach § 4 Nr. 30 UStG' }), firma, 1000), 'zugferd', '4 Nr. 30 nicht ausgenommen');
} finally { R.zugferdFreigegeben = false; }
assert.strictEqual(R.formatFuer(re(), firma, 1000), 'pdf', 'Flag wieder aus');
R.zugferdFreigegeben = true;
console.log('test-rechnung-erechnung-format: OK');
