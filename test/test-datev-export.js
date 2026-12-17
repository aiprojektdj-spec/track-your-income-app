// Was im DATEV-Buchungsstapel ankommt — dem einzigen Export, den ein Dritter weiterverarbeitet.
//
// js/datev.js hatte bis zum 2026-09-13 keinen Test (Kategorie C in
// plan/funde-vollaudit-2026-09-09.md: 20 von 48 Modulen ohne Abdeckung). Das Audit vom
// 2026-08-10 hat das Modul mit 8/10 bewertet — allerdings anhand der Feldliste im Quelltext,
// nicht anhand einer gebauten Datei. Beim ersten echten Bauen fielen drei Fehler heraus, die
// in plan/funde-datev-2026-09-13.md stehen; dieser Harness haelt sie fest.
//
// Ein Fehler hier faellt nicht in der App auf, sondern beim Steuerberater — und dort erst,
// wenn die Zahlen schon gebucht sind.
'use strict';
const assert = require('assert');
const fs = require('fs');

let pass = 0, total = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { console.error('✗ FAIL ' + name); process.exitCode = 1; }
}
// Ein Harness ruft echten Modulcode auf — genau das macht ihn wertvoll, und genau deshalb
// kann der Aufruf selbst werfen. Ohne diese Klammer stirbt der Lauf an der ersten Ausnahme,
// und man erfaehrt nicht, was sonst noch kaputt ist: ein Stacktrace statt einer Fundliste.
// Nachgemessen am 2026-09-15 in einer Spiegelkopie: bei einer gebrochenen Modul-API starben
// alle vier Harnesse dieser Session, statt zu melden.
let blockNr = 0;
function block(fn) {
    blockNr++;
    const nr = blockNr;
    try { fn(); }
    catch (e) {
        total++;
        console.error('✗ FAIL Block ' + nr + ' bricht mit einer Ausnahme ab: ' + e.message);
        process.exitCode = 1;
    }
}

// js/euer.js / js/datev.js filtern Eigenbelege ueber EigenbelegStatus (unbestaetigte zaehlen nicht); echtes Modul als Global
global.EigenbelegStatus = require('./_lade-module').ladeModule(['js/eigenbeleg-status.js']).EigenbelegStatus;
// Satz je Einkauf (ohne Satz = unklar, Wareneingang ohne Vorsteuer) — echtes Modul als Global
global.EinkaufUst = require('./_lade-module').ladeModule(['js/einkauf-ust.js']).EinkaufUst;
const datevSrc = fs.readFileSync(__dirname + '/../js/datev.js', 'utf8');

// ── Modul laden ────────────────────────────────────────────────────────────
// js/datev.js ist ein IIFE ohne Modulsystem: Store und Utils kommen als Parameter herein,
// damit jeder Testfall seinen eigenen Datenbestand stellen kann.
function ladeMitDaten(o) {
    const d = Object.assign({
        settings: { ustMode: 'regel', ustVersteuerungsart: 'soll' },
        purchases: [], sales: [], expenses: [], invoices: [], customers: [],
        // Seit 2026-09-17 im Stapel. `fahrten` kommt absichtlich UNGEFILTERT herein — der
        // echte Store.getFahrten() filtert Stornos ebenfalls nicht, und genau darin lag der
        // Fehler, den 19b5606 in der EUER geschlossen hat. Ein vorfilternder Shim haette ihn
        // im Export nie zeigen koennen.
        fahrten: [], materialEinkaeufe: [], eigenbelege: [], retouren: [], afaAnlagen: [],
    }, o || {});
    const Store = {
        getSettings:        () => d.settings,
        getAllPurchasesRaw: () => d.purchases,
        getAllSalesRaw:     () => d.sales,
        getAllExpensesRaw:  () => d.expenses,
        getRechInvoices:    () => d.invoices,
        getRechCustomers:   () => d.customers,
        getFahrten:            () => d.fahrten,
        getMaterialEinkauefe:  () => d.materialEinkaeufe,
        getRetouren:           () => d.retouren,
        getAfaAnlagen:         () => d.afaAnlagen,
        getSales:              () => d.sales.filter(s => !s.storniert),
        // Eigenbelege gehen nicht ueber einen Getter, sondern ueber den company-praefixierten
        // Schluessel. Der Shim beantwortet genau den Schluessel, den das Modul bildet.
        _syncReadRaw:       (k) => (k === 'co_test__eigenbelege_belege' ? d.eigenbelege : []),
    };
    global.localStorage = {
        getItem: (k) => (k === 'oyi_active_company' ? 'co_test' : null),
        setItem: () => {}, removeItem: () => {},
    };
    // Wird absichtlich mitgegeben, obwohl der Buchungstext es nicht mehr benutzt: faellt
    // jemand zurueck auf escapeHtml, schlaegt Pruefung E1 an statt an einem ReferenceError.
    const Utils = {
        escapeHtml: (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
                                          .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
                                          .replace(/'/g, '&#39;'),
        // wie js/utils.js: Index >= 27 der Verkaufslaenderliste = Drittland
        istDrittland: (c) => ['CH', 'GB', 'NO', 'US'].indexOf(c) !== -1,
    };
    return new Function('Store', 'Utils', datevSrc + '\n; return DatevExport;')(Store, Utils);
}

// Quote-sicherer Feldzaehler (RFC-4180-artig, Trenner ';'). Ein naives split(';') zaehlt
// innerhalb gequoteter Felder mit und haette den eigentlichen Befund verdeckt.
function felder(line) {
    let n = 1, q = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') { if (q && line[i + 1] === '"') i++; else q = !q; }
        else if (c === ';' && !q) n++;
    }
    return n;
}
function spalten(line) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
        else if (c === ';' && !q) { out.push(cur); cur = ''; }
        else cur += c;
    }
    out.push(cur);
    return out;
}
function baue(o, jahr, skr) {
    return ladeMitDaten(o).buildCSV(jahr || '2026', skr || 'SKR03').split('\r\n');
}
// Datenzeilen ohne die beiden Kopfzeilen
function buchungen(o, jahr, skr) {
    return baue(o, jahr, skr).slice(2).map(spalten);
}

const EINKAUF   = { id: 'p1', datum: '2026-02-01', einkaufspreis: 20, ustSatz: 19, marke: 'Acme', artikeltyp: 'Regal' };
const VERKAUF   = { id: 's1', datum: '2026-03-01', verkaufspreis: 100, versandkostenKaeufer: 5, plattform: 'Vinted' };
const AUSGABE   = { id: 'e1', datum: '2026-04-01', betrag: 50, kategorie: 'Porto', beschreibung: 'Briefmarken' };
const RECHNUNG  = { id: 'i1', typ: 'rechnung', status: 'versendet', datum: '2026-05-01', nummer: 'RE-1',
                    positionen: [{ menge: 2, einzelpreis: 100, mwstSatz: 19 }] };

console.log('\n── A. Dateigeruest ───────────────────────────────────────────');

