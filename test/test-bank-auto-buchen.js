// Test: BankImport.autoAbhaken(transactions) - eindeutige Zahlungen automatisch buchen, rueckgaengig, nie doppelt.
//   node test/test-bank-auto-buchen.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const lies = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const POS = (n) => [{ menge: 1, einzelpreis: n, mwstSatz: 0 }];
function re(o) {
    return Object.assign({ typ: 'rechnung', status: 'versendet', versendet: true, _storniert: false, isKlein: true,
        teilzahlungen: [], kundeId: 'k1', datum: '2026-03-01', positionen: POS(100) }, o);
}
function neu() {
    const st = { invoices: [], reg: [], audit: [], sales: [], syncs: 0 };
    const kopie = (o) => JSON.parse(JSON.stringify(o));
    const Store = {
        getSettings: () => ({ ustMode: 'klein' }),
        getRechInvoices: () => st.invoices,
        getRechCustomers: () => [{ id: 'k1', firma: 'Muster GmbH' }],
        isPeriodLocked: () => false,
        isLocked: () => false,
        get: (k) => (k === 'bank_import_keys' ? st.reg : null),
        set: (k, v) => { if (k === 'bank_import_keys') st.reg = v; },
        getExpenses: () => [],
        saveRechInvoice(inv) {
            const i = st.invoices.findIndex(x => x.id === inv.id);
            st.audit.push('Status: ' + st.invoices[i].status + ' -> ' + inv.status);
            st.invoices[i] = inv; return inv;
        },
        setRechStatus(inv, text) {
            const i = st.invoices.findIndex(x => x.id === inv.id);
            st.invoices[i] = inv; st.audit.push(text);
        },
        _addAuditEntry(a, t, id, o, n, text) { st.audit.push(text); },
        // wie autoSyncInvoices: pro bezahlter Rechnung genau eine Einnahme
        autoSyncInvoices() {
            st.syncs++;
            st.invoices.forEach(inv => {
                if (inv.status === 'bezahlt' && !inv.ausVerkaufIds && !st.sales.some(s => s._invoiceId === inv.id && !s.storniert))
                    st.sales.push({ id: 's' + st.sales.length, _invoiceId: inv.id, storniert: false, datum: inv.bezahltAm });
            });
        },
        getSales: () => st.sales, getPurchases: () => [], getRetouren: () => [],
        getAllSalesRaw: () => st.sales, _stampRecord: (x) => x,
        stornoSale(id) { st.sales.find(s => s.id === id).storniert = true; },
        stornoPurchase() {}, savePurchase() {},
    };
    const sandbox = { console, Store, Utils: { formatCurrency: String, formatDate: d => d, escapeHtml: String, showToast() {} },
        document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null } };
    sandbox.RechnungSummen = require('../js/rechnung-summen.js');
    vm.createContext(sandbox);
    vm.runInContext(lies('js/bank-import.js'), sandbox);
    vm.runInContext(lies('rechnungen/js/rechnung-teilen.js') + '\nthis.RechTeilen = RechTeilen;', sandbox);
    return { st, B: sandbox.BankImport, T: sandbox.RechTeilen };
}

let fail = 0;
function check(name, cond, detail) {
    if (cond) console.log('  OK   ' + name);
    else { fail++; console.log('  FAIL ' + name + (detail ? '  -> ' + detail : '')); }
}
const tx = (amount, description, date, ref) => ({ amount, description, date: date || '2026-03-20', isCredit: true, ref });

let w = neu();
check('autoAbhaken ist exportiert', typeof w.B.autoAbhaken === 'function');
if (typeof w.B.autoAbhaken !== 'function') process.exit(1);

