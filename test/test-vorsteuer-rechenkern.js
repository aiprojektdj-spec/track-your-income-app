// Vorsteuer-Rechenkern (js/vorsteuer.js) — Testluecke A4 #4.
//
// Bisher getestet: _calcFromExpenses (test-vorsteuer-ustsatz-unklar.js, test-nicht-abziehbare-ba.js)
// und _calcRcAusgaben (test-kfz-1prozent.js). Hier: _calcFromPurchases, _belegCheck,
// _belegSummary, _calcManualEntries, _calcTotal, _periodStart/_periodEnd.
//
// Laedt den echten Code per ladeModule (utils.js + vorsteuer.js), nur Store ist ein Mock.
// Getestet wird Eingabe -> Ergebnis, keine internen Konstantennamen. Die Betraege sind so
// gewaehlt, dass Brutto/(1+Satz) im Gleitkomma exakt aufgeht — darum strikt `===`, kein Epsilon.
'use strict';
const { ladeModule } = require('./_lade-module');

let pass = 0, total = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { console.error('✗ FAIL ' + name); process.exitCode = 1; }
}

const daten = { purchases: [], ausgaben: [], vorsteuer_entries: [], settings: {} };
const Store = {
    get: k => daten[k],
    set: (k, v) => { daten[k] = v; },
    getPurchases: () => daten.purchases,
    getExpenses: () => daten.ausgaben,
    getSettings: () => daten.settings,
    isPeriodLocked: d => !!daten.gesperrtBis && String(d) <= daten.gesperrtBis
};
const ctx = ladeModule(['js/einkauf-ust.js', 'js/utils.js', 'js/vorsteuer.js'], { Store, document: undefined });
const V = ctx.Vorsteuer;
const JAHR = ['2026-01-01', '2026-12-31'];

// ── 1) _calcFromPurchases ──────────────────────────────────────────────────────
daten.purchases = [
    { datum: '2026-02-01', einkaufspreis: 119, anzahl: 1, ustSatz: 19 },      // VSt 19, netto 100
    { datum: '2026-02-02', einkaufspreis: 119, anzahl: 2, ustSatz: '19' },    // Menge 2 -> VSt 38, netto 200
    { datum: '2026-02-03', einkaufspreis: 107, anzahl: 1, ustSatz: 7 },       // VSt 7, netto 100
    { datum: '2026-02-04', einkaufspreis: 500, anzahl: 1, ustSatz: 0 },       // Privatankauf: keine VSt
    { datum: '2026-02-05', einkaufspreis: 119, anzahl: 1, ustSatz: 19, storniert: true }, // storniert
    { datum: '2025-12-31', einkaufspreis: 119, anzahl: 1, ustSatz: 19 },      // ausserhalb
    { datum: '2026-02-06', einkaufspreis: 59.5 }                              // ohne Satz/Menge
];
let p = V._calcFromPurchases(...JAHR);
// Einkauf ohne Satz = unklar, keine Vorsteuer — wie bei Ausgaben (Entscheidung User 2026-11-28;
// bis dahin hielt dieser Test absichtlich den 19 %-Fallback fest: 66,5 / 350)
check('Einkauf: vst19 = 19 + 38 = 57 (ohne Satz keine VSt, Menge zaehlt)', p.vst19 === 57);
check('Einkauf: netto19 = 100 + 200 = 300', p.netto19 === 300);
check('Einkauf: ohne Satz -> unklarCount 1, unklarBetrag 59,5 (ohne anzahl = 1)', p.unklarCount === 1 && p.unklarBetrag === 59.5);
check('Einkauf: vst7 = 7', p.vst7 === 7);
check('Einkauf: netto7 = 100', p.netto7 === 100);
check('Einkauf: count = 5 (storniert und Vorjahr raus, 0 %-Ankauf zaehlt mit)', p.count === 5);

