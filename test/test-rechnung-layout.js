// RechLayout.bauen: §19, Regelsteuer 7/19 %, §25a, Privatkunde ohne Adresse, leere Rechnung
//   node test/test-rechnung-layout.js
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');
const { RechLayout } = ladeModule(['js/rechnung-summen.js', 'rechnungen/js/rechnung-layout.js']);

let n = 0;
function ok(name, c) { assert(c, 'FAIL: ' + name); n++; console.log('✓ ' + name); }

const firma = { firmenname: 'Muster GmbH', adresse: 'Weg 1', plz: '10115', ort: 'Berlin', iban: 'DE02120300000000202051', ustMode: 'regel' };
const kunde = { firma: 'Kunde AG', strasse: 'Str 2', plz: '80331', ort: 'Muenchen', land: 'DE' };
const basis = { typ: 'rechnung', nummer: 'RE-1', datum: '2026-12-01', faelligkeit: '2026-12-15' };

// §19
let l = RechLayout.bauen(Object.assign({}, basis, { isKlein: true, positionen: [{ beschreibung: 'A', menge: 2, einzelpreis: 10, mwstSatz: 19 }] }), firma, kunde, {});
ok('§19 Hinweis', l.hinweise.some(h => h.includes('§19 UStG')));
ok('§19 keine USt-Zeilen', l.summen.steuerzeilen.length === 0 && !l.summen.zeigeSteuer);
ok('§19 Gesamt = Netto', l.summen.gesamt === 20 && l.positionen[0].steuerText === '');

// Regel 7 + 19
l = RechLayout.bauen(Object.assign({}, basis, { positionen: [
    { beschreibung: 'A', menge: 3, einzelpreis: 0.33, mwstSatz: 19 },
    { beschreibung: 'B', menge: 1, einzelpreis: 10.01, mwstSatz: 7 }] }), firma, kunde, { vorlage: 'modern' });
ok('zwei Steuerzeilen 7/19', l.summen.steuerzeilen.map(z => z.satz).join() === '7,19');
ok('Steuer 7% = 0,70', l.summen.steuerzeilen[0].betrag === 0.70);
ok('Steuer 19% = 0,19', l.summen.steuerzeilen[1].betrag === 0.19);
ok('Netto 11,00', l.summen.netto === 11);
ok('Brutto 11,89 cent-genau', l.summen.gesamt === 11.89);
ok('Vorlage durchgereicht', l.kopf.vorlage === 'modern');
ok('Betragstext deutsch', l.summen.gesamtText.indexOf('11,89') === 0);
ok('Regel: keine §19-Hinweise', l.hinweise.length === 0);

// §25a
l = RechLayout.bauen(Object.assign({}, basis, { positionen: [{ beschreibung: 'Jacke', menge: 1, einzelpreis: 50, mwstSatz: 19, differenzbesteuert: true, warenart: 'gebraucht' }] }), firma, kunde, {});
ok('§25a Hinweis', l.hinweise.some(h => h.includes('Gebrauchtgegenst')));
ok('§25a keine USt', l.summen.steuerzeilen.length === 0 && l.summen.gesamt === 50);
ok('§25a Zeilenmarker', l.positionen[0].steuerText === 'Diff. §25a');

// Privatkunde ohne Adresse
l = RechLayout.bauen(Object.assign({}, basis, { positionen: [{ beschreibung: 'X', menge: 1, einzelpreis: 5, mwstSatz: 19 }] }), firma, { name: 'Max Privat' }, {});
ok('Privatkunde ohne Adresse', l.empfaenger.name === 'Max Privat' && l.empfaenger.zeilen.length === 0);
l = RechLayout.bauen(basis, firma, null, {});
ok('kein Kunde', l.empfaenger.name === '' && Array.isArray(l.empfaenger.zeilen));

// ohne Positionen
l = RechLayout.bauen(basis, firma, kunde, {});
ok('ohne Positionen', l.positionen.length === 0 && l.summen.gesamt === 0 && l.summen.steuerzeilen.length === 0);
l = RechLayout.bauen({}, {}, null);
ok('leere Eingaben', !!l.kopf && Array.isArray(l.hinweise));

console.log(n + ' Tests bestanden');