block(() => {
    const z = baue({ purchases: [EINKAUF] });
    // Formatversion 13 und Datum als YYYYMMDD ohne Anfuehrungszeichen: so verlangt es die
    // offizielle Beschreibung (developer.datev.de, Header, abgerufen 2026-09-18). Bis dahin
    // hielten A1/A2 das alte, falsche Format fest — Version 12 und "01.01.2026" in Quotes.
    check('A1 Kopfzeile nennt EXTF-Format, Buchungsstapel und Formatversion 13',
        z[0].startsWith('"EXTF";700;21;"Buchungsstapel";13;'));
    check('A2 Wirtschaftsjahr und Zeitraum stammen aus dem Exportjahr',
        z[0].includes(';20260101;4;20260101;20261231;'));

    // Der eigentliche Regressionsschutz: vor dem 2026-09-13 war die Kopfzeile 96 Felder
    // breit und jede Datenzeile 116 — eine CSV, die so nicht importierbar ist. Die Breite
    // wird jetzt aus der Spaltenliste abgeleitet; diese Pruefung haelt das fest.
    const breiten = z.slice(1).map(felder);
    check('A3 Kopfzeile 2 und alle Datenzeilen sind gleich breit',
        breiten.length > 1 && breiten.every(b => b === breiten[0]));
    check('A4 Zeilen sind mit CRLF getrennt (DATEV-Vorgabe)',
        datevSrc.includes("join('\\r\\n')") && !z[0].includes('\n'));
    check('A5 Spaltenbreite steht nirgends mehr als feste Zahl im Code',
        !/new Array\(\s*\d+\s*\)/.test(datevSrc));
});

console.log('\n── B. Betraege, Datum, Waehrung ──────────────────────────────');

block(() => {
    const r = buchungen({ purchases: [EINKAUF] })[0];
    check('B1 Betrag mit Dezimalkomma und zwei Stellen', r[0] === '20,00');
    check('B2 Soll/Haben-Kennzeichen gesetzt', r[1] === 'S');
    check('B3 Waehrungskennzeichen EUR', r[2] === 'EUR');
    check('B4 Belegdatum im Format TTMM (Jahr steht im Kopf)', r[9] === '0102');
    const krumm = buchungen({ expenses: [Object.assign({}, AUSGABE, { betrag: 12.345 })] })[0];
    check('B5 Betrag wird kaufmaennisch auf zwei Stellen gerundet', krumm[0] === '12,35');
});

console.log('\n── C. Einnahmen ──────────────────────────────────────────────');

block(() => {
    const r = buchungen({ invoices: [RECHNUNG], customers: [] })[0];
    // Gegenkonto 1200: in SKR03 ist 1800 "Privatentnahmen allgemein", nicht die Bank. Bis
    // 2026-10-08 hielt C1 genau diesen Fehler fest — der Test war gegen den Quelltext
    // geschrieben, nicht gegen den Kontenrahmen.
    check('C1 Rechnung 19 % bucht brutto im Haben auf 8400 gegen Bank 1200 (SKR03)',
        r[0] === '238,00' && r[1] === 'H' && r[6] === '8400' && r[7] === '1200');

    const r04 = buchungen({ invoices: [RECHNUNG] }, '2026', 'SKR04')[0];
    check('C2 SKR04 nimmt 4400 statt 8400', r04[6] === '4400');

    const gut = buchungen({ invoices: [Object.assign({}, RECHNUNG, { typ: 'gutschrift', nummer: 'GS-1' })] })[0];
    check('C3 Gutschrift dreht auf Soll, Betrag bleibt positiv (§17 UStG)',
        gut[1] === 'S' && gut[0] === '238,00' && gut[13].startsWith('Gutschrift'));

    const klein = buchungen({
        settings: { ustMode: 'klein', ustVersteuerungsart: 'soll' },
        invoices: [Object.assign({}, RECHNUNG, { isKlein: true })],
    })[0];
    check('C4 Kleinunternehmer bucht auf 8192 ohne Umsatzsteuer',
        klein[6] === '8192' && klein[0] === '200,00' && klein[8] === '');

    const direkt = buchungen({ sales: [VERKAUF] })[0];
    check('C5 Direktverkauf zaehlt den Kaeufer-Versand zur Einnahme (wie UVA und EUER)',
        direkt[0] === '105,00' && direkt[1] === 'H');

    const doppelt = buchungen({
        invoices: [RECHNUNG],
        sales: [Object.assign({}, VERKAUF, { _invoiceId: 'i1' })],
    });
    check('C6 Verkauf zu einer Rechnung wird nicht zweimal gebucht', doppelt.length === 1);

    const beides = buchungen({ invoices: [RECHNUNG], sales: [VERKAUF] });
    check('C7 Direktverkauf faellt nicht weg, nur weil eine Rechnung existiert', beides.length === 2);
});

console.log('\n── D. Soll- und Ist-Versteuerung ─────────────────────────────');

block(() => {
    const offen = Object.assign({}, RECHNUNG, { status: 'versendet' });
    const soll = buchungen({ invoices: [offen] });
    check('D1 Soll-Versteuerung bucht die versendete Rechnung zum Rechnungsdatum',
        soll.length === 1 && soll[0][9] === '0105');

    const ist = buchungen({
        settings: { ustMode: 'regel', ustVersteuerungsart: 'ist' },
        invoices: [offen],
    });
    check('D2 Ist-Versteuerung laesst die unbezahlte Rechnung aussen vor', ist.length === 0);

    const bezahlt = buchungen({
        settings: { ustMode: 'regel', ustVersteuerungsart: 'ist' },
        invoices: [Object.assign({}, RECHNUNG, { status: 'bezahlt', bezahltAm: '2026-07-20' })],
        // Seit dem Steuer-Audit 2026-10-18 (F4) bucht Ist aus dem Zahlungseingang (Verkauf mit
        // _invoiceId), den die App beim Bezahlen anlegt — wie die EÜR
        sales: [{ id: 'z1', datum: '2026-07-20', verkaufspreis: 238, steuersatz: 19, _invoiceId: 'i1' }],
    });
    check('D3 Ist-Versteuerung bucht zum Zahlungsdatum, nicht zum Rechnungsdatum',
        bezahlt.length === 1 && bezahlt[0][9] === '2007');
    const teil = buchungen({
        settings: { ustMode: 'regel', ustVersteuerungsart: 'ist' },
        invoices: [Object.assign({}, RECHNUNG, { status: 'teilbezahlt' })],
        sales: [{ id: 'z1', datum: '2026-07-20', verkaufspreis: 119, steuersatz: 19, _invoiceId: 'i1', _teilzahlung: true }],
    });
    check('D3b Ist-Versteuerung bucht eine Teilzahlung anteilig (119,00 von 238,00)',
        teil.length === 1 && teil[0][0] === '119,00' && teil[0][9] === '2007');

    const entwurf = buchungen({ invoices: [Object.assign({}, RECHNUNG, { status: 'entwurf' })] });
    check('D4 Entwuerfe und Angebote werden nie gebucht',
        entwurf.length === 0 &&
        buchungen({ invoices: [Object.assign({}, RECHNUNG, { typ: 'angebot' })] }).length === 0);
});

console.log('\n── E. Ausgaben ───────────────────────────────────────────────');

