// js/import-json-automation.js: Versionierter JSON-Import (schemaVersion: 1), Validierung,
// ext_id-Dublettenschutz, Periodensperre und GoBD-Schutz (kein automatisches Festschreiben).
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');
const ctx = ladeModule([
    'js/einkauf-ust.js',
    'js/import-kern.js',
    'js/import-lager.js',
    'js/ausgaben.js',
    'js/import-json-automation.js'
]);
const J = ctx.JsonAutomationImport;
const Aus = ctx.Ausgaben;

let fail = 0;
function check(name, fn) {
    try { fn(); console.log('✓ ' + name); }
    catch (e) { fail++; console.log('✗ ' + name + '\n   ' + (e && e.stack ? e.stack : e)); }
}

const OPT = (extra) => Object.assign({
    firma: 'Muster Reselling',
    heute: '2026-03-15',
    gesperrt: () => false,
    ustPflicht: () => true,
    kategorien: Aus._kategorien,
    normUstSatz: v => Aus._normUstSatz(v),
    purchases: [],
    sales: [],
    expenses: []
}, extra);

function fakeStore(init) {
    const state = {
        purchases: (init && init.purchases ? init.purchases.slice() : []),
        sales: (init && init.sales ? init.sales.slice() : []),
        expenses: (init && init.expenses ? init.expenses.slice() : []),
        audit: [],
        verboteneAufrufe: []
    };
    let seq = 1;
    return {
        state,
        getAllPurchasesRaw: () => state.purchases,
        getAllSalesRaw: () => state.sales,
        getAllExpensesRaw: () => state.expenses,
        addBrand: () => {},
        addEinkaufsquelle: () => {},
        addPlatform: () => {},
        savePurchase(p) {
            const rec = Object.assign({}, p, { id: 'p_' + (seq++) });
            state.purchases.push(rec);
            return rec;
        },
        saveSale(s) {
            const rec = Object.assign({}, s, { id: 's_' + (seq++) });
            state.sales.push(rec);
            return rec;
        },
        saveExpense(e) {
            const rec = Object.assign({}, e, { id: 'e_' + (seq++) });
            state.expenses.push(rec);
            return rec;
        },
        _addAuditEntry(action, entityType, entityId, oldValues, newValues, details) {
            state.audit.push({ action, entityType, entityId, oldValues, newValues, details });
        },
        stornoPurchase() { state.verboteneAufrufe.push('stornoPurchase'); },
        stornoSale() { state.verboteneAufrufe.push('stornoSale'); },
        stornoExpense() { state.verboteneAufrufe.push('stornoExpense'); },
        lockPeriod() { state.verboteneAufrufe.push('lockPeriod'); }
    };
}

check('Gueltiges Beispielobjekt (inkl. JSON-String) validiert fehlerfrei und verknuepft einkauf_ext_id', () => {
    const jsonStr = JSON.stringify(J.beispielObjekt());
    const erg = J.pruefen(jsonStr, OPT());
    assert.strictEqual(erg.ok, true);
    assert.strictEqual(erg.kopfFehler.length, 0);
    assert.strictEqual(erg.fehler.length, 0);
    assert.strictEqual(erg.firmaWarnung, '');
    assert.strictEqual(erg.zeilen.length, 3);
    assert.ok(erg.zeilen.every(z => !z.dublette && z.importieren));

    // Gebuehr EUR 7,74 auf 149,90 + 4,99 = 5,00 %
    const vkRow = erg.zeilen.find(z => z.bereich === 'verkauf');
    assert.strictEqual(vkRow.sale.plattformgebuehrProzent, 5);

    const store = fakeStore();
    const res = J.anlegen(erg, store, { dateiname: 'vorlage.json' });
    assert.deepStrictEqual(Object.assign({}, res), { einkauf: 1, verkauf: 1, ausgaben: 1, gesamt: 3 });
    assert.strictEqual(store.state.sales[0].purchaseId, store.state.purchases[0].id);
    assert.strictEqual(store.state.audit.length, 1);
    assert.strictEqual(store.state.audit[0].action, 'import');
    assert.strictEqual(store.state.audit[0].entityId, 'import-json');
});

check('Kopf- und Strukturfehler werden sauber abgewiesen', () => {
    assert.strictEqual(J.pruefen('{kaputt', OPT()).ok, false);
    assert.strictEqual(J.pruefen('[]', OPT()).ok, false);
    assert.strictEqual(J.pruefen({ schemaVersion: 2, einkaeufe: [] }, OPT()).ok, false);
    assert.strictEqual(J.pruefen({ schema: 'anderes', schemaVersion: 1, einkaeufe: [{ ext_id: '1' }] }, OPT()).ok, false);
    assert.strictEqual(J.pruefen({ schemaVersion: 1 }, OPT()).ok, false);

    const zuViele = [];
    for (let i = 0; i <= J.MAX_DATENSAETZE; i++) zuViele.push({ ext_id: 'id-' + i });
    const over = J.pruefen({ schemaVersion: 1, einkaeufe: zuViele }, OPT());
    assert.strictEqual(over.ok, false);
    assert.ok(/Zu viele Datensätze/.test(over.kopfFehler[0]));
});

