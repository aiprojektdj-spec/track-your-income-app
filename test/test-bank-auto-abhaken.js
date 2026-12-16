// Test: BankImport.eindeutig(tx, invoices) - nur klare Zuordnungen duerfen automatisch abgehakt werden.
//   node test/test-bank-auto-abhaken.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'bank-import.js'), 'utf8');

const KUNDEN = [
    { id: 'k1', firma: 'Muster GmbH' },
    { id: 'k2', firma: 'Beispiel AG' },
    { id: 'k3', firma: 'Max' },
    { id: 'k4', firma: 'Abcd' },
];
const POS = (n) => [{ menge: 1, einzelpreis: n, mwstSatz: 0 }];
function re(o) {
    return Object.assign({ typ: 'rechnung', status: 'offen', _storniert: false, isKlein: true,
        teilzahlungen: [], kundeId: 'k1', datum: '2026-03-01', positionen: POS(100) }, o);
}
let gesperrt = () => false;
const sandbox = {
    console,
    Store: {
        getSettings: () => ({ ustMode: 'klein' }),
        getRechInvoices: () => [],
        getRechCustomers: () => KUNDEN,
        isPeriodLocked: (d) => gesperrt(d),
    },
    Utils: { formatCurrency: n => String(n), formatDate: d => d, escapeHtml: s => String(s) },
    document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null },
};
sandbox.RechnungSummen = require('../js/rechnung-summen.js');
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const B = sandbox.BankImport;

let fail = 0;
function check(name, cond, detail) {
    if (cond) console.log('  OK   ' + name);
    else { fail++; console.log('  FAIL ' + name + (detail ? '  -> ' + detail : '')); }
}
const tx = (amount, description, date) => ({ amount, description, date: date || '2026-03-20', isCredit: true });
const id = (r) => r ? r.inv.id + '/' + r.regel : null;

check('eindeutig ist exportiert', typeof B.eindeutig === 'function');
if (typeof B.eindeutig !== 'function') process.exit(1);

// Nummer + Betrag
let inv = [re({ id: 'a', nummer: 'RE-2026-0007' }), re({ id: 'b', nummer: 'RE-2026-0008', kundeId: 'k2', positionen: POS(250) })];
check('Nummer+Betrag', id(B.eindeutig(tx(100, 'Zahlung RE 2026 0007 danke'), inv)) === 'a/nummer+betrag');
check('Nummer, falscher Betrag = null', B.eindeutig(tx(99, 'RE-2026-0007'), inv) === null);
check('Nummer am Zweckende', id(B.eindeutig(tx(100, 'RE-2026-0007'), inv)) === 'a/nummer+betrag');

// Name + Betrag, einzige
check('Name+Betrag einzige', id(B.eindeutig(tx(250, 'Beispiel AG Überweisung'), inv)) === 'b/name+betrag');
// zwei gleiche 20 EUR
let zwei = [re({ id: 'x', nummer: 'RE-1', positionen: POS(20) }), re({ id: 'y', nummer: 'RE-2', positionen: POS(20) })];
check('zwei gleiche 20 EUR = null', B.eindeutig(tx(20, 'Muster GmbH'), zwei) === null);
check('Teilbetrag = null', B.eindeutig(tx(50, 'RE-2026-0007 Muster GmbH'), inv) === null);
check('nur Betrag = null', B.eindeutig(tx(100, 'Danke'), inv) === null);
check('Name unter 4 Zeichen = null', B.eindeutig(tx(100, 'Max zahlt'), [re({ id: 'm', nummer: 'RE-9', kundeId: 'k3' })]) === null);

// Praefix
let pre = [re({ id: 'p1', nummer: 'RE-2026-001' })];
check('RE-2026-001 vs 0010 = null', B.eindeutig(tx(100, 'RE-2026-0010'), pre) === null);
check('Vorangestellte Ziffer bei Zifferfolge = null', B.eindeutig(tx(100, '12026001'), [re({ id: 'z', nummer: '2026001' })]) === null);
check('Nummer gefolgt von Text ok', id(B.eindeutig(tx(100, 'RE-2026-001 Zahlung'), pre)) === 'p1/nummer+betrag');

// Zwei Nummern im Zweck mit gleichem Betrag
let zn = [re({ id: 'n1', nummer: 'RE-1' + '000' }), re({ id: 'n2', nummer: 'RE-2000' })];
check('zwei Nummern im Zweck = null', B.eindeutig(tx(100, 'RE-1000 und RE-2000'), zn) === null);

// Zweck nennt andere Rechnung: Regel 2 greift nicht
let fremd = [re({ id: 'f1', nummer: 'RE-2026-0007', positionen: POS(100) }), re({ id: 'f2', nummer: 'RE-2026-0008', kundeId: 'k2', positionen: POS(300) })];
check('andere Rechnungsnummer im Zweck sperrt Name+Betrag',
    B.eindeutig(tx(100, 'Muster GmbH fuer RE-2026-0008'), fremd) === null);

// Datum
check('Zahlung vor Rechnungsdatum = null', B.eindeutig(tx(100, 'RE-2026-0007', '2026-02-28'), inv) === null);
check('Zahlung am Rechnungstag ok', id(B.eindeutig(tx(100, 'RE-2026-0007', '2026-03-01'), inv)) === 'a/nummer+betrag');

