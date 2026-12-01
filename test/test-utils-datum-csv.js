// Utils.parseDateInput, Utils.toISODate, Utils.parseCSV (js/utils.js) — Testluecke A4 #9.
//
// Laedt den echten Code per ladeModule. Zeitzone fest auf Europe/Berlin, damit der
// Lokalzeit-Fix in toISODate (kein toISOString, sonst Vortag vor 1/2 Uhr nachts) auch in der
// CI unter UTC greifbar ist.
//
// Die drei frueheren "bekannten Funde" (zweistelliges Jahr, 31.02., mehrzeiliges CSV-Feld) sind
// seit 2026-11-28 behoben und hier strikte Checks. Entscheidung des Users: zweistellige Jahre und
// unmoegliche Daten werden abgelehnt (''), das Datumsfeld zeigt dann den roten Rahmen.
'use strict';
process.env.TZ = 'Europe/Berlin';
const { ladeModule } = require('./_lade-module');

let pass = 0, total = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { console.error('✗ FAIL ' + name); process.exitCode = 1; }
}

const U = ladeModule(['js/utils.js'], { document: undefined }).Utils;
const pd = s => U.parseDateInput(s);

// ── 1) parseDateInput ──────────────────────────────────────────────────────────
check("'19.04.2026' -> 2026-04-19", pd('19.04.2026') === '2026-04-19');
check("'19 04 2026' -> 2026-04-19", pd('19 04 2026') === '2026-04-19');
check("'19042026' (nur Ziffern, TTMMJJJJ) -> 2026-04-19", pd('19042026') === '2026-04-19');
check("'2026-04-19' bleibt unveraendert", pd('2026-04-19') === '2026-04-19');
check("'1.4.2026' -> 2026-04-01 (einstellig aufgefuellt, Tag vor Monat)", pd('1.4.2026') === '2026-04-01');
check("'19/4/2026' -> 2026-04-19", pd('19/4/2026') === '2026-04-19');
check("'2026-4-9' (ISO kurz) -> 2026-04-09", pd('2026-4-9') === '2026-04-09');
check("' 19.04.2026 ' (Leerzeichen) -> 2026-04-19", pd(' 19.04.2026 ') === '2026-04-19');
check("'01.12.2026' -> 2026-12-01 (nicht 2026-01-12)", pd('01.12.2026') === '2026-12-01');
check("'19.04' (ohne Jahr) -> ''", pd('19.04') === '');
check("'abc' -> ''", pd('abc') === '');
check("'' / null -> ''", pd('') === '' && pd(null) === '');
// Zweistelliges Jahr: frueher still '0026-04-19'. Erreichbar ueber das Datumsfeld, das "190426"
// zu "19.04.26" formatiert. Jetzt abgelehnt -> roter Rahmen in _finishDate.
check("'19.04.26' (zweistelliges Jahr) -> ''", pd('19.04.26') === '');
check("'190426' (6 Ziffern) -> ''", pd('190426') === '');
check("'19/4/26' -> ''", pd('19/4/26') === '');
check("'26-04-19' (ISO-artig, zweistelliges Jahr) -> ''", pd('26-04-19') === '');
check("'19.04.2026' (vierstelliges Jahr) bleibt gueltig", pd('19.04.2026') === '2026-04-19');
// Unmoegliche Daten: Pruefung ueber ein lokales Date-Objekt.
check("'31.02.2026' -> ''", pd('31.02.2026') === '');
check("'2026-02-31' (ISO) -> ''", pd('2026-02-31') === '');
check("'31042026' (31. April, nur Ziffern) -> ''", pd('31042026') === '');
check("'00.01.2026' / '01.13.2026' -> ''", pd('00.01.2026') === '' && pd('01.13.2026') === '');
check("'29.02.2028' (Schaltjahr) -> 2028-02-29", pd('29.02.2028') === '2028-02-29');
check("'29.02.2027' (kein Schaltjahr) -> ''", pd('29.02.2027') === '');
check("'29.02.2100' (durch 100 teilbar, kein Schaltjahr) -> ''", pd('29.02.2100') === '');
check("'31.12.2026' -> 2026-12-31", pd('31.12.2026') === '2026-12-31');
// Untergrenze 1900: vierstellige Tippfehler-Jahre wie "0026" fallen durch.
check("'19.04.0026' -> ''", pd('19.04.0026') === '');
check("'0026-04-19' (type=date) -> ''", pd('0026-04-19') === '');
check("'31.12.1899' -> ''", pd('31.12.1899') === '');
check("'1900-01-01' -> 1900-01-01", pd('1900-01-01') === '1900-01-01');
check("'01.01.1900' -> 1900-01-01", pd('01.01.1900') === '1900-01-01');
check("'19.04.2026' (2026) bleibt gueltig", pd('19.04.2026') === '2026-04-19');