// Buchen
w.st.invoices = [re({ id: 'a', nummer: 'RE-2026-0007' })];
let r = w.B.autoAbhaken([tx(100, 'RE-2026-0007', null, 'R1')]);
let a = w.st.invoices[0];
check('bucht: bezahlt, Datum, bezahltDurch', r.length === 1 && a.status === 'bezahlt' && a.bezahltAm === '2026-03-20' && a.bezahltDurch === 'bank-auto');
check('Ergebnis tx/inv/regel', r[0].regel === 'nummer+betrag' && r[0].inv.id === 'a' && r[0].tx.amount === 100);
check('Schluessel registriert', w.st.reg.length === 1 && w.st.reg[0].typ === 'rechnung' && w.st.reg[0].ziel === 'a');
check('Protokoll nennt Bankimport und Regel', w.st.audit.some(t => /automatisch per Bankimport \(nummer\+betrag\)/.test(t)), JSON.stringify(w.st.audit));
check('genau eine Einnahme', w.st.sales.length === 1);

// gleicher Import zweimal = einmal
const n1 = w.st.audit.length;
r = w.B.autoAbhaken([tx(100, 'RE-2026-0007', null, 'R1')]);
check('gleicher Import zweimal = einmal gebucht', r.length === 0 && w.st.sales.length === 1 && w.st.reg.length === 1 && w.st.audit.length === n1);

// zwei Zahlungen, eine Rechnung
w = neu();
w.st.invoices = [re({ id: 'a', nummer: 'RE-2026-0007' })];
r = w.B.autoAbhaken([tx(100, 'RE-2026-0007', null, 'R1'), tx(100, 'RE-2026-0007 nochmal', null, 'R2')]);
check('zwei Zahlungen, eine Rechnung = eine', r.length === 1 && w.st.reg.length === 1 && w.st.sales.length === 1);

// Ruecknahme
w = neu();
w.st.invoices = [re({ id: 'a', nummer: 'RE-2026-0007' })];
w.B.autoAbhaken([tx(100, 'RE-2026-0007', null, 'R1')]);
const rn = w.T.bezahltZuruecknehmen('a');
a = w.st.invoices[0];
check('Ruecknahme ok, versendet, ohne bezahltDurch/bezahltAm', rn.ok && a.status === 'versendet' && !('bezahltDurch' in a) && !('bezahltAm' in a), JSON.stringify(rn));
check('Einnahme storniert', w.st.sales.every(s => s.storniert || !s._invoiceId));
check('Ruecknahme protokolliert', w.st.audit.some(t => /zurückgenommen/.test(t)));
// nach Ruecknahme kein erneutes Auto
r = w.B.autoAbhaken([tx(100, 'RE-2026-0007', null, 'R1')]);
check('nach Ruecknahme kein erneutes Auto', r.length === 0 && w.st.invoices[0].status === 'versendet');

// Ruecknahme bei offener (nicht versendeter) Rechnung -> offen
w = neu();
w.st.invoices = [re({ id: 'a', nummer: 'RE-2026-0007', status: 'offen', versendet: false })];
w.B.autoAbhaken([tx(100, 'RE-2026-0007', null, 'R1')]);
w.T.bezahltZuruecknehmen('a');
check('Ruecknahme stellt offen her', w.st.invoices[0].status === 'offen');

// ausVerkaufIds nie
w = neu();
w.st.invoices = [re({ id: 'v', nummer: 'RE-2026-0009', ausVerkaufIds: ['s1'] })];
r = w.B.autoAbhaken([tx(100, 'RE-2026-0009', null, 'R1')]);
check('ausVerkaufIds nie', r.length === 0 && w.st.invoices[0].status === 'versendet' && w.st.reg.length === 0);

// Name+Betrag, Ausgaben ignoriert
w = neu();
w.st.invoices = [re({ id: 'n', nummer: 'RE-5' })];
r = w.B.autoAbhaken([Object.assign(tx(100, 'Muster GmbH', null, 'R9'), {}), { amount: 100, description: 'Muster GmbH', date: '2026-03-20', isCredit: false, ref: 'R8' }]);
check('Name+Betrag, Ausgabe ignoriert', r.length === 1 && r[0].regel === 'name+betrag' && w.st.audit.some(t => /name\+betrag/.test(t)));

if (fail) { console.log(fail + ' Fehler'); process.exit(1); }
console.log('alle ok');
