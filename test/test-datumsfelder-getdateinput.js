// Datumsfelder (type="date") muessen ueber Utils.getDateInputValue gelesen werden, sonst
// umgehen sie parseDateInput (zweistellige Jahre, 31.02., Jahre vor 1900) und das
// Text-Ersatzfeld liefert "TT.MM.JJJJ" statt ISO. Quelltext-Scan ueber js/*.js.
// Filterfelder (von/bis) speichern nichts und stehen in AUSNAHMEN.
'use strict';
const fs = require('fs');
const path = require('path');

const AUSNAHMEN = new Set([
    'expFilterVon', 'expFilterBis', 'filterVon', 'filterBis', 'euerCustomStart', 'euerCustomEnd',
    'lagerHfVon', 'lagerHfBis', 'auditFilterVon', 'auditFilterBis', 'srBookingFrom', 'srBookingTo',
    'statStart', 'statEnd',
]);

const dir = path.join(__dirname, '..', 'js');
const dateien = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);

const ids = new Set();
for (const [, src] of dateien) {
    for (const m of src.matchAll(/<input[^>]*type=["']date["'][^>]*>/g)) {
        const id = /id=["']([A-Za-z0-9_]+)/.exec(m[0]);
        if (id && !AUSNAHMEN.has(id[1])) ids.add(id[1]);
    }
}

let fehler = 0;
for (const [f, src] of dateien) {
    src.split('\n').forEach((zeile, i) => {
        for (const id of ids) {
            const re = new RegExp(String.raw`getElementById\(\s*['"]${id}['"][^)]*\)\s*(\|\|\s*\{\}\s*\))?\??\.value(?!\s*=[^=])`);
            if (re.test(zeile)) { console.error(`✗ FAIL ${f}:${i + 1} liest ${id} direkt ueber .value`); fehler++; }
        }
    });
}
if (ids.size < 20) { console.error('✗ FAIL zu wenige Datumsfelder gefunden: ' + ids.size); fehler++; }
if (fehler) process.exitCode = 1;
else console.log(`✓ ${ids.size} Datumsfelder, kein direkter .value-Lesezugriff`);