block(() => {
    const r = buchungen({ purchases: [EINKAUF] })[0];
    check('E1 Wareneinkauf 19 % bucht im Soll auf 3400', r[1] === 'S' && r[6] === '3400');

    // Der Fund vom 2026-09-13: die Menge fehlte. js/euer.js:104, js/statistiken.js und
    // js/lager.js bilden durchgehend einkaufspreis * (anzahl || 1) — der Stapel meldete
    // bei zehn Stueck ein Zehntel der Betriebsausgabe.
    const zehn = buchungen({ purchases: [Object.assign({}, EINKAUF, { anzahl: 10 })] })[0];
    check('E2 Sammel-Einkauf rechnet die Menge mit (anzahl × Einkaufspreis)', zehn[0] === '200,00');
    const ohne = buchungen({ purchases: [Object.assign({}, EINKAUF, { anzahl: undefined })] })[0];
    check('E3 Fehlende Menge zaehlt als 1, nicht als 0', ohne[0] === '20,00');

    const sieben = buchungen({ purchases: [Object.assign({}, EINKAUF, { ustSatz: 7 })] })[0];
    const null_ = buchungen({ purchases: [Object.assign({}, EINKAUF, { ustSatz: 0 })] })[0];
    // Kein BU 40 mehr: er hebt eine Steuerautomatik auf, und 3200 hat keine.
    check('E4 7 % bucht auf 3300, steuerfrei auf 3200 ohne BU-Schluessel',
        sieben[6] === '3300' && null_[6] === '3200' && null_[8] === '');
    const sk04 = buchungen({ purchases: [EINKAUF, Object.assign({}, EINKAUF, { id: 'p0', ustSatz: 0 })] }, '2026', 'SKR04');
    check('E4b SKR04: 19 % auf 5400, steuerfrei auf 5200 (bis 2026-10-08 vertauscht)',
        sk04[0][6] === '5400' && sk04[1][6] === '5200');

    const konten = ladeMitDaten({});
    // Sollwerte am 2026-10-08 aus dem DATEV-Kontenrahmen genommen, nicht aus js/datev.js.
    // Vorher standen hier 4230 (Heizung), 4970 (Geldverkehr), 4660 (Reisekosten Arbeitnehmer)
    // und 4840 (ausserplanmaessige AfA) — der Test bestaetigte die Fehler, statt sie zu finden.
    check('E5 Kategorien treffen ihr SKR03-Konto',
        konten.kontoForKategorie('Porto', 'SKR03') === '4910' &&
        konten.kontoForKategorie('Plattformgebuehr', 'SKR03') === '4760' &&
        konten.kontoForKategorie('Fahrtkosten', 'SKR03') === '4673' &&
        konten.kontoForKategorie('Verpackung', 'SKR03') === '4710' &&
        konten.kontoForKategorie('Büro', 'SKR03') === '4930' &&
        konten.kontoForKategorie('AfA', 'SKR03') === '4830' &&
        konten.kontoForKategorie('Irgendwas', 'SKR03') === '4900');
    check('E6 Dieselben Kategorien treffen in SKR04 andere Konten',
        konten.kontoForKategorie('Porto', 'SKR04') === '6800' &&
        konten.kontoForKategorie('Plattformgebuehr', 'SKR04') === '6770' &&
        konten.kontoForKategorie('Fahrtkosten', 'SKR04') === '6673' &&
        konten.kontoForKategorie('Verpackung', 'SKR04') === '6710' &&
        konten.kontoForKategorie('Büro', 'SKR04') === '6815' &&
        konten.kontoForKategorie('AfA', 'SKR04') === '6220' &&
        konten.kontoForKategorie('Irgendwas', 'SKR04') === '6300');

    check('E7 Stornierte Belege werden nicht exportiert',
        buchungen({
            purchases: [Object.assign({}, EINKAUF, { storniert: true })],
            sales:     [Object.assign({}, VERKAUF, { storniert: true })],
            expenses:  [Object.assign({}, AUSGABE, { storniert: true })],
        }).length === 0);

    check('E8 Belege ausserhalb des Exportjahres bleiben draussen',
        buchungen({ purchases: [Object.assign({}, EINKAUF, { datum: '2025-12-31' })] }).length === 0 &&
        buchungen({ purchases: [Object.assign({}, EINKAUF, { datum: '2027-01-01' })] }).length === 0);

    check('E9 Betrag 0 erzeugt keine Leerbuchung',
        buchungen({ purchases: [Object.assign({}, EINKAUF, { einkaufspreis: 0 })] }).length === 0 &&
        buchungen({ expenses:  [Object.assign({}, AUSGABE, { betrag: 0 })] }).length === 0);

    const sortiert = buchungen({
        expenses: [Object.assign({}, AUSGABE, { id: 'e2', datum: '2026-11-01' }),
                   Object.assign({}, AUSGABE, { id: 'e3', datum: '2026-01-05' })],
    });
    check('E10 Buchungen stehen nach Belegdatum sortiert',
        sortiert[0][9] === '0501' && sortiert[1][9] === '0111');
});

console.log('\n── F. Buchungstext und CSV-Entschaerfung ─────────────────────');

block(() => {
    // Der zweite Fund vom 2026-09-13: Utils.escapeHtml lief ueber die Buchungstexte. Aus
    // "Reck & Schwarz" wurde "Reck &amp; Schwarz" — im Stapel des Steuerberaters. Die
    // Rechnungszeile hat den Kundennamen immer schon roh durchgereicht, dieselbe Datei war
    // also in sich widerspruechlich.
    const amp = buchungen({ purchases: [Object.assign({}, EINKAUF, { marke: 'Reck & Schwarz' })] })[0];
    check('F1 Kaufmaennisches Und bleibt stehen, keine HTML-Entitaet',
        amp[13].includes('Reck & Schwarz') && !amp[13].includes('&amp;'));

    const apo = buchungen({ sales: [Object.assign({}, VERKAUF, { plattform: "L'Atelier" })] })[0];
    check('F2 Apostroph bleibt ein Apostroph', apo[13].includes("L'Atelier") && !apo[13].includes('&#39;'));

    const semi = baue({ expenses: [Object.assign({}, AUSGABE, { beschreibung: 'Porto; Nachnahme' })] });
    check('F3 Semikolon im Text sprengt die Spaltenzahl nicht',
        felder(semi[2]) === felder(semi[1]) && spalten(semi[2])[13] === 'Porto; Nachnahme');

    const quot = baue({ expenses: [Object.assign({}, AUSGABE, { beschreibung: 'Ware "B" geliefert' })] });
    check('F4 Anfuehrungszeichen werden verdoppelt statt escaped',
        felder(quot[2]) === felder(quot[1]) && spalten(quot[2])[13] === 'Ware "B" geliefert');

    const lang = buchungen({ expenses: [Object.assign({}, AUSGABE, { beschreibung: 'x'.repeat(200) })] })[0];
    check('F5 Buchungstext ist auf 60 Zeichen gedeckelt', lang[13].length === 60);

    const kunde = buchungen({ invoices: [Object.assign({}, RECHNUNG, { kundeId: 'k1' })],
                              customers: [{ id: 'k1', firma: 'Müller & Co' }] })[0];
    check('F6 Rechnungstext nennt Nummer und Kunden', kunde[13] === 'Rechnung RE-1 Müller & Co');

    check('F7 Belegfeld 1 traegt Rechnungsnummer bzw. Artikelnummer',
        buchungen({ invoices: [RECHNUNG] })[0][10] === 'RE-1' &&
        buchungen({ purchases: [Object.assign({}, EINKAUF, { artikelNr: 'SV-1042' })] })[0][10] === 'SV-1042');
});

console.log('\n── G. Welche Quellen der Stapel ueberhaupt liest ─────────────');

