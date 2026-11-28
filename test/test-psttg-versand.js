// PStTG-Schwelle im Fristenkalender (js/steuertermine.js) mit Käufer-Versand.
//
// Bis 2026-11-28 summierte Steuertermine._pstTgPflicht-Vorgänger nur `verkaufspreis`, die
// Plattformanalyse in js/statistiken.js dagegen Artikel + Käufer-Versand (Betreiberentscheidung
// 2026-09-18). Entscheidung User 2026-11-28: beide mit Versand, über eine gemeinsame Funktion
// Statistiken._pstTgUmsatz. Grenzfall aus dem Statistik-Fund: 1.950 € Artikel + 80 € Versand
// = 2.030 € → gemeldet.
//
// Laedt den echten Code (statistiken.js + steuertermine.js) per ladeModule. Strikte Vergleiche.
'use strict';
const { ladeModule } = require('./_lade-module');

let pass = 0, total = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { console.error('✗ FAIL ' + name); process.exitCode = 1; }
}

const ctx = ladeModule(['js/statistiken.js', 'js/steuertermine.js'], { Store: {}, Utils: {}, document: undefined });
const S = ctx.Statistiken, T = ctx.Steuertermine;

// ── 1) gemeinsame Umsatzfunktion ───────────────────────────────────────────────
check('Umsatz: 1950 + 80 Versand = 2030', S._pstTgUmsatz({ verkaufspreis: 1950, versandkostenKaeufer: 80 }) === 2030);
check('Umsatz: Strings werden gelesen', S._pstTgUmsatz({ verkaufspreis: '10.5', versandkostenKaeufer: '4.5' }) === 15);
check('Umsatz: ohne Versand = Artikelpreis', S._pstTgUmsatz({ verkaufspreis: 25 }) === 25);
check('Umsatz: leerer Datensatz = 0', S._pstTgUmsatz({}) === 0);

// ── 2) Grenzfall 1.950 € + 80 € Versand ────────────────────────────────────────
let r = T._pstTgPflicht([{ datum: '2026-05-01', verkaufsplattform: 'Vinted', verkaufspreis: 1950, versandkostenKaeufer: 80 }], 2026);
check('Grenzfall: 1950 + 80 Versand -> Vinted gemeldet', r.length === 1 && r[0][0] === 'Vinted');
check('Grenzfall: Umsatz 2030 mit Versand', r.length === 1 && r[0][1].umsatz === 2030 && r[0][1].count === 1);

// Ohne Versand bleibt derselbe Artikel unter 2.000 €
r = T._pstTgPflicht([{ datum: '2026-05-01', verkaufsplattform: 'Vinted', verkaufspreis: 1950 }], 2026);
check('ohne Versand: 1950 -> nicht gemeldet', r.length === 0);

// Genau 2.000 € (1.990 + 10) zählt als erreicht (>=)
r = T._pstTgPflicht([{ datum: '2026-05-01', verkaufsplattform: 'eBay', verkaufspreis: 1990, versandkostenKaeufer: 10 }], 2026);
check('genau 2000 inkl. Versand -> gemeldet', r.length === 1 && r[0][1].umsatz === 2000);

// ── 3) Jahr, Plattform-Trennung, Anzahl-Schwelle ───────────────────────────────
r = T._pstTgPflicht([
    { datum: '2025-12-31', verkaufsplattform: 'Vinted', verkaufspreis: 1950, versandkostenKaeufer: 80 }, // Vorjahr
    { datum: '2026-01-02', verkaufsplattform: 'Vinted', verkaufspreis: 100, versandkostenKaeufer: 5 },
    { datum: '2026-01-03', verkaufsplattform: 'eBay', verkaufspreis: 1000, versandkostenKaeufer: 999 }   // 1999
], 2026);
check('Vorjahr zaehlt nicht, eBay 1999 unter Schwelle -> keiner gemeldet', r.length === 0);

const dreissig = Array.from({ length: 30 }, (_, i) => ({ datum: '2026-03-01', verkaufsplattform: 'Kleiderkreisel', verkaufspreis: 1 }));
r = T._pstTgPflicht(dreissig, 2026);
check('30 Verkaeufe -> gemeldet', r.length === 1 && r[0][1].count === 30);
r = T._pstTgPflicht(dreissig.slice(1), 2026);
check('29 Verkaeufe, 29 € -> nicht gemeldet', r.length === 0);

// Vor 2023 keine Meldepflicht (Jahresfunktion)
r = T._pstTgPflicht([{ datum: '2022-05-01', verkaufsplattform: 'Vinted', verkaufspreis: 5000 }], 2022);
check('2022: keine Meldepflicht', r.length === 0);

console.log('\n' + pass + '/' + total + ' Tests bestanden ' + (pass === total ? '✅' : '❌'));