// getDateInputValue: nie den Anzeigetext, nie ein ungueltiges Datum zurueckgeben.
// Stub-Dokument mit einem Feld je Fall (das sichtbare Feld traegt die ID, s. _convertDateInput).
const felder = {
    nativ: { value: '2026-04-19' },       // type="date"
    nativLeer: { value: '' },             // type="date", Browser meldet ungueltig als ''
    text: { value: '19.04.2026' },        // Ersatzweg: Text-Feld TT.MM.JJJJ
    textKurz: { value: '19.04.26' },
    textUnmoeglich: { value: '31.02.2026' },
    textMuell: { value: 'abc' },
    nativAltJahr: { value: '0026-04-19' }, // type="date" mit Tippfehler-Jahr
};
const UD = ladeModule(['js/utils.js'], { document: {
    readyState: 'loading', addEventListener() {},   // Label-Observer beim Laden nicht starten
    getElementById: id => felder[id] || null } }).Utils;
const gv = id => UD.getDateInputValue(id);
check("getDateInputValue: type=date ISO bleibt", gv('nativ') === '2026-04-19');
check("getDateInputValue: leeres Feld -> ''", gv('nativLeer') === '');
check("getDateInputValue: Text 'TT.MM.JJJJ' -> ISO statt Anzeigetext", gv('text') === '2026-04-19');
check("getDateInputValue: '19.04.26' -> ''", gv('textKurz') === '');
check("getDateInputValue: '31.02.2026' -> ''", gv('textUnmoeglich') === '');
check("getDateInputValue: 'abc' -> ''", gv('textMuell') === '');
check("getDateInputValue: type=date '0026-04-19' -> ''", gv('nativAltJahr') === '');
check("getDateInputValue: unbekannte ID -> ''", gv('gibtsnicht') === '');

// ── 2) toISODate: Lokalzeit, nicht UTC ─────────────────────────────────────────
check('Neujahr 00:30 Berlin -> 2026-01-01 (UTC waere 2025-12-31)', U.toISODate(new Date(2026, 0, 1, 0, 30)) === '2026-01-01');
check('Silvester 23:59 Berlin -> 2026-12-31', U.toISODate(new Date(2026, 11, 31, 23, 59)) === '2026-12-31');
check('Sommerzeit 01.07. 01:30 Berlin -> 2026-07-01 (UTC waere 30.06.)', U.toISODate(new Date(2026, 6, 1, 1, 30)) === '2026-07-01');
check('String-Eingabe mit Offset -> Lokaldatum', U.toISODate('2026-03-29T00:30:00+01:00') === '2026-03-29');
check('Monat/Tag zweistellig (2026-02-05)', U.toISODate(new Date(2026, 1, 5)) === '2026-02-05');
check("leer/null -> ''", U.toISODate(null) === '' && U.toISODate('') === '');