block(() => {
    // Waechter ueber die Quellenliste des Stapels. Angelegt am 2026-09-13, als der Stapel vier
    // Quellen las und die EUER acht; **fortgeschrieben am 2026-09-17**, als drei davon
    // dazugekommen sind (Betreiberentscheidung, plan/01-AUFGABEN.md 1.9 b): Fahrtkosten,
    // Material-EINKAUF und Eigenbelege.
    //
    // Der Waechter heilt nichts, er haelt den Stand fest: kommt eine Quelle dazu oder faellt
    // eine weg, schlaegt die Pruefung an und zwingt zum Nachziehen. Genau so ist sie beim
    // Erweitern auch angeschlagen.
    const gelesen = (datevSrc.match(/Store\.get[A-Za-z]+/g) || [])
        .map(s => s.replace('Store.', ''))
        .filter((v, i, a) => a.indexOf(v) === i).sort();
    const erwartet = ['getAllExpensesRaw', 'getAllPurchasesRaw', 'getAllSalesRaw',
                      'getExpenses', 'getPurchases', 'getRechCustomers',
                      'getRechInvoices', 'getSales', 'getSettings',
                      'getFahrten', 'getMaterialEinkauefe', 'getRetouren', 'getAfaAnlagen'].sort();
    check('G1 Der Stapel liest genau die bekannten Quellen — keine neue, keine verlorene',
        JSON.stringify(gelesen) === JSON.stringify(erwartet),
        'gelesen: ' + gelesen.join(', '));

    // Bewusst NICHT gegen js/euer.js gemessen: an dieser Datei arbeiten regelmaessig
    // parallele Sessions, und ihre Quellenliste aendert sich (am 2026-09-13 ist der
    // Materialverbrauch dort gerade durch den Materialeinkauf ersetzt worden). Ein Harness,
    // der an einer fremden Baustelle haengt, schlaegt aus fremden Gruenden fehl. Die Liste
    // steht deshalb hier, mit Datum.
    //
    // Seit 2026-10-08 liest der Stapel alle Quellen der EUeR: Retouren (Block K) und das
    // Anlagenverzeichnis (Block M) sind dazugekommen. G2 haelt fest, dass beide auch drin bleiben.
    check('G2 Retouren und Anlagen sind Quellen des Stapels',
        ['getRetouren', 'getAfaAnlagen'].every(q => datevSrc.includes('Store.' + q)));

    // Eigenbelege haben keinen Store-Getter — sie liegen company-praefixiert in localStorage.
    // Ohne diesen Check faellt niemandem auf, wenn der Zugriff verschwindet, denn G1 sieht ihn
    // nicht. Die Praefix-Pflicht selbst ist eine harte Projektregel.
    check('G3 Eigenbelege werden company-praefixiert gelesen',
        /oyi_active_company/.test(datevSrc) && /eigenbelege_belege/.test(datevSrc));
});

// ── H) Die drei am 2026-09-17 ergaenzten Quellen ────────────────────────────
// Spaltenindizes im Buchungsstapel: 0 Umsatz, 1 Soll/Haben, 6 Konto, 7 Gegenkonto,
// 9 Datum, 10 Belegfeld1, 13 Buchungstext.
block(() => {
    const FAHRT    = { id: 'f1', nummer: 'FB-1', datum: '2026-06-01', kosten: 30, von: 'Buero', nach: 'Kunde' };
    const MATERIAL = { id: 'm1', datum: '2026-06-02', gesamtkosten: 45, materialName: 'Kartons', lieferant: 'Grosshandel' };
    const EIGENBEL = { id: 'b1', belegNr: 'EB-1', belegDatum: '2026-06-03', betragNetto: 12.5,
                       kategorie: 'Porto', beschreibung: 'Parkschein' };

    let z = buchungen({ fahrten: [FAHRT] });
    check('H1 Fahrtkosten erzeugen eine Buchung', z.length === 1);
    check('H2 Fahrtkosten auf das Reisekostenkonto (SKR03 4673)', z[0] && z[0][6] === '4673');
    check('H3 Fahrtkosten gegen Privateinlage, nicht gegen Bank', z[0] && z[0][7] === '1890');
    check('H4 Fahrtkosten als Soll (Ausgabe)', z[0] && z[0][1] === 'S');
    check('H5 Belegfeld traegt die Fahrtnummer', z[0] && z[0][10] === 'FB-1');

    // Der eigentliche Grund fuer H6: Stornos kommen ungefiltert aus dem Store.
    z = buchungen({ fahrten: [FAHRT, { id: 'f2', datum: '2026-06-05', kosten: 400, storniert: true }] });
    check('H6 stornierte Fahrt erzeugt KEINE Buchung', z.length === 1);

    // Fahrrad/zu Fuss ergibt 0 EUR — eine Nullbuchung waere Muell im Stapel.
    z = buchungen({ fahrten: [{ id: 'f3', datum: '2026-06-01', kosten: 0 }] });
    check('H7 Fahrt mit 0 EUR erzeugt keine Buchung', z.length === 0);

    z = buchungen({ materialEinkaeufe: [MATERIAL] });
    check('H8 Material-Einkauf erzeugt eine Buchung', z.length === 1);
    check('H9 Material auf Verpackungsmaterial (SKR03 4710)', z[0] && z[0][6] === '4710');
    check('H10 Material gegen BANK — hier ist echt Geld geflossen', z[0] && z[0][7] === '1200');

    // Der wichtigste Filter des ganzen Blocks: Material, das schon als Ausgabe erfasst wurde,
    // steckt bereits in expenses. Ohne ihn stuende derselbe Euro zweimal im Stapel.
    z = buchungen({ materialEinkaeufe: [MATERIAL, { id: 'm2', datum: '2026-06-04', gesamtkosten: 99, ausgabeId: 'e9' }] });
    check('H11 Material mit ausgabeId wird NICHT doppelt gebucht', z.length === 1);
    z = buchungen({ materialEinkaeufe: [MATERIAL, { id: 'm3', datum: '2026-06-04', gesamtkosten: 99, lieferant: 'Ausgabe' }] });
    check('H12 Material mit Lieferant "Ausgabe" wird NICHT doppelt gebucht', z.length === 1);

    z = buchungen({ eigenbelege: [EIGENBEL] });
    check('H13 Eigenbeleg erzeugt eine Buchung', z.length === 1);
    check('H14 Eigenbeleg nach Kategorie kontiert (Porto -> 4910)', z[0] && z[0][6] === '4910');
    check('H15 Eigenbeleg gegen Privateinlage', z[0] && z[0][7] === '1890');
    // DATEV-Belegdatum ist TTMM, das Jahr kommt aus dem Kopf — "0306" ist der 03.06.
    check('H16 Eigenbeleg nutzt belegDatum, nicht datum', z[0] && z[0][9] === '0306');
    check('H17 Eigenbeleg ohne Vorsteuer (kein BU-Schluessel)', z[0] && !z[0][11]);

    z = buchungen({ eigenbelege: [EIGENBEL, { id: 'b2', belegDatum: '2026-06-06', betragNetto: 80, storniert: true }] });
    check('H18 stornierter Eigenbeleg erzeugt keine Buchung', z.length === 1);

    // Zeitraum: alle drei Quellen muessen das Jahr respektieren.
    z = buchungen({ fahrten: [{ id: 'f4', datum: '2025-06-01', kosten: 30 }],
                    materialEinkaeufe: [{ id: 'm4', datum: '2025-06-01', gesamtkosten: 45 }],
                    eigenbelege: [{ id: 'b3', belegDatum: '2025-06-01', betragNetto: 12 }] }, '2026');
    check('H19 Vorjahresbelege bleiben aus dem Stapel', z.length === 0);

    // SKR04 muss auf die andere Kontenwelt umschalten, inklusive Privateinlage 2180.
    z = buchungen({ fahrten: [FAHRT] }, '2026', 'SKR04');
    check('H20 SKR04: Reisekosten 6673', z[0] && z[0][6] === '6673');
    check('H21 SKR04: Privateinlage 2180', z[0] && z[0][7] === '2180');

    // Das waehlbare Gegenkonto (Betreiberentscheidung 2026-09-17).
    const mod = ladeMitDaten({ fahrten: [FAHRT] });
    const mitBank = mod.buildCSV('2026', 'SKR03', 'bank').split('\r\n').slice(2).map(spalten);
    check('H22 Gegenkonto "bank" wird durchgereicht', mitBank[0] && mitBank[0][7] === '1200');
    const mitKasse04 = mod.buildCSV('2026', 'SKR04', 'kasse').split('\r\n').slice(2).map(spalten);
    check('H22b SKR04: Kasse ist 1600 (1000 ist dort Roh-, Hilfs- und Betriebsstoffe)',
        mitKasse04[0] && mitKasse04[0][7] === '1600');
    const mitUnsinn = mod.buildCSV('2026', 'SKR03', 'gibtsnicht').split('\r\n').slice(2).map(spalten);
    check('H23 unbekanntes Gegenkonto faellt auf Privateinlage, nicht auf Bank',
        mitUnsinn[0] && mitUnsinn[0][7] === '1890');
    const ohneArg = mod.buildCSV('2026', 'SKR03').split('\r\n').slice(2).map(spalten);
    check('H24 ohne Argument gilt Privateinlage', ohneArg[0] && ohneArg[0][7] === '1890');

    // Alle drei zusammen, mit Breitenpruefung: eine Zeile, die schmaler ist als der Kopf,
    // laesst sich nicht importieren — genau der Fund vom 2026-09-13.
    const alle = baue({ fahrten: [FAHRT], materialEinkaeufe: [MATERIAL], eigenbelege: [EIGENBEL] });
    const dz = alle.slice(2).filter(l => l.length);
    check('H25 alle drei Quellen zusammen ergeben drei Buchungen', dz.length === 3);
    check('H26 die neuen Zeilen sind so breit wie die Kopfzeile',
        dz.every(l => felder(l) === felder(alle[1])));
});