// ustSatz 0 als String darf nicht auf 19 fallen
daten.purchases = [{ datum: '2026-03-01', einkaufspreis: 119, anzahl: 1, ustSatz: '0' }];
p = V._calcFromPurchases(...JAHR);
check("Einkauf: ustSatz '0' -> keine Vorsteuer", p.vst19 === 0 && p.vst7 === 0);
// kaputter Satz -> unklar, nie raten (wie Vorsteuer._expenseUstRaw)
daten.purchases = [{ datum: '2026-03-01', einkaufspreis: 119, anzahl: 1, ustSatz: 'abc' }];
p = V._calcFromPurchases(...JAHR);
check("Einkauf: ustSatz 'abc' -> unklar, 0 Vorsteuer", p.vst19 === 0 && p.vst7 === 0 && p.unklarCount === 1 && p.unklarBetrag === 119);
// leerer String und null ebenso unklar
daten.purchases = [{ datum: '2026-03-01', einkaufspreis: 119, ustSatz: '' }, { datum: '2026-03-02', einkaufspreis: 238, ustSatz: null }];
p = V._calcFromPurchases(...JAHR);
check("Einkauf: ustSatz '' und null -> unklar (2 Stueck, 357 €)", p.vst19 === 0 && p.unklarCount === 2 && p.unklarBetrag === 357);
// Sammel-Einkauf aus dem Lager: mwst_satz zaehlt, wenn ustSatz fehlt
daten.purchases = [{ datum: '2026-03-01', einkaufspreis: 119, mwst_satz: 19 }, { datum: '2026-03-02', einkaufspreis: 50, mwst_satz: 0 }];
p = V._calcFromPurchases(...JAHR);
check('Einkauf: Bulk mwst_satz 19 -> VSt 19, mwst_satz 0 -> keine, nichts unklar', p.vst19 === 19 && p.unklarCount === 0);

// Kleinunternehmer-Zeitraum: SteuerStatus.istRegel false -> nicht in der Vorsteuer
daten.purchases = [
    { datum: '2026-03-01', einkaufspreis: 119, anzahl: 1, ustSatz: 19, ku: true },
    { datum: '2026-03-02', einkaufspreis: 238, anzahl: 1, ustSatz: 19 }
];
ctx.SteuerStatus = { istRegel: r => !r.ku };
p = V._calcFromPurchases(...JAHR);
check('Einkauf: KU-Zeitraum zaehlt nicht (vst19 = 38, count = 1)', p.vst19 === 38 && p.count === 1);
delete ctx.SteuerStatus;

// ── 2) _belegCheck: §33 UStDV Kleinbetrag bis einschliesslich 250 € ────────────
let b = V._belegCheck({ lieferant: 'Muster GmbH' }, 250);
check('Beleg: 250,00 € = Kleinbetrag, Name reicht', b.kleinbetrag === true && b.complete === true);
b = V._belegCheck({ lieferant: 'Muster GmbH' }, 250.01);
check('Beleg: 250,01 € kein Kleinbetrag, Steuer-ID fehlt',
    b.kleinbetrag === false && b.complete === false && b.missing.length === 1 && b.missing[0] === 'Steuernr./USt-IdNr.');
b = V._belegCheck({ lieferantName: 'X', lieferantSteuerId: 'DE123456789' }, 1000);
check('Beleg: ueber 250 € mit Name + Steuer-ID vollstaendig', b.complete === true);
b = V._belegCheck({ haendler: 'Flohmarkt Meier' }, 20);
check('Beleg: Lager-Feld haendler zaehlt als Aussteller', b.complete === true);
b = V._belegCheck({ lieferant: '   ', lieferantSteuerId: '  ' }, 300);
check('Beleg: nur Leerzeichen = beide Angaben fehlen', b.complete === false && b.missing.length === 2);