// ── 3) parseCSV ────────────────────────────────────────────────────────────────
let r = U.parseCSV('a;b;c\n1;2;3');
check('Semikolon-CSV: 2 Zeilen, 3 Spalten', r.length === 2 && r[1].length === 3 && r[1][2] === '3');
r = U.parseCSV('a,b\n"1,5",2');
check('Komma-CSV: Komma im Anfuehrungszeichen bleibt im Feld', r[1][0] === '1,5' && r[1][1] === '2');
r = U.parseCSV('a;b\n"x;y";"er sagte ""hi"""');
check('Semikolon in Anfuehrungszeichen + doppelte "" -> "', r[1][0] === 'x;y' && r[1][1] === 'er sagte "hi"');
r = U.parseCSV('a;b\r\n1;2\r\n\r\n   \n3;4');
check('CRLF und Leerzeilen: 3 Zeilen', r.length === 3 && r[2][0] === '3' && r[1][1] === '2');
r = U.parseCSV('a;b\n 1 ; 2 ');
check('Felder getrimmt', r[1][0] === '1' && r[1][1] === '2');
r = U.parseCSV('Name,Betrag;x\n1,2;3');
check('Trenner aus Kopfzeile: ein ; dort -> ; gilt (Komma bleibt im Feld, Dezimalkomma)', r[1][0] === '1,2' && r[1][1] === '3');
r = U.parseCSV('a;b\n1;');
check('leeres letztes Feld bleibt erhalten', r[1].length === 2 && r[1][1] === '');
check("leerer Text -> []", U.parseCSV('').length === 0 && U.parseCSV('\n\n').length === 0);
// RFC 4180: Zeilenumbruch in einem Feld mit Anfuehrungszeichen gehoert zum Feld. Frueher wurde
// vor dem Quote-Parsing an \n gesplittet und der Datensatz zerrissen (Importe in buchungen,
// import-ausgaben, import-eigenbelege; z. B. mehrzeilige Beschreibungen aus Excel).
r = U.parseCSV('a;b\n"zeile1\nzeile2";2');
check('mehrzeiliges Feld (LF) in "" bleibt ein Datensatz',
    r.length === 2 && r[1].length === 2 && r[1][0] === 'zeile1\nzeile2' && r[1][1] === '2');
r = U.parseCSV('a;b\r\n"zeile1\r\nzeile2";2\r\n3;4\r\n');
check('mehrzeiliges Feld mit CRLF: Umbruch bleibt im Feld, CRLF trennt Datensaetze',
    r.length === 3 && r[1][0] === 'zeile1\r\nzeile2' && r[1][1] === '2' && r[2][0] === '3' && r[2][1] === '4');
r = U.parseCSV('a;b\r\n"Zoll ""24""\r\nund weiter";x\r\n');
check('"" im mehrzeiligen Feld mit CRLF -> " und ein Datensatz',
    r.length === 2 && r[1][0] === 'Zoll "24"\r\nund weiter' && r[1][1] === 'x');
r = U.parseCSV('a,b\n"leer\n\nzeile",2\n\n3,4');
check('Leerzeile im Feld bleibt, Leerzeile ausserhalb faellt weg',
    r.length === 3 && r[1][0] === 'leer\n\nzeile' && r[2][0] === '3');
r = U.parseCSV('a;b\n;\n');
check('Zeile nur aus Trennern bleibt erhalten (2 leere Felder)', r.length === 2 && r[1].length === 2 && r[1][0] === '');

// .zeile = Startzeile in der Datei, damit Import-Fehler auf die richtige Zeile zeigen. Frueher
// zaehlten die Importe ueber split(/\r?\n/) und lagen nach mehrzeiligen Feldern zu hoch.
const zn = t => U.parseCSV(t).map(x => x.zeile).join(',');
check('.zeile einfach: 1,2,3', zn('a;b\n1;2\n3;4') === '1,2,3');
check('.zeile mit Leerzeilen: 1,2,5', zn('a;b\r\n1;2\r\n\r\n   \n3;4') === '1,2,5');
check('.zeile nach mehrzeiligem Feld (LF): 1,2,4', zn('a;b\n"x\ny";2\n3;4') === '1,2,4');
check('.zeile nach mehrzeiligem Feld (CRLF): 1,2,4', zn('a;b\r\n"x\r\ny";2\r\n3;4\r\n') === '1,2,4');
check('.zeile Leerzeile im Feld und danach: 1,2,6', zn('a,b\n"leer\n\nzeile",2\n\n3,4') === '1,2,6');
check('.zeile nur CR als Umbruch: 1,2,4', zn('a;b\r"x\ry";2\r3;4') === '1,2,4');

console.log('\n' + pass + '/' + total + ' Tests bestanden ' + (pass === total ? '✅' : '❌'));