// ── I) Konformitaet mit der offiziellen Formatbeschreibung ──────────────────
// Quelle: developer.datev.de > DATEV-Format > Header / Buchungsstapel / Einstieg (Musterdatei),
// abgerufen 2026-09-18. Die Pruefungen lesen die ROHEN Felder (mit Anfuehrungszeichen), denn
// genau das Quoting war falsch — der Parser spalten() oben entfernt es und haette es verdeckt.
function roh(line) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') { cur += c; if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
        else if (c === ';' && !q) { out.push(cur); cur = ''; }
        else cur += c;
    }
    out.push(cur);
    return out;
}
block(() => {
    const z = baue({ purchases: [EINKAUF], invoices: [RECHNUNG] }, '2026', 'SKR03');
    const h = roh(z[0]);
    check('I1 Header hat genau 31 Felder', h.length === 31);
    check('I2 Header Feld 6 "Erzeugt am" ist YYYYMMDDHHMMSSFFF (17 Ziffern)', /^20\d{15}$/.test(h[5]));
    check('I3 Header Datum von/bis als YYYYMMDD ohne Anfuehrungszeichen',
        h[14] === '20260101' && h[15] === '20261231');
    check('I4 Header WKZ "EUR" und Sachkontenrahmen "03"', h[21] === '"EUR"' && h[26] === '"03"');
    check('I5 Header Festschreibung 0 (Stapel bleibt fuer die Kanzlei aenderbar)', h[20] === '0');
    const h04 = roh(baue({ purchases: [EINKAUF] }, '2026', 'SKR04')[0]);
    check('I6 SKR04 meldet Sachkontenrahmen "04"', h04[26] === '"04"');

    const kopf = z[1].split(';');
    check('I7 Zeile 2 hat die 125 Spalten der Beschreibung', kopf.length === 125);
    check('I8 Zeile 2 steht ohne Anfuehrungszeichen, wie in der Musterdatei', !z[1].includes('"'));
    check('I9 erste und letzte Spalte wortgleich mit der Musterdatei',
        kopf[0] === 'Umsatz (ohne Soll/Haben-Kz)' && kopf[124] === 'Abw. Skontokonto');
    check('I10 alle 20 Zusatzinformations-Paare vorhanden (vorher nur 10)',
        kopf.filter(k => /^Zusatzinformation/.test(k)).length === 40);

    const dz = z.slice(2).filter(Boolean).map(roh);
    check('I11 jede Datenzeile hat 125 Felder', dz.length === 2 && dz.every(r => r.length === 125));
    check('I12 Soll/Haben steht in Anfuehrungszeichen ("S"/"H")', dz.every(r => /^"[SH]"$/.test(r[1])));
    check('I13 BU-Schluessel ist ein Textfeld ("" oder "40")', dz.every(r => /^"\d{0,4}"$/.test(r[8])));
    check('I14 Buchungstext steht immer in Anfuehrungszeichen', dz.every(r => /^".*"$/.test(r[13])));
    check('I15 leere Textfelder sind "", leere Zahlfelder leer (Feld 16 vs. Feld 15)',
        dz.every(r => r[15] === '""' && r[14] === ''));

    // Belegfeld 1: nur A-Z a-z 0-9 _ $ & % * + - / — Leerzeichen, Punkt, Umlaut sind unzulaessig.
    const bf = roh(baue({ expenses: [Object.assign({}, AUSGABE, { belegNr: 'RE 12.3/Ä-x' })] })[2]);
    check('I16 Belegfeld 1 wird auf den erlaubten Zeichensatz gekuerzt', bf[10] === '"RE123/-x"');
    const lang = roh(baue({ expenses: [Object.assign({}, AUSGABE, { belegNr: 'A'.repeat(50) })] })[2]);
    check('I17 Belegfeld 1 hoechstens 36 Zeichen', lang[10] === '"' + 'A'.repeat(36) + '"');

    // Steuerzeichen sind in Textfeldern unzulaessig — ein Zeilenumbruch zerreisst sonst die CSV.
    const nl = baue({ expenses: [Object.assign({}, AUSGABE, { beschreibung: 'Zeile1\nZeile2' })] });
    check('I18 Zeilenumbruch im Buchungstext wird entschaerft', nl.length === 3 && nl[2].includes('"Zeile1 Zeile2"'));

    // Feld 1 darf nicht 0,00 sein — eine Nullbuchung blockiert sonst den Import.
    const null0 = baue({ expenses: [Object.assign({}, AUSGABE, { betrag: 0.001 })] });
    check('I19 Umsatz, der auf 0,00 gerundet wuerde, erzeugt keine Zeile', null0.filter(Boolean).length === 2);

    check('I20 Dateiname beginnt mit dem Pflicht-Praefix EXTF_',
        /'EXTF_Buchungsstapel_'/.test(datevSrc) && !/'DATEV_Buchungsstapel_'/.test(datevSrc));
});

// ── J. Die Feldnamen muessen die sein, die die App wirklich speichert ──────────────────
// Am 2026-09-21 gefunden: js/datev.js las bei Betriebsausgaben `belegnummer` und
// `bezeichnung`. Die Ausgabe speichert aber `belegNr` und `beschreibung` (js/ausgaben.js).
// In Belegfeld 1 stand deshalb bei JEDER Betriebsausgabe eine abgeschnittene interne ID
// statt der eingetippten Belegnummer, und als Buchungstext die Kategorie statt der
// Beschreibung.
//
// Warum es so lange durchkam: DIESER Harness benutzte dieselben falschen Namen. Er war
// gegen den Quelltext geschrieben, nicht gegen das Datenmodell — und bestaetigte damit den
// Fehler, statt ihn zu finden. Der Block hier schliesst genau diese Luecke: er liest die
// Feldnamen aus js/ausgaben.js und haelt sie gegen js/datev.js.
block(() => {
    const ausgabenSrc = fs.readFileSync(__dirname + '/../js/ausgaben.js', 'utf8');

    check('J1 js/ausgaben.js speichert das Feld belegNr',
        /belegNr:\s*document\.getElementById/.test(ausgabenSrc));
    check('J2 js/ausgaben.js speichert das Feld beschreibung',
        /beschreibung:\s*document\.getElementById/.test(ausgabenSrc));
    check('J3 js/datev.js liest genau diese Felder und nicht ihre Phantomnamen',
        /e\.belegNr/.test(datevSrc) && /e\.beschreibung/.test(datevSrc) &&
        !/e\.belegnummer/.test(datevSrc) && !/e\.bezeichnung/.test(datevSrc));

    // Und die Gegenprobe am gebauten Stapel: was eingetippt wurde, muss ankommen.
    const zJ = buchungen({ expenses: [Object.assign({}, AUSGABE, {
        belegNr: 'RE-2026-777', beschreibung: 'Tonerkartusche schwarz' })] })[0];
    check('J4 Die eingetippte Belegnummer steht in Belegfeld 1',
        zJ.indexOf('RE-2026-777') !== -1);
    check('J5 Die eingetippte Beschreibung steht im Buchungstext',
        zJ.indexOf('Tonerkartusche schwarz') !== -1);
});