// ── 3) _belegSummary: nur Eintraege mit Satz > 0 ───────────────────────────────
daten.purchases = [
    { datum: '2026-04-01', einkaufspreis: 100, anzahl: 3, ustSatz: 19, lieferant: 'A' },   // 300 € ohne ID -> unvollst.
    { datum: '2026-04-02', einkaufspreis: 100, anzahl: 1, ustSatz: 19, lieferant: 'A' },   // 100 € -> vollst.
    { datum: '2026-04-03', einkaufspreis: 100, anzahl: 1, ustSatz: 0 },                    // 0 % -> zaehlt nicht
    { datum: '2026-04-04', einkaufspreis: 100, anzahl: 1, ustSatz: 19, storniert: true }   // storniert
];
daten.ausgaben = [
    { datum: '2026-04-05', betrag: 50, ustSatz: 7, lieferant: 'B' },     // vollst.
    { datum: '2026-04-06', betrag: 50, ustSatz: 19 },                    // ohne Name
    { datum: '2026-04-07', betrag: 50 },                                 // unklar -> zaehlt nicht
    { datum: '2026-04-08', betrag: 50, ustSatz: 'rc', lieferant: 'C' },  // rc -> zaehlt nicht
    { datum: '2026-04-09', betrag: 50, ustSatz: 0, lieferant: 'D' }      // 0 % -> zaehlt nicht
];
const s = V._belegSummary(...JAHR);
check('Belegsumme: total = 4 (2 Einkaeufe + 2 Ausgaben mit Satz > 0)', s.total === 4);
check('Belegsumme: complete = 2 (Menge 3 hebt den Einkauf ueber 250 €)', s.complete === 2);

// ── 4) _calcManualEntries ──────────────────────────────────────────────────────
daten.vorsteuer_entries = [
    { datum: '2026-05-01', typ: 'reverse_charge', vorsteuerBetrag: '19' },
    { datum: '2026-05-02', typ: 'reverse_charge', vorsteuerBetrag: 38 },
    { datum: '2026-05-03', typ: 'ig_erwerb', vorsteuerBetrag: 9.5 },
    { datum: '2026-05-04', typ: 'sonstiges', vorsteuerBetrag: 4 },
    { datum: '2026-05-05', vorsteuerBetrag: 'kaputt' },                  // ohne Typ, NaN -> 0
    { datum: '2027-01-01', typ: 'reverse_charge', vorsteuerBetrag: 100 } // ausserhalb
];
let m = V._calcManualEntries(...JAHR);
check('Manuell: reverseCharge = 57, rcCount = 2', m.reverseCharge === 57 && m.rcCount === 2);
check('Manuell: igErwerb = 9,5, igCount = 1', m.igErwerb === 9.5 && m.igCount === 1);
check('Manuell: sonstige = 4 (kaputter Betrag = 0)', m.sonstige === 4);
check('Manuell: entries = 5 im Zeitraum', m.entries.length === 5);
// Kleinunternehmer: Eintrag zaehlt mit, aber ohne Vorsteuerabzug (§19 Abs. 1 UStG)
ctx.SteuerStatus = { istRegel: () => false };
m = V._calcManualEntries(...JAHR);
check('Manuell: KU -> Betraege 0, Zaehler bleiben', m.reverseCharge === 0 && m.igErwerb === 0 && m.sonstige === 0 && m.rcCount === 2);
delete ctx.SteuerStatus;

