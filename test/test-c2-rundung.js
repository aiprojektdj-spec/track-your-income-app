// C2: Geldbetraege & Rundung ueber RechnungSummen.r2
//   node test/test-c2-rundung.js
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');

let pass = 0;
function ok(name, cond) {
    assert(cond, 'FAIL: ' + name);
    pass++;
    console.log('✓ ' + name);
}

const { RechnungSummen, SteuerBerechnung, Vorsteuer, Afa, StornoVorgang, ShopifyBuchung } = ladeModule(
    ['js/rechnung-summen.js', 'js/steuer-berechnung.js', 'js/einkauf-ust.js', 'js/vorsteuer.js', 'js/afa.js', 'js/storno-vorgang.js', 'js/shopify-buchung.js'],
    {
        Store: {
            getSettings: () => ({ ustMode: 'regel' }),
            getPurchases: () => [],
            getExpenses: () => [],
            getSales: () => [{ id: 's1', _invoiceId: 'inv1', verkaufspreis: 100.10, storniert: false }],
            getRetouren: () => [{ saleId: 's1', erstattungBetrag: 33.37 }],
            getAfaAnlagen: () => []
        },
        Utils: { isInPeriod: () => true }
    }
);

// 1. RechnungSummen.r2 betragssymmetrisch
ok('r2(1.005) === 1.01', RechnungSummen.r2(1.005) === 1.01);
ok('r2(-1.005) === -1.01 (betragssymmetrisch)', RechnungSummen.r2(-1.005) === -1.01);
ok('ShopifyBuchung._r2(-1.005) === -1.01', ShopifyBuchung._r2(-1.005) === -1.01);

// 2. SteuerBerechnung.nettoAusBrutto: gerundet, netto + ust === brutto
const nb = SteuerBerechnung.nettoAusBrutto(100, 19);
ok('nettoAusBrutto(100, 19).netto === 84.03', nb.netto === 84.03);
ok('nettoAusBrutto(100, 19).ust === 15.97', nb.ust === 15.97);
ok('netto + ust === 100', nb.netto + nb.ust === 100);

// 3. StornoVorgang.bezahlt ohne Float-Drift (100.10 - 33.37 = 66.73)
const bz = StornoVorgang.bezahlt('inv1');
ok('StornoVorgang.bezahlt().offen === 66.73', bz.offen === 66.73);

// 4. Afa._r2 vorhanden und symmetrisch
ok('Afa._r2(-2.345) === -2.35', Afa._r2(-2.345) === -2.35);

// 5. Vorsteuer._r2 vorhanden und symmetrisch
ok('Vorsteuer._r2(-2.345) === -2.35', Vorsteuer._r2(-2.345) === -2.35);

console.log(`\n${pass} Checks bestanden.`);