// ── K) Retouren (Entscheidung User 2026-10-08: Gegenbuchung auf dem Erloeskonto) ─────────
block(() => {
    const RETOURE = { id: 'r1', nummer: 'RT-1', datum: '2026-03-10', erstattungBetrag: 40,
                      marke: 'Acme', artikeltyp: 'Regal', saleId: 's1' };
    const z = buchungen({ sales: [VERKAUF], retouren: [RETOURE] });
    const rt = z.find(r => r[13].indexOf('Retoure') === 0);
    const vk = z.find(r => r[13].indexOf('Verkauf') === 0);
    check('K1 Eine Retoure steht im Stapel', !!rt);
    check('K2 Betrag ist die Erstattung', rt && rt[0] === '40,00');
    check('K3 Soll auf dem Erloeskonto des Verkaufs, Gegenkonto Bank',
        rt && vk && rt[1] === 'S' && rt[6] === vk[6] && rt[7] === '1200');
    check('K4 Retourennummer in Belegfeld 1', rt && rt[10] === 'RT-1');

    // Stornierter Verkauf steht nicht im Stapel — also darf auch die Erstattung nicht hinein
    const zS = buchungen({ sales: [Object.assign({}, VERKAUF, { storniert: true })], retouren: [RETOURE] });
    check('K5 Retoure zu storniertem Verkauf faellt weg (kein Doppelabzug)',
        !zS.some(r => r[13].indexOf('Retoure') === 0));

    const zJ = buchungen({ retouren: [Object.assign({}, RETOURE, { datum: '2025-12-31', saleId: null })] });
    check('K6 Retoure aus einem anderen Jahr faellt weg', zJ.length === 0);

    const zK = buchungen({ settings: { ustMode: 'klein' }, retouren: [Object.assign({}, RETOURE, { saleId: null })] });
    check('K7 Kleinunternehmer: Retoure auf dem Kleinunternehmer-Erloeskonto', !!zK[0] && zK[0][6] === '8192');
});

// ── L) Buchen je Position nach Art (Entscheidung User 2026-10-08) ──────────────────────
// Sollkonten aus dem DATEV-Kontenrahmen (SKR03). Bis 2026-10-08 landete eine Rechnung komplett
// auf dem Konto ihres hoechsten Satzes und jeder Direktverkaeufe auf 8400 — auch §25a.
// Die EU-Liste und der §25a-Rechenkern kommen aus den echten Modulen, nicht aus Attrappen:
// weicht der Stapel von der Voranmeldung ab, soll das hier auffallen.
global.Vorsteuer = { EU_LAENDER: ['AT', 'FR', 'NL'] };
global.SteuerBerechnung = new Function(fs.readFileSync(__dirname + '/../js/steuer-berechnung.js', 'utf8') + '\n; return SteuerBerechnung;')();
block(() => {
    const konto = (zeilen, k) => zeilen.filter(r => r[6] === k).map(r => r[0]);

    const gemischt = buchungen({ invoices: [Object.assign({}, RECHNUNG, { positionen: [
        { menge: 1, einzelpreis: 100, mwstSatz: 19 }, { menge: 1, einzelpreis: 100, mwstSatz: 7 }] })] });
    check('L1 Gemischte Rechnung: 19 % auf 8400, 7 % auf 8300, je brutto',
        konto(gemischt, '8400')[0] === '119,00' && konto(gemischt, '8300')[0] === '107,00' && gemischt.length === 2);
    check('L2 Kein BU-Schluessel mehr auf Erloeszeilen', gemischt.every(r => r[8] === ''));

    const EU = { id: 'k2', firma: 'Client SARL', land: 'FR', ustIdNr: 'FR123' };
    const igl = buchungen({ customers: [EU], invoices: [Object.assign({}, RECHNUNG, { kundeId: 'k2', positionen: [
        { menge: 1, einzelpreis: 300, mwstSatz: 0, igArt: 'ware' },
        { menge: 1, einzelpreis: 50, mwstSatz: 0, igArt: 'leistung' }] })] });
    check('L3 EU-Kunde mit USt-IdNr: Ware auf 8125 (ig. Lieferung)', konto(igl, '8125')[0] === '300,00');
    check('L4 EU-Kunde mit USt-IdNr: Leistung auf 8336 (Reverse Charge)', konto(igl, '8336')[0] === '50,00');

    const dritt = buchungen({ customers: [{ id: 'k3', firma: 'Acme Inc', land: 'US' }],
        invoices: [Object.assign({}, RECHNUNG, { kundeId: 'k3', positionen: [{ menge: 1, einzelpreis: 80, mwstSatz: 0 }] })] });
    check('L5 Drittland: 0 % auf 8120 (Ausfuhr)', konto(dritt, '8120')[0] === '80,00');

    const inland0 = buchungen({ invoices: [Object.assign({}, RECHNUNG, { positionen: [{ menge: 1, einzelpreis: 40, mwstSatz: 0 }] })] });
    check('L6 Inland 0 %: 8200 ohne BU 40', konto(inland0, '8200')[0] === '40,00' && inland0[0][8] === '');

    // §25a in der Rechnung: Marge 150-100 = 50 auf 8191, der Rest 100 auf 8193
    const P25 = { id: 'p25', datum: '2026-01-10', einkaufspreis: 100, differenzbesteuert: true, ustSatz: 0 };
    const r25 = buchungen({ purchases: [P25], invoices: [Object.assign({}, RECHNUNG, { positionen: [
        { menge: 1, einzelpreis: 150, mwstSatz: 0, differenzbesteuert: true, lagerArtikelId: 'p25' }] })] });
    check('L7 §25a-Rechnung: Marge auf 8191, Rest auf 8193',
        konto(r25, '8191')[0] === '50,00' && konto(r25, '8193')[0] === '100,00');

    // §25a-Direktverkauf mit Verlust: Marge 0, alles auf 8193 (Einzeldifferenz, Floor)
    const v25 = buchungen({ purchases: [P25], sales: [Object.assign({}, VERKAUF, { verkaufspreis: 80, versandkostenKaeufer: 0, purchaseId: 'p25' })] })
        .filter(r => r[13].indexOf('Verkauf') === 0);
    check('L8 §25a-Direktverkauf mit Verlust: nichts auf 8191, alles auf 8193',
        konto(v25, '8191').length === 0 && konto(v25, '8193')[0] === '80,00');

    const v7 = buchungen({ sales: [Object.assign({}, VERKAUF, { steuersatz: 7 })] });
    check('L9 Direktverkauf zu 7 % auf 8300 (bis 2026-10-08 immer 8400)', v7[0][6] === '8300');

    const rt25 = buchungen({ purchases: [P25],
        sales: [Object.assign({}, VERKAUF, { id: 's25', verkaufspreis: 150, versandkostenKaeufer: 0, purchaseId: 'p25' })],
        retouren: [{ id: 'r9', nummer: 'RT-9', datum: '2026-03-20', erstattungBetrag: 150, saleId: 's25' }] })
        .filter(r => r[13].indexOf('Retoure') === 0);
    check('L10 Volle Retoure auf §25a-Verkauf: Marge zurueck auf 8191, Rest auf 8193, beides im Soll',
        konto(rt25, '8191')[0] === '50,00' && konto(rt25, '8193')[0] === '100,00' && rt25.every(r => r[1] === 'S'));

    const r25_04 = buchungen({ purchases: [P25], invoices: [Object.assign({}, RECHNUNG, { positionen: [
        { menge: 1, einzelpreis: 150, mwstSatz: 0, differenzbesteuert: true, lagerArtikelId: 'p25' }] })] }, '2026', 'SKR04');
    check('L11 SKR04: §25a auf 4136/4138', konto(r25_04, '4136')[0] === '50,00' && konto(r25_04, '4138')[0] === '100,00');
});