// ── 5) _calcTotal: Summe aller Quellen, 0 %/unklar/rc-Ausgaben ohne VSt ────────
daten.purchases = [
    { datum: '2026-06-01', einkaufspreis: 119, anzahl: 1, ustSatz: 19 },  // 19
    { datum: '2026-06-02', einkaufspreis: 107, anzahl: 1, ustSatz: 7 }    // 7
];
daten.ausgaben = [
    { datum: '2026-06-03', betrag: 238, ustSatz: 19 },   // 38
    { datum: '2026-06-04', betrag: 107, ustSatz: 7 },    // 7
    { datum: '2026-06-05', betrag: 500 },                // unklar -> 0
    { datum: '2026-06-06', betrag: 80, ustSatz: 0 },     // 0
    { datum: '2026-06-07', betrag: 100, ustSatz: 'rc' }  // §13b: 19 Steuer, 19 VSt
];
daten.vorsteuer_entries = [{ datum: '2026-06-08', typ: 'ig_erwerb', vorsteuerBetrag: 10 }];
const t = V._calcTotal(...JAHR);
check('Gesamt: 19 + 7 + 38 + 7 + 10 + 19 = 100', t.totalVorsteuer === 100);
check('Gesamt: §13b-Ausgabe einmal als Vorsteuer (rcAus.vorsteuer = 19)', t.rcAus.vorsteuer === 19);
check('Gesamt: unklare Ausgabe ausgewiesen, nicht abgezogen', t.exp.unklarCount === 1 && t.exp.unklarBetrag === 500);

// ── 6) _periodStart / _periodEnd ───────────────────────────────────────────────
check('Zeitraum: Jahr 2026 -> 2026-01-01', V._periodStart(2026, null) === '2026-01-01');
check('Zeitraum: Jahr 2026 -> 2026-12-31', V._periodEnd(2026, undefined) === '2026-12-31');
check('Zeitraum: Januar (Monat 0) beginnt 2026-01-01', V._periodStart(2026, 0) === '2026-01-01');
check('Zeitraum: Dezember (Monat 11) beginnt 2026-12-01', V._periodStart(2026, 11) === '2026-12-01');
check('Zeitraum: Februar 2026 endet am 28.', V._periodEnd(2026, 1) === '2026-02-28');
check('Zeitraum: Februar 2028 (Schaltjahr) endet am 29.', V._periodEnd(2028, 1) === '2028-02-29');
check('Zeitraum: April endet am 30.', V._periodEnd(2026, 3) === '2026-04-30');
check('Zeitraum: Dezember endet am 31.', V._periodEnd(2026, 11) === '2026-12-31');
check('Zeitraum: Monat 0 ist nicht "kein Monat" (endet 2026-01-31)', V._periodEnd(2026, 0) === '2026-01-31');