check('Feldvalidierung: ext_id, Datum, Betraege, Kategorien und USt-Regeln', () => {
    const doc = {
        schemaVersion: 1,
        einkaeufe: [
            { datum: '2026-03-01', marke: 'Nike', einkaufspreis: 10 }, // ext_id fehlt
            { ext_id: 'ek-bad-date', datum: '31.02.2026', marke: 'Nike', einkaufspreis: 10 },
            { ext_id: 'ek-neg', datum: '2026-03-01', marke: 'Nike', einkaufspreis: -5 },
            { ext_id: 'ek-bad-ust', datum: '2026-03-01', marke: 'Nike', einkaufspreis: 10, ustSatz: 16 },
            { ext_id: 'ek-no-ust', datum: '2026-03-01', marke: 'Nike', einkaufspreis: 10 } // gueltig mit Hinweis
        ],
        verkaeufe: [
            { ext_id: 'vk-0', datum: '2026-03-02', verkaufspreis: 0 }
        ],
        ausgaben: [
            { ext_id: 'au-kat', datum: '2026-03-02', kategorie: 'Unbekannt', betrag: 10 },
            { ext_id: 'au-geschenk', datum: '2026-03-02', kategorie: 'Geschenke an Geschäftsfreunde', betrag: 20 },
            { ext_id: 'au-ust', datum: '2026-03-02', kategorie: 'Versand', betrag: 10, ustSatz: '16' },
            { ext_id: 'au-rc', datum: '2026-03-02', kategorie: 'software/abos', betrag: '19,99', ustSatz: 'rc' }
        ]
    };
    const erg = J.pruefen(doc, OPT());
    assert.strictEqual(erg.ok, true);
    assert.strictEqual(erg.zeilen.length, 2); // ek-no-ust + au-rc
    assert.strictEqual(erg.fehler.length, 8);
    assert.ok(erg.zeilen[0].hinweis && /USt-Satz fehlt/.test(erg.zeilen[0].hinweis));
    assert.strictEqual(erg.zeilen[1].expense.kategorie, 'Software/Abos');
    assert.strictEqual(erg.zeilen[1].expense.ustSatz, 'rc');
});

check('ext_id-Idempotenz und Dublettenschutz (Bestand + innerhalb derselben Datei)', () => {
    const store = fakeStore();
    const doc = J.beispielObjekt();
    const erg1 = J.pruefen(doc, OPT());
    const res1 = J.anlegen(erg1, store);
    assert.strictEqual(res1.gesamt, 3);

    // Zweiter Import derselben Datei -> alle 3 als Dublette erkannt, 0 angelegt
    const erg2 = J.pruefen(doc, OPT({
        purchases: store.getAllPurchasesRaw(),
        sales: store.getAllSalesRaw(),
        expenses: store.getAllExpensesRaw()
    }));
    assert.strictEqual(erg2.zeilen.length, 3);
    assert.ok(erg2.zeilen.every(z => z.dublette === true && z.importieren === false));
    const res2 = J.anlegen(erg2, store);
    assert.strictEqual(res2.gesamt, 0);

    // Doppelte ext_id innerhalb derselben Datei -> zweiter Eintrag ist Dublette
    const dupInFile = {
        schemaVersion: 1,
        ausgaben: [
            { ext_id: 'dup-1', datum: '2026-03-01', kategorie: 'Versand', betrag: 5 },
            { ext_id: 'dup-1', datum: '2026-03-01', kategorie: 'Versand', betrag: 5 }
        ]
    };
    const erg3 = J.pruefen(dupInFile, OPT());
    assert.strictEqual(erg3.zeilen[0].dublette, false);
    assert.strictEqual(erg3.zeilen[1].dublette, true);
    assert.strictEqual(erg3.zeilen[1].importieren, false);
});

check('Periodensperre: Datensaetze in festgeschriebenen Perioden werden uebersprungen', () => {
    const doc = J.beispielObjekt();
    const erg = J.pruefen(doc, OPT({ gesperrt: d => d.startsWith('2026-03') }));
    assert.strictEqual(erg.zeilen.length, 0);
    assert.strictEqual(erg.fehler.length, 3);
    assert.ok(erg.fehler.every(f => /Periode festgeschrieben/.test(f.grund)));
});