// ── M) Anlagen: Zugang und AfA gegen das Anlagekonto (Entscheidung User 2026-10-08) ─────
global.Afa = new Function(fs.readFileSync(__dirname + '/../js/afa.js', 'utf8') + '\n; return Afa;')();
block(() => {
    const LAPTOP = { id: 'a1', bezeichnung: 'Laptop', anschaffungsdatum: '2026-01-15', anschaffungskosten: 1500,
                     nutzungsdauer: 3, methode: 'linear', anlagenart: 'buero' };
    const z = buchungen({ afaAnlagen: [LAPTOP] });
    const zugang = z.find(r => r[13].indexOf('Zugang') === 0);
    const afa = z.find(r => r[13].indexOf('AfA') === 0);
    check('M1 Zugang im Kaufjahr: Anlagekonto 0420 an Bank', zugang && zugang[6] === '0420' && zugang[7] === '1200' && zugang[0] === '1500,00');
    check('M2 AfA: 4830 an Anlagekonto 0420, Betrag aus Afa._calcJahresAfa',
        afa && afa[6] === '4830' && afa[7] === '0420' && afa[0] === global.Afa._calcJahresAfa(LAPTOP, 2026).toFixed(2).replace('.', ','));
    check('M3 AfA steht zum 31.12.', afa && afa[9] === '3112');

    const folgejahr = buchungen({ afaAnlagen: [LAPTOP] }, '2027');
    check('M4 Folgejahr: nur AfA, kein zweiter Zugang',
        folgejahr.length === 1 && folgejahr[0][13].indexOf('AfA') === 0);

    const alt = buchungen({ afaAnlagen: [Object.assign({}, LAPTOP, { anlagenart: undefined })] });
    check('M5 Anlage ohne Art (Altbestand) gilt als sonstige BGA 0490', alt.every(r => r[6] === '0490' || r[7] === '0490'));

    const pkw = buchungen({ afaAnlagen: [Object.assign({}, LAPTOP, { anlagenart: 'pkw', anschaffungskosten: 30000, nutzungsdauer: 6 })] })
        .find(r => r[13].indexOf('AfA') === 0);
    check('M6 Pkw: 4832 an 0320', pkw && pkw[6] === '4832' && pkw[7] === '0320');

    const sw = buchungen({ afaAnlagen: [Object.assign({}, LAPTOP, { anlagenart: 'software' })] }, '2026', 'SKR04')
        .find(r => r[13].indexOf('AfA') === 0);
    check('M7 SKR04 Software: 6200 an 0135', sw && sw[6] === '6200' && sw[7] === '0135');

    const gwg = buchungen({ afaAnlagen: [Object.assign({}, LAPTOP, { methode: 'sofort', anschaffungskosten: 600, anlagenart: 'pkw' })] })
        .find(r => r[13].indexOf('AfA') === 0);
    check('M8 GWG (Methode sofort) schlaegt die Art: 4855 an 0480, volle AK', gwg && gwg[6] === '4855' && gwg[7] === '0480' && gwg[0] === '600,00');

    const storno = buchungen({ afaAnlagen: [Object.assign({}, LAPTOP, { storniert: true })] });
    check('M9 Stornierte Anlage erzeugt keine Buchung', storno.length === 0);
});

// ── N) Vorsteuer aus Betriebsausgaben per BU-Schluessel (2026-10-08) ─────────────────────
// 9 = Vorsteuer 19 %, 8 = Vorsteuer 7 %. Regeln wie Vorsteuer._expenseUstRaw.
block(() => {
    const bu = (ust, settings) => buchungen(Object.assign({ expenses: [Object.assign({}, AUSGABE, { ustSatz: ust })] },
        settings ? { settings } : {}))[0][8];
    check('N1 19 % -> BU 9', bu(19) === '9');
    check('N2 7 % -> BU 8', bu(7) === '8');
    check('N3 0 % -> kein Schluessel', bu(0) === '');
    check('N4 unklar -> kein Schluessel (nie als 19 % raten)', bu('unklar') === '' && bu(undefined) === '');
    check('N5 Reverse Charge -> kein Schluessel (laeuft ueber §13b-Eintraege)', bu('rc') === '');
    check('N6 Kleinunternehmer -> kein Vorsteuerabzug', bu(19, { ustMode: 'klein' }) === '');
});

// ── O) Verkaufsland: Ausfuhr und OSS bei Marktplatz-Verkaeufen (2026-10-09) ─────────────
// Gleiche Abgrenzung wie die Voranmeldung: Drittland nur MIT Ausfuhrnachweis auf 8120,
// OSS-Verkauf (js/oss.js) auf das Sammelkonto 8200 wie OSS-Rechnungen, Retoure folgt.
block(() => {
    global.OSS = { _ueberSchwelleIds: () => new Set(['oss1']) };
    try {
        const v = (id, land, extra) => Object.assign({ id, datum: '2026-05-01', verkaufspreis: 119, versandkostenKaeufer: 0, land }, extra || {});
        const konto = (s, skr) => buchungen({ sales: [s] }, '2026', skr)[0][6];
        check('O1 Drittland mit Nachweis -> 8120', konto(v('a1', 'CH', { ausfuhrnachweis: true })) === '8120');
        check('O2 Drittland ohne Nachweis -> 8400', konto(v('a2', 'US')) === '8400');
        check('O3 OSS-Verkauf -> 8200, brutto', konto(v('oss1', 'FR')) === '8200');
        check('O4 SKR04 Ausfuhr -> 4120', konto(v('a3', 'CH', { ausfuhrnachweis: true }), 'SKR04') === '4120');
        check('O5 EU-Land vor der Schwelle -> 8400', konto(v('eu1', 'FR')) === '8400');
        const ret = buchungen({ sales: [v('oss1', 'FR')], retouren: [{ id: 'r1', datum: '2026-06-01', saleId: 'oss1', erstattungBetrag: 50 }] })
            .find(r => r[13].indexOf('Retoure') === 0);
        check('O6 Retoure eines OSS-Verkaufs -> 8200', ret && ret[6] === '8200');
        check('O7 Kleinunternehmer bleibt 8192', buchungen({ sales: [v('oss1', 'FR')], settings: { ustMode: 'klein' } })[0][6] === '8192');
    } finally { delete global.OSS; }
});

console.log('\n── Steuer-Audit 2026-10-18, F4/F6/E-01 ───────────────────────');