// ── 7) Altdaten-Hinweis: Einkaeufe ohne Satz (Entscheidung User 2026-11-28: Hinweis + Liste) ──
daten.settings = {};
daten.gesperrtBis = '2025-12-31';
daten.purchases = [
    { id: 'a', datum: '2026-04-02', einkaufspreis: 20, anzahl: 3, marke: 'Nike', beschreibung: 'Jacke', artikelNr: '2026-001' }, // 60 €
    { id: 'b', datum: '2025-11-10', einkaufspreis: 119, beschreibung: 'Altbestand' },     // festgeschrieben
    { id: 'c', datum: '2026-04-03', einkaufspreis: 50, ustSatz: 19 },                    // hat Satz
    { id: 'd', datum: '2026-04-04', einkaufspreis: 50, ustSatz: 0 },                     // 0 % ist ein Satz
    { id: 'e', datum: '2026-04-05', einkaufspreis: 70, storniert: true },                // storniert
    { id: 'f', datum: '2026-04-06', einkaufspreis: 30, ku: true },                       // KU-Zeitraum
    { id: 'g', datum: '2026-04-07', einkaufspreis: 40, mwst_satz: 7 },                   // alter Bulk, 7 % -> pruefen
    { id: 'h', datum: '2026-04-08', einkaufspreis: 40, mwst_satz: 19 },                  // alter Bulk 19 %: keine Aenderung
    { id: 'i', datum: '2026-04-09', einkaufspreis: 40, mwst_satz: 0, ustSatz: 0 },       // neuer Bulk (ustSatz mitgeschrieben)
    { id: 'j', datum: '2026-04-10', einkaufspreis: 40, mwst_satz: 16, ustSatz: null }    // neuer Bulk, eigener Satz
];
ctx.SteuerStatus = { istRegel: r => !r.ku };
let liste = V._ohneSatzListe();
check('Altdaten: 3 Eintraege (2 ohne Satz + 1 alter Sammel-Einkauf unter 19 %)', liste.length === 3);
check('Altdaten: nach Datum sortiert, aeltester zuerst', liste[0].id === 'b' && liste[1].id === 'a' && liste[2].id === 'g');
check('Altdaten: Kennzeichnung unklar / sammel mit Satz 7', liste[0].art === 'unklar' && liste[1].art === 'unklar' && liste[2].art === 'sammel' && liste[2].satz === 7);
check('Altdaten: Betrag mit Menge (20 x 3 = 60)', liste[1].betrag === 60);
check('Altdaten: Artikeltext aus Nr, Marke, Beschreibung', liste[1].artikel === '2026-001 · Nike · Jacke');
check('Altdaten: festgeschrieben markiert, offener nicht', liste[0].gesperrt === true && liste[1].gesperrt === false);
delete ctx.SteuerStatus;
check('Altdaten: ohne SteuerStatus zaehlt auch der KU-Einkauf (4)', V._ohneSatzListe().length === 4);
ctx.SteuerStatus = { istRegel: r => !r.ku };
// Hinweis-HTML: Anzahl, Hinweis auf berichtigte UVA, Knopf nur fuer offene Zeitraeume
ctx.Buchungen = { _showEditModal() {} };
const html = V._renderOhneSatzHinweis();
check('Hinweis: Ueberschrift nennt 2 Einkaeufe ohne USt-Satz', html.includes('2 Einkäufe ohne USt-Satz, dadurch keine Vorsteuer'));
check('Hinweis: festgeschriebener Zeitraum -> berichtigte UVA', html.includes('1 davon in festgeschriebenen Zeiträumen') && html.includes('berichtigter UVA'));
check('Hinweis: 2 Bearbeiten-Knoepfe (a, g), keiner fuer den festgeschriebenen b',
    (html.match(/vst-ohnesatz-edit/g) || []).length === 2 && html.includes('data-purchase-id="a"') && html.includes('data-purchase-id="g"') && !html.includes('data-purchase-id="b"'));
check('Hinweis: Sammel-Ueberschrift und Kennzeichnung', html.includes('1 Sammel-Einkauf mit Satz aus der Sammelerfassung, bitte prüfen') && html.includes('Satz aus Sammelerfassung (7 %), bitte prüfen'));
// Festgeschriebener alter Sammel-Einkauf: gleiche Warnung, kein Knopf
daten.purchases = [{ id: 's', datum: '2025-06-01', einkaufspreis: 40, mwst_satz: 0 }];
const htmlS = V._renderOhneSatzHinweis();
check('Hinweis: festgeschriebener Sammel-Einkauf -> berichtigte UVA, kein Knopf',
    htmlS.includes('1 davon in festgeschriebenen Zeiträumen') && htmlS.includes('berichtigter UVA') && !htmlS.includes('vst-ohnesatz-edit') && !htmlS.includes('ohne USt-Satz, dadurch'));
// Vorsteuer des alten Sammel-Einkaufs: gespeicherter Satz gilt (0 % -> keine), nicht unklar
p = V._calcFromPurchases('2025-01-01', '2025-12-31');
check('Sammel alt 0 %: keine Vorsteuer, nicht unklar', p.vst19 === 0 && p.unklarCount === 0);
daten.purchases = [{ id: 'c', datum: '2026-04-03', einkaufspreis: 50, ustSatz: 19 }];
check('Hinweis: ohne betroffene Einkaeufe leer', V._renderOhneSatzHinweis() === '');
delete ctx.SteuerStatus; delete ctx.Buchungen; daten.gesperrtBis = null;

console.log('\n' + pass + '/' + total + ' Tests bestanden ' + (pass === total ? '✅' : '❌'));