check('GoBD-Sicherheit: Kein automatisches Festschreiben, Storno oder Loeschen; Herkunft im quelle-Feld', () => {
    const store = fakeStore();
    const doc = {
        schemaVersion: 1,
        firma: 'Andere <script>alert(1)</script> Firma',
        quelle: 'mein-skript',
        einkaeufe: [{
            ext_id: 'gobd-ek-1',
            id: 'fremde-id',
            datum: '2026-04-01',
            marke: 'Adidas <script>alert(1)</script>',
            einkaufspreis: 50,
            ustSatz: 19,
            gesperrt: true,
            festgeschrieben: true,
            storniert: true,
            gegengebucht: true,
            status: 'storniert'
        }]
    };
    const erg = J.pruefen(doc, OPT());
    assert.ok(/Hinweis: Datei nennt Firma/.test(erg.firmaWarnung));
    const p = erg.zeilen[0].purchase;
    assert.strictEqual(p.id, undefined);
    assert.strictEqual(p.gesperrt, undefined);
    assert.strictEqual(p.festgeschrieben, undefined);
    assert.strictEqual(p.storniert, undefined);
    assert.strictEqual(p.gegengebucht, undefined);
    assert.strictEqual(p.status, 'verfuegbar');
    assert.deepStrictEqual(Object.assign({}, p.quelle), {
        art: 'import-json',
        schemaVersion: 1,
        ext_id: 'gobd-ek-1',
        quelle: 'mein-skript'
    });

    const html = J.vorschauHtml(erg);
    assert.ok(!/<script>/.test(html));
    assert.ok(/&lt;script&gt;/.test(html));

    J.anlegen(erg, store);
    assert.strictEqual(store.state.verboteneAufrufe.length, 0);
});

check('JSON-Export im schemaVersion-1-Format: stornierte entfallen, Re-Import erkennt alle als Dublette', () => {
    const store = fakeStore({
        purchases: [
            { id: 'p_1', datum: '2026-03-05', marke: 'Nike', beschreibung: 'Sneaker', einkaufspreis: 80, ustSatz: 0, quelle: { art: 'import-json', ext_id: 'ek-1' } },
            { id: 'p_2', datum: '2026-03-06', marke: 'Puma', beschreibung: 'Storniert', einkaufspreis: 30, storniert: true }
        ],
        sales: [
            { id: 's_1', datum: '2026-03-10', purchaseId: 'p_1', beschreibung: 'Sneaker', verkaufspreis: 140, verkaufsplattform: 'Vinted' }
        ],
        expenses: [
            { id: 'e_1', datum: '2026-03-07', kategorie: 'Versand', beschreibung: 'Paket', betrag: 5.99, ustSatz: 19 }
        ]
    });
    const exp = J.exportObjekt({
        firma: 'Muster Reselling',
        purchases: store.getAllPurchasesRaw(),
        sales: store.getAllSalesRaw(),
        expenses: store.getAllExpensesRaw()
    });
    assert.strictEqual(exp.schema, 'stackr-import');
    assert.strictEqual(exp.schemaVersion, 1);
    assert.strictEqual(exp.einkaeufe.length, 1);
    assert.strictEqual(exp.einkaeufe[0].ext_id, 'ek-1');
    assert.strictEqual(exp.verkaeufe.length, 1);
    assert.strictEqual(exp.verkaeufe[0].einkauf_ext_id, 'ek-1');
    assert.strictEqual(exp.ausgaben.length, 1);

    // Re-Import im selben Bestand -> gueltig, aber alle 3 als Dublette erkannt
    const reErg = J.pruefen(JSON.stringify(exp), OPT({
        purchases: store.getAllPurchasesRaw(),
        sales: store.getAllSalesRaw(),
        expenses: store.getAllExpensesRaw()
    }));
    assert.strictEqual(reErg.ok, true);
    assert.strictEqual(reErg.fehler.length, 0);
    assert.strictEqual(reErg.zeilen.length, 3);
    assert.ok(reErg.zeilen.every(z => z.dublette === true && z.importieren === false));
    assert.strictEqual(J.nichtImportiert(reErg).length, 3);
});

check('Vorschau listet neue Datensaetze auf, escaped und auf 50 Zeilen begrenzt', () => {
    const ausgaben = [];
    for (let i = 1; i <= 52; i++) ausgaben.push({ ext_id: 'v-' + i, datum: '2026-03-05', kategorie: 'Versand', beschreibung: i === 1 ? '<b>x</b>' : 'Porto ' + i, betrag: 1.5 });
    const html = J.vorschauHtml(J.pruefen({ schemaVersion: 1, ausgaben }, OPT()));
    assert.ok(html.includes('05.03.2026'));
    assert.ok(html.includes('1,50 €'));
    assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
    assert.ok(html.includes('title="v-1"'));
    assert.ok(html.includes('Porto 50') && !html.includes('Porto 51'));
    assert.ok(html.includes('und 2 weitere'));
});

if (fail > 0) {
    console.error('\n' + fail + ' Test(s) fehlgeschlagen');
    process.exit(1);
}
console.log('\nalle Tests gruen');
