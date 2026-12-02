// A4 #7: Privatbuchungen._calcSummen(year)
//   node test/test-privatbuchungen.js
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');

let pass = 0;
function ok(name, cond) {
    assert(cond, 'FAIL: ' + name);
    pass++;
    console.log('✓ ' + name);
}

const buchungen = [
    { id: '1', datum: '2026-02-10', typ: 'entnahme', betrag: 1200.50 },
    { id: '2', datum: '2026-04-15', typ: 'entnahme', betrag: 300.25 },
    { id: '3', datum: '2026-05-01', typ: 'einlage', betrag: 500.00 },
    { id: '4', datum: '2026-06-01', typ: 'entnahme', betrag: 9999, storniert: true },
    { id: '5', datum: '2025-12-31', typ: 'entnahme', betrag: 800 }
];

const { Privatbuchungen } = ladeModule(['js/rechnung-summen.js', 'js/privatbuchungen.js'], {
    Store: { getPrivatbuchungen: () => buchungen },
    Euer: { _berechne: (y) => ({ gewinn: y === 2026 ? 1000 : -500 }) }
});

const s26 = Privatbuchungen._calcSummen(2026);
ok('entnahmen 2026 ohne storniert/Vorjahr = 1500.75', s26.entnahmen === 1500.75);
ok('einlagen 2026 = 500.00', s26.einlagen === 500);
ok('saldo 2026 = -1000.75', s26.saldo === -1000.75);
ok('gewinn 2026 = 1000', s26.gewinn === 1000);
ok('ueberentnahme 2026 = true (1500.75 > 1000)', s26.ueberentnahme === true);

const s25 = Privatbuchungen._calcSummen(2025);
ok('entnahmen 2025 = 800', s25.entnahmen === 800);
ok('bei Verlust kein Ueberentnahme-Hinweis (gewinn <= 0)', s25.ueberentnahme === false);

console.log(`\n${pass} Checks bestanden.`);
