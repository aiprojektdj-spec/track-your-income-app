// node test/test-rechnung-nummer.js — Nummernformat (RechNummer)
'use strict';
const assert = require('assert');
const fs = require('fs');
const { ladeModule } = require('./_lade-module');

let u = {};
const Store = { getRechUnternehmen: () => JSON.parse(JSON.stringify(u)), saveRechUnternehmen: (o) => { u = JSON.parse(JSON.stringify(o)); } };
const { RechNummer: R } = ladeModule(['rechnungen/js/rechnung-nummer.js'], { Store });
const heute = new Date().toLocaleDateString('sv-SE');
const plus = (t) => { const d = new Date(); d.setDate(d.getDate() + t); return d.toLocaleDateString('sv-SE'); };

// Standard = heutige Nummern (Store: RE/AN/GU 3 Stellen, SR 4 Stellen)
const std = R.einstellungFuer(heute);
assert.strictEqual(R.format('rechnung', 2026, 1, std), 'RE-2026-001');
assert.strictEqual(R.format('angebot', 2026, 12, std), 'AN-2026-012');
assert.strictEqual(R.format('gutschrift', 2027, 7, std), 'GU-2027-007');
assert.strictEqual(R.format('stornorechnung', 2026, 3, std), 'SR-2026-0003');
assert.strictEqual(R.format('rechnung', 2026, 1234, std), 'RE-2026-1234', 'laengere Zahlen nicht abgeschnitten');
assert.strictEqual(R.format('rechnung', 2027, 1, std), 'RE-2027-001', 'Jahreswechsel');

// Ungueltige Muster
for (const m of ['', 'RE-{JJJJ}', '{TYP}-{LFD:3}{LFD:3}', '{LFD:3}', '{TYP}/{LFD:3}', '{TYP}\\{LFD:3}',
    '<b>{TYP}</b>{LFD:3}', '{TYP}-{LFD:0}', '{TYP}-{XYZ}-{LFD:3}', '{TYP}"{LFD:3}', 'x'.repeat(41) + '{TYP}{LFD:3}', '{TYP}-{JJJJ}{JJJJ}{LFD:3}']) {
    assert.ok(R.pruefeMuster(m), 'muss abgelehnt werden: ' + m);
    assert.strictEqual(R.wechseln(m, plus(1)).ok, false);
}
assert.deepStrictEqual(u, {}, 'abgelehnte Wechsel speichern nichts');
assert.strictEqual(R.wechseln('{TYP}-{LFD:3}', 'morgen').ok, false, 'Stichtag ungueltig');
assert.strictEqual(R.wechseln('{TYP}-{LFD:3}', plus(-1)).ok, false, 'Stichtag in der Vergangenheit');

// Zaehler lueckenlos ueber den Wechsel (Wechsel mitten im Jahr, Stichtag heute)
const vergeben = ['RE-2026-001', 'RE-2026-002', 'RE-2026-003'];
assert.strictEqual(R.wechseln('{TYP}-{LFD:3}-{JJJJ}', heute).ok, true);
assert.strictEqual(R.wechseln('{TYP}-{LFD:3}', plus(5)).ok, false, 'zweiter Wechsel abgelehnt');
assert.strictEqual(u.nummernformat.muster, '{TYP}-{LFD:3}-{JJJJ}', 'erster Wechsel bleibt');
const neu = R.einstellungFuer(heute);
const n4 = R.format('rechnung', 2026, 4, neu);
assert.strictEqual(n4, 'RE-004-2026');
assert.ok(!vergeben.includes(n4));
assert.strictEqual(R.nummer('rechnung', 2026, 5), 'RE-005-2026', 'Store-Haken nutzt neues Muster');

// Stichtag in der Zukunft: davor altes Muster, ab Stichtag neues; Bestandsnummern bleiben
u = {};
const ab = plus(10);
assert.strictEqual(R.wechseln('{TYP}{JJJJ}{LFD:5}', ab).ok, true);
assert.strictEqual(R.nummer('rechnung', 2026, 4), 'RE-2026-004', 'heute (vor Stichtag) altes Muster');
assert.strictEqual(R.einstellungFuer(plus(9)).muster, null);
assert.strictEqual(R.einstellungFuer(ab).muster, '{TYP}{JJJJ}{LFD:5}');
assert.strictEqual(R.format('angebot', 2026, 4, R.einstellungFuer(ab)), 'AN202600004');
assert.strictEqual(R.format('stornorechnung', 2026, 1, R.einstellungFuer(plus(11))), 'SR202600001');
assert.strictEqual(R.wechseln('{TYP}-{LFD:3}', plus(20)).ok, false, 'zweiter Wechsel abgelehnt');

// Store-Haken vorhanden (4 Stellen) und Standardfall ohne Modul unveraendert
const src = fs.readFileSync(__dirname + '/../js/store.js', 'utf8');
assert.strictEqual((src.match(/RechNummer\.nummer\(/g) || []).length, 4);
console.log('test-rechnung-nummer: OK');