// Lager
let lager = [re({ id: 'l', nummer: 'RE-2026-0007', positionen: [{ menge: 1, einzelpreis: 100, mwstSatz: 0, lagerArtikelId: 'art1' }] })];
check('Lagerposition = null', B.eindeutig(tx(100, 'RE-2026-0007'), lager) === null);

// Festschreibung
gesperrt = (d) => d === '2026-03-20';
check('Zahldatum festgeschrieben = null', B.eindeutig(tx(100, 'RE-2026-0007'), inv) === null);
gesperrt = (d) => d === '2026-03-01';
check('Rechnungsdatum festgeschrieben = null', B.eindeutig(tx(100, 'RE-2026-0007'), inv) === null);
gesperrt = () => false;

// Teilzahlung: Rest zaehlt
let tz = [re({ id: 't', nummer: 'RE-2026-0010', teilzahlungen: [{ datum: '2026-03-10', betrag: 40 }] })];
check('Betrag = Rest nach Teilzahlung', id(B.eindeutig(tx(60, 'RE-2026-0010'), tz)) === 't/nummer+betrag');
check('Betrag = Brutto trotz Teilzahlung = null', B.eindeutig(tx(100, 'RE-2026-0010'), tz) === null);

// Zulassung
check('bezahlte Rechnung = null', B.eindeutig(tx(100, 'RE-2026-0007'), [re({ id: 'bz', nummer: 'RE-2026-0007', status: 'bezahlt' })]) === null);
check('Gutschrift (typ) = null', B.eindeutig(tx(100, 'RE-2026-0007'), [re({ id: 'g', nummer: 'RE-2026-0007', typ: 'gutschrift' })]) === null);
check('Storno = null', B.eindeutig(tx(100, 'RE-2026-0007'), [re({ id: 's', nummer: 'RE-2026-0007', _storniert: true })]) === null);
check('aus Verkauf = null', B.eindeutig(tx(100, 'RE-2026-0007'), [re({ id: 'v', nummer: 'RE-2026-0007', ausVerkaufIds: ['x'] })]) === null);
check('unzugelassene zaehlen nicht fuer Eindeutigkeit',
    id(B.eindeutig(tx(100, 'Muster GmbH'), [re({ id: 'ok', nummer: 'RE-5' }), re({ id: 'bz2', nummer: 'RE-6', status: 'bezahlt' })])) === 'ok/name+betrag');
check('ohne tx.date = null', B.eindeutig({ amount: 100, description: 'RE-2026-0007' }, inv) === null);
check('Kundenname mit 4 Zeichen = null', B.eindeutig(tx(100, 'Abcd zahlt'), [re({ id: 'k4', nummer: 'RE-9', kundeId: 'k4' })]) === null);

// Nummer eines nicht offenen Belegs sperrt (alle Belege werden durchsucht)
const bez1 = re({ id: 'b1', nummer: 'RE-2026-001', status: 'bezahlt' });
const off2 = re({ id: 'o2', nummer: 'RE-2026-002' });
check('Nummer einer bezahlten Rechnung sperrt Name+Betrag',
    B.eindeutig(tx(100, 'Muster GmbH RE-2026-001'), [off2], [bez1, off2]) === null);
check('Doppelzahlung: gleiche Nummer, schon bezahlt = null',
    B.eindeutig(tx(100, 'RE-2026-001'), [off2], [bez1, off2]) === null);
check('ohne alle: wie bisher (Name+Betrag)', id(B.eindeutig(tx(100, 'Muster GmbH RE-2026-001'), [off2])) === 'o2/name+betrag');
check('mit alle, ohne fremde Nummer: Name+Betrag', id(B.eindeutig(tx(100, 'Muster GmbH'), [off2], [bez1, off2])) === 'o2/name+betrag');
check('mit alle: Nummer der offenen Rechnung', id(B.eindeutig(tx(100, 'RE-2026-002'), [off2], [bez1, off2])) === 'o2/nummer+betrag');

// Kundenname als eigenes Wort
const ag = [re({ id: 'ag', nummer: 'RE-77', kundeId: 'k2' })];
check('Beispiel AG trifft nicht in "Beispiel AGB Versand"', B.eindeutig(tx(100, 'Beispiel AGB Versand'), ag) === null);
check('Beispiel AG als Wort', id(B.eindeutig(tx(100, 'Zahlung Beispiel AG, danke'), ag)) === 'ag/name+betrag');
check('Name mitten im Wort = null', B.eindeutig(tx(100, 'XBeispiel AG'), ag) === null);
KUNDEN.push({ id: 'k5', firma: 'Müller & Söhne' });
check('Umlaute im Namen', id(B.eindeutig(tx(100, 'ÜBERWEISUNG MÜLLER & SÖHNE'), [re({ id: 'mu', nummer: 'RE-88', kundeId: 'k5' })])) === 'mu/name+betrag');

// Ausgang/Defekte
check('Abbuchung = null', B.eindeutig(tx(-100, 'RE-2026-0007'), inv) === null);
check('leere Liste = null', B.eindeutig(tx(100, 'RE-2026-0007'), []) === null);

console.log(fail ? '\n' + fail + ' FEHLER' : '\nalle OK');
process.exit(fail ? 1 : 0);