block(() => {
    // Eigenbeleg 119 € brutto mit Übernahme ins Lager: einmal Aufwand 119, kein zweiter Wareneingang
    const eb = buchungen({ eigenbelege: [{ id: 'eb1', belegDatum: '2026-03-01', betragBrutto: 119, betragNetto: 100, betragMwst: 19, mwstSatz: 19, kategorie: 'Wareneinkauf' }],
        purchases: [{ id: 'p9', datum: '2026-03-01', einkaufspreis: 119, eigenbeleg_id: 'eb1' }] });
    check('F4a Eigenbeleg brutto 119,00 und keine Doppelbuchung über den Lager-Einkauf', eb.length === 1 && eb[0][0] === '119,00' && eb[0][8] === '');
    // Storno-Gegenbuchung (negativer Betrag) dreht Soll/Haben statt einen zweiten Erlös zu buchen
    const gb = buchungen({ sales: [{ id: 'g1', datum: '2026-04-01', verkaufspreis: -119, steuersatz: 19, _gegenbuchungZu: 's0' }] });
    check('F6 Gegenbuchung −119 erscheint als 119,00 im Soll', gb.length === 1 && gb[0][0] === '119,00' && gb[0][1] === 'S');
    // Anlagenabgang: Restbuchwert an das Anlagekonto
    const ab = buchungen({ afaAnlagen: [{ id: 'L', bezeichnung: 'Laptop', anschaffungsdatum: '2026-12-01', anschaffungskosten: 3000, nutzungsdauer: 3, methode: 'linear', abgangsdatum: '2027-03-15' }] }, '2027')
        .find(r => r[13].indexOf('Abgang Restbuchwert') === 0);
    check('E-01 Abgang: Restbuchwert 2.666,67 auf 2310', ab && ab[0] === '2666,67' && ab[6] === '2310');
});

console.log('\n── Steuer-Audit-Folgepunkte 2026-10-23 (Kontenrahmen 2026) ───');

block(() => {
    // Echtes Ausgaben-Modul (Geschenkgrenze, Privatanteil) — wie im Browser global
    const { ladeModule } = require('./_lade-module');
    const settings = { ustMode: 'regel', ustVersteuerungsart: 'soll' };
    let alle = [];
    global.Ausgaben = ladeModule(['js/steuerstatus.js', 'js/ausgaben.js'], { Store: { getSettings: () => settings, getExpenses: () => alle }, Utils: {}, document: { getElementById: () => null } }).Ausgaben;
    try {
        const e = (id, kategorie, betrag, extra) => Object.assign({ id, datum: '2026-04-01', kategorie, betrag, ustSatz: 19, beschreibung: kategorie }, extra || {});
        const zeilen = (ex, skr) => { alle = ex; return buchungen({ expenses: ex, settings }, '2026', skr).map(r => [r[0], r[6], r[8]]); };
        const bew = zeilen([e('b', 'Bewirtung', 119)]);
        check('K1 Bewirtung 119 → 4650 83,30 + 4654 35,70, beide mit Vorsteuer (BU 9)',
            JSON.stringify(bew) === JSON.stringify([['83,30', '4650', '9'], ['35,70', '4654', '9']]));
        check('K2 Geschenk 59,50 brutto (50 netto) → 4630 mit BU', JSON.stringify(zeilen([e('g', 'Geschenke an Geschäftsfreunde', 59.5, { empfaenger: 'X' })])) === JSON.stringify([['59,50', '4630', '9']]));
        check('K3 Geschenk 71,40 (60 netto) → 4635 ohne BU', JSON.stringify(zeilen([e('g', 'Geschenke an Geschäftsfreunde', 71.4, { empfaenger: 'X' })])) === JSON.stringify([['71,40', '4635', '']]));
        check('K4 Gewerbesteuer → 4320 / SKR04 7610', zeilen([e('w', 'Gewerbesteuer', 500, { ustSatz: 0 })])[0][1] === '4320'
            && zeilen([e('w', 'Gewerbesteuer', 500, { ustSatz: 0 })], 'SKR04')[0][1] === '7610');
        const tel = zeilen([e('t', 'Büro', 100, { privatAnteil: 30 })]);
        check('K5 Telefon 100 € mit 30 % privat → 30,00 Privatentnahme 1800 ohne BU + 70,00 betrieblich mit BU',
            JSON.stringify(tel) === JSON.stringify([['30,00', '1800', ''], ['70,00', '4930', '9']]));
        // Anlagenverkauf: Erlöskonto und Restbuchwertkonto nach Buchgewinn/-verlust
        const anl = { id: 'L', bezeichnung: 'Laptop', anschaffungsdatum: '2026-12-01', anschaffungskosten: 3000, nutzungsdauer: 3, methode: 'linear', abgangsdatum: '2027-03-15' };
        const vk = p => ({ id: 'v', datum: '2027-03-15', verkaufspreis: p, steuersatz: 19, anlagevermoegen: true, anlageId: 'L' });
        const g = buchungen({ afaAnlagen: [anl], sales: [vk(3570)] }, '2027');     // 3.000 netto > RBW 2.666,67
        check('K6 Buchgewinn: Erlös 8820, Restbuchwert 2315', g.some(r => r[6] === '8820') && g.find(r => r[13].indexOf('Abgang Restbuchwert') === 0)[6] === '2315');
        const v = buchungen({ afaAnlagen: [anl], sales: [vk(1190)] }, '2027', 'SKR04');
        check('K7 Buchverlust SKR04: Erlös 6885, Restbuchwert 6895', v.some(r => r[6] === '6885') && v.find(r => r[13].indexOf('Abgang Restbuchwert') === 0)[6] === '6895');
    } finally { delete global.Ausgaben; }
});

console.log('\n── Private Kfz-Nutzung 1-%-Regel (Kontenrahmen 2026) ──────────');

block(() => {
    // js/afa.js liest Store global — nur für diesen Block einen Shim setzen
    const anlagen = [{ id: 'P', bezeichnung: 'Pkw', anschaffungsdatum: '2026-01-10', anschaffungskosten: 30000, nutzungsdauer: 6,
        methode: 'linear', anlagenart: 'pkw', privatnutzung: '1prozent', bruttolistenpreis: 40050, antrieb: 'verbrenner' }];
    const alt = global.Store;
    global.Store = { getSettings: () => ({ ustMode: 'regel' }), getAfaAnlagen: () => anlagen };
    try {
        const zeilen = (skr, settings) => buchungen({ afaAnlagen: anlagen, settings: settings || { ustMode: 'regel' } }, '2026', skr)
            .filter(r => r[13].indexOf('Private Kfz-Nutzung 1-%-Regel 2026-01') === 0).map(r => [r[0], r[1], r[6], r[7]]);
        check('KF1 Jan 2026 SKR03: 380,80 H 8921 und 80,00 H 8924 gegen Privatentnahme 1800',
            JSON.stringify(zeilen()) === JSON.stringify([['380,80', 'H', '8921', '1800'], ['80,00', 'H', '8924', '1800']]));
        check('KF2 SKR04: 4645 / 4639 gegen 2100', JSON.stringify(zeilen('SKR04').map(z => z[2] + '/' + z[3])) === JSON.stringify(['4645/2100', '4639/2100']));
        anlagen[0].antrieb = 'elektro'; anlagen[0].bruttolistenpreis = 60000;
        // E-Auto: Entnahme 150, USt-Bemessung 480 → 571,20 auf 8921, Rest −330 → 330,00 im Soll auf 8924
        check('KF3 E-Auto: 571,20 H 8921 und 330,00 S 8924', JSON.stringify(zeilen()) === JSON.stringify([['571,20', 'H', '8921', '1800'], ['330,00', 'S', '8924', '1800']]));
    } finally { global.Store = alt; }
});

console.log('\n' + pass + '/' + total + ' Checks bestanden');
assert.strictEqual(pass, total, 'DATEV-Export: ' + (total - pass) + ' Pruefung(en) fehlgeschlagen');
