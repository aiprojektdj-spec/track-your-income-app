// DAC7-Zähler: Schwellen je Plattform und Jahr (30 Verkäufe ODER 2.000 €).
//   node test/test-dac7-zaehler.js
// Sollwerte von Hand: "weniger als 30" und "weniger als 2.000 €" bleiben befreit; ab 30 bzw.
// 2.000 € meldet die Plattform. Warnschwelle 80 % (24 Verkäufe / 1.600 €).
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');

const c = ladeModule(['js/app-dac7.js'], {});
const D = c.Dac7;
let n = 0; const ok = t => { n++; console.log('✓ ' + t); };

function verkaeufe(anzahl, plattform, preis, datum) {
    return Array.from({ length: anzahl }, (_, i) => ({
        id: plattform + i, datum: datum || '2026-03-01', verkaufsplattform: plattform, verkaufspreis: preis
    }));
}

// (a) Schwellen 2026
{
    const s = D._getDac7Schwellen(2026);
    assert.strictEqual(s.verkaeufe, 30);
    assert.strictEqual(s.umsatz, 2000);
    ok('Schwellen 2026 = 30 Verkäufe / 2.000 €');
}

// (b) Status-Grenzen über Verkaufszahl
{
    const sch = D._getDac7Schwellen(2026);
    assert.strictEqual(D.status(0, 0, sch), 'ok');
    assert.strictEqual(D.status(23, 0, sch), 'ok');
    assert.strictEqual(D.status(24, 0, sch), 'nah');   // 80 % von 30
    assert.strictEqual(D.status(29, 0, sch), 'nah');
    assert.strictEqual(D.status(30, 0, sch), 'erreicht');
    ok('Verkaufs-Grenzen: 23 ok, 24 nah, 29 nah, 30 erreicht');
}

// (c) Status-Grenzen über Umsatz
{
    const sch = D._getDac7Schwellen(2026);
    assert.strictEqual(D.status(0, 1599.99, sch), 'ok');
    assert.strictEqual(D.status(0, 1600, sch), 'nah');
    assert.strictEqual(D.status(0, 1999.99, sch), 'nah');
    assert.strictEqual(D.status(0, 2000, sch), 'erreicht');
    ok('Umsatz-Grenzen: 1.599,99 ok, 1.600 nah, 2.000 erreicht');
}

// (d) Nur ein Kriterium reicht zur Meldung (ODER): wenige Verkäufe, aber 2.000 € Umsatz
{
    const z = D.zaehle(verkaeufe(3, 'Vinted', 700), 2026);
    assert.strictEqual(z.plattformen[0].anzahl, 3);
    assert.strictEqual(z.plattformen[0].umsatz, 2100);
    assert.strictEqual(z.plattformen[0].status, 'erreicht');
    ok('2.000 € Umsatz mit 3 Verkäufen = erreicht (ODER-Regel)');
}

// (e) Plattformen getrennt zählen
{
    const sales = [...verkaeufe(30, 'Vinted', 10), ...verkaeufe(5, 'eBay Kleinanzeigen', 10)];
    const z = D.zaehle(sales, 2026);
    const v = z.plattformen.find(p => p.name === 'Vinted');
    const k = z.plattformen.find(p => p.name === 'eBay Kleinanzeigen');
    assert.strictEqual(v.anzahl, 30);
    assert.strictEqual(v.status, 'erreicht');
    assert.strictEqual(k.anzahl, 5);
    assert.strictEqual(k.status, 'ok');
    assert.strictEqual(k.restVerkaeufe, 25);
    ok('Plattformen getrennt: Vinted 30 erreicht, Kleinanzeigen 5 ok');
}

// (f) Nur das Kalenderjahr zählt; Storno und Gegenbuchung zählen nicht
{
    const sales = [
        ...verkaeufe(2, 'Vinted', 100, '2025-12-31'),
        ...verkaeufe(2, 'Vinted', 100, '2027-01-01'),
        { id: 'st', datum: '2026-05-01', verkaufsplattform: 'Vinted', verkaufspreis: 500, storniert: true },
        { id: 'gg', datum: '2026-05-02', verkaufsplattform: 'Vinted', verkaufspreis: 500, gegengebucht: true },
        { id: 'zu', datum: '2026-05-03', verkaufsplattform: 'Vinted', verkaufspreis: 500, _gegenbuchungZu: 'x' },
        { id: 'ok1', datum: '2026-06-01', verkaufsplattform: 'Vinted', verkaufspreis: 50, versandkostenKaeufer: 4.5 },
    ];
    const z = D.zaehle(sales, 2026);
    assert.strictEqual(z.plattformen.length, 1);
    assert.strictEqual(z.plattformen[0].anzahl, 1);
    assert.strictEqual(z.plattformen[0].umsatz, 54.5);
    ok('Jahr-Grenze und Storno/Gegenbuchung ausgeschlossen; Versand zählt zum Umsatz');
}

// (g) Verkäufe ohne Plattform zählen nicht je Plattform, werden aber separat ausgewiesen
{
    const sales = [{ id: 'x', datum: '2026-02-01', verkaufsplattform: '', verkaufspreis: 80 }];
    const z = D.zaehle(sales, 2026);
    assert.strictEqual(z.plattformen.length, 0);
    assert.strictEqual(z.ohnePlattform.anzahl, 1);
    assert.strictEqual(z.ohnePlattform.umsatz, 80);
    ok('Ohne Plattform: nicht gezählt, separat ausgewiesen');
}

// (h) Gleiche Plattform mit anderer Schreibweise wird zusammengefasst
{
    const sales = [
        { id: 'a', datum: '2026-01-05', verkaufsplattform: 'Vinted', verkaufspreis: 10 },
        { id: 'b', datum: '2026-01-06', verkaufsplattform: ' vinted ', verkaufspreis: 10 },
    ];
    const z = D.zaehle(sales, 2026);
    assert.strictEqual(z.plattformen.length, 1);
    assert.strictEqual(z.plattformen[0].anzahl, 2);
    ok('Schreibweise (Groß/Klein, Leerzeichen) wird zusammengefasst');
}

console.log(`\nAlle ${n} DAC7-Zähler-Tests bestanden.`);
