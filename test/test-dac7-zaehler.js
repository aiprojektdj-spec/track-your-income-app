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

// (i) Vergütung nach Abzug der Plattformgebühr (§ 5 Abs. 2 PStTG)
{
    // 100 € + 5 € Versand, 10 % Gebühr auf Brutto 105 € = 10,50 € → Vergütung 94,50 €
    const z = D.zaehle([{ id: 'g', datum: '2026-04-01', verkaufsplattform: 'Vinted', verkaufspreis: 100,
        versandkostenKaeufer: 5, plattformgebuehrProzent: 10 }], 2026);
    assert.strictEqual(z.plattformen[0].umsatz, 94.5);
    assert.strictEqual(z.plattformen[0].gebuehrFehlt, 0);
    ok('Prozent-Gebühr: 10 % auf 105 € Brutto → Vergütung 94,50 €');
}
{
    // Fehlende Gebühr (leer und 0): Gebühr 0, Hinweis gesetzt
    const z = D.zaehle([
        { id: 'l', datum: '2026-04-02', verkaufsplattform: 'eBay', verkaufspreis: 50 },
        { id: 'n', datum: '2026-04-03', verkaufsplattform: 'eBay', verkaufspreis: 50, plattformgebuehrProzent: 0 },
    ], 2026);
    assert.strictEqual(z.plattformen[0].umsatz, 100);
    assert.strictEqual(z.plattformen[0].gebuehrFehlt, 2);
    ok('Gebühr fehlt (leer/0): mit 0 gerechnet, 2 Verkäufe markiert');
}
{
    // Gebühr nur als Betrag gespeichert: wird nicht gelesen, als fehlend markiert
    const z = D.zaehle([{ id: 'b', datum: '2026-04-04', verkaufsplattform: 'Etsy', verkaufspreis: 40, plattformgebuehr: 4 }], 2026);
    assert.strictEqual(z.plattformen[0].umsatz, 40);
    assert.strictEqual(z.plattformen[0].gebuehrFehlt, 1);
    ok('Gebühr nur als Betrag gespeichert: nicht gelesen, als fehlend markiert');
}
{
    // Versand des Verkäufers wird nicht abgezogen
    const z = D.zaehle([{ id: 'v', datum: '2026-04-05', verkaufsplattform: 'Vinted', verkaufspreis: 100,
        versandkostenVerkaufer: 4, plattformgebuehrProzent: 0 }], 2026);
    assert.strictEqual(z.plattformen[0].umsatz, 100);
    ok('Verkäufer-Versand wird nicht von der Vergütung abgezogen');
}
{
    // 2.000 € brutto mit 1 % Gebühr = 1.980 € Vergütung → nah, nicht erreicht
    const z = D.zaehle([{ id: 'x1', datum: '2026-05-01', verkaufsplattform: 'Vinted', verkaufspreis: 2000, plattformgebuehrProzent: 1 }], 2026);
    assert.strictEqual(z.plattformen[0].umsatz, 1980);
    assert.strictEqual(z.plattformen[0].status, 'nah');
    ok('2.000 € brutto mit 1 % Gebühr = 1.980 € Vergütung → nah');
}
{
    // Grenze 1.999,99 € nah, 2.000,00 € erreicht
    const a = D.zaehle([{ id: 'a', datum: '2026-06-01', verkaufsplattform: 'Vinted', verkaufspreis: 1999.99, plattformgebuehrProzent: 0 }], 2026);
    assert.strictEqual(a.plattformen[0].status, 'nah');
    const b = D.zaehle([{ id: 'b', datum: '2026-06-01', verkaufsplattform: 'Vinted', verkaufspreis: 2000, plattformgebuehrProzent: 0 }], 2026);
    assert.strictEqual(b.plattformen[0].status, 'erreicht');
    ok('Grenze 1.999,99 € nah, 2.000,00 € erreicht');
}

// (j) Darstellung: leerer Store leert den Abschnitt, ohne zu brechen; fehlende Plattform und
// fehlende Gebühr werden im HTML korrekt ausgewiesen (Stub-DOM, kein Browser).
{
    const el = { innerHTML: 'ALT' };
    const ctx = ladeModule(['js/app-dac7.js'], {
        document: { getElementById: id => (id === 'dac7Section' ? el : null) },
        Utils: { escapeHtml: s => String(s).replace(/</g, '&lt;').replace(/>/g, '&gt;') }
    });
    ctx.Dac7.renderSection([], 2026);
    assert.strictEqual(el.innerHTML, '');
    ctx.Dac7.renderSection(undefined, 2026);
    assert.strictEqual(el.innerHTML, '');
    ok('Leerer Store und undefined-Verkäufe: Abschnitt leer, kein Absturz');
    ctx.Dac7.renderSection([{ id: 'o', datum: '2026-02-01', verkaufspreis: 80 }], 2026);
    assert.ok(el.innerHTML.includes('Ohne Plattform erfasst: 1 Verkäufe'));
    assert.ok(!el.innerHTML.includes('dac7-status-erreicht'));
    ok('Nur Verkäufe ohne Plattform: Hinweis statt Plattform-Zeile');
    ctx.Dac7.renderSection([{ id: 'f', datum: '2026-02-02', verkaufsplattform: 'Vinted', verkaufspreis: 50 }], 2026);
    assert.ok(el.innerHTML.includes('Gebühr nicht erfasst bei 1 Verkauf'));
    ok('Fehlende Gebühr erscheint im Hinweis der Plattform');
    ctx.Dac7.renderSection([{ id: 'h', datum: '2026-02-03', verkaufsplattform: '<b>x</b>', verkaufspreis: 5, plattformgebuehrProzent: 5 }], 2026);
    assert.ok(!el.innerHTML.includes('<b>x</b>'));
    ok('Plattformname wird escaped ausgegeben');
}

console.log(`\nAlle ${n} DAC7-Zähler-Tests bestanden.`);
