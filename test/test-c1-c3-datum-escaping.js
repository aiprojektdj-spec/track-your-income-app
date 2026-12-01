// C1 (Datumsfallen) & C3 (innerHTML-Escaping fuer belegFoto)
//   node test/test-c1-c3-datum-escaping.js
'use strict';
process.env.TZ = 'Europe/Berlin';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ladeModule } = require('./_lade-module');

let pass = 0;
function ok(name, cond) {
    assert(cond, 'FAIL: ' + name);
    pass++;
    console.log('✓ ' + name);
}

const { Utils } = ladeModule(['js/utils.js'], { document: undefined });

// ── C1.1: Steuertermine heute / morgen / gestern in Europe/Berlin ─────────────
const stSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'steuertermine.js'), 'utf8');
const stFn = new Function('Store', 'Utils', stSrc + '; return Steuertermine;');
const Steuertermine = stFn(
    { getSettings: () => ({}), get: () => null, getSteuertermine: () => [], getSales: () => [] },
    Utils
);

const now = new Date();
now.setHours(0, 0, 0, 0);
const fmtISO = (d) => d.toLocaleDateString('sv-SE');
const heuteISO = fmtISO(now);
const morgen = new Date(now); morgen.setDate(morgen.getDate() + 1);
const morgenISO = fmtISO(morgen);
const gestern = new Date(now); gestern.setDate(gestern.getDate() - 1);
const gesternISO = fmtISO(gestern);

ok('Steuertermine._diffLabel(heute) === "Heute!"', Steuertermine._diffLabel(heuteISO) === 'Heute!');
ok('Steuertermine._ampelColor(heute) === "warning"', Steuertermine._ampelColor(heuteISO) === 'warning');
ok('Steuertermine._diffLabel(morgen) === "Morgen!"', Steuertermine._diffLabel(morgenISO) === 'Morgen!');
ok('Steuertermine._diffLabel(gestern) === "1 Tage überfällig"', Steuertermine._diffLabel(gesternISO) === '1 Tage überfällig');
ok('Steuertermine._ampelColor(gestern) === "danger"', Steuertermine._ampelColor(gesternISO) === 'danger');

// ── C1.2: Utils.parseLocalDate, isInPeriod, formatDate, Afa ──────────────────
const dLoc = Utils.parseLocalDate('2026-12-01');
ok('parseLocalDate liefert lokale Mitternacht', dLoc.getFullYear() === 2026 && dLoc.getMonth() === 11 && dLoc.getDate() === 1 && dLoc.getHours() === 0);
ok('parseLocalDate lehnt 2026-02-31 ab', Number.isNaN(Utils.parseLocalDate('2026-02-31').getTime()));
ok('isInPeriod Startgrenze inklusiv', Utils.isInPeriod('2026-12-01', '2026-12-01', '2026-12-31') === true);
ok('isInPeriod Endgrenze inklusiv', Utils.isInPeriod('2026-12-31', '2026-12-01', '2026-12-31') === true);
ok('isInPeriod vor Start ausgeschlossen', Utils.isInPeriod('2026-11-30', '2026-12-01', '2026-12-31') === false);
ok('formatDate 2026-01-05 -> 05.01.2026', Utils.formatDate('2026-01-05') === '05.01.2026');

const { Afa } = ladeModule(['js/afa.js'], { Store: { getAfaAnlagen: () => [] }, Utils });
ok('Afa._parseLocal liefert lokales Jahr 2026', Afa._parseLocal('2026-01-01').getFullYear() === 2026 && Afa._parseLocal('2026-01-01').getHours() === 0);

// ── C3: Utils.safeImageDataUrl & statische Absicherung ───────────────────────
ok('safeImageDataUrl akzeptiert PNG data-URL', Utils.safeImageDataUrl('data:image/png;base64,iVBORw0KGgo=') === 'data:image/png;base64,iVBORw0KGgo=');
ok('safeImageDataUrl akzeptiert JPEG data-URL', Utils.safeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ') === 'data:image/jpeg;base64,/9j/4AAQ');
ok('safeImageDataUrl blockiert Attribut-Ausbruch', Utils.safeImageDataUrl('" onerror="alert(1)') === '');
ok('safeImageDataUrl blockiert Payload nach base64', Utils.safeImageDataUrl('data:image/png;base64,abc" onclick="alert(1)') === '');
ok('safeImageDataUrl blockiert javascript:-URI', Utils.safeImageDataUrl('javascript:alert(1)') === '');
ok('safeImageDataUrl blockiert externe URL', Utils.safeImageDataUrl('https://evil.example/a.png') === '');
ok('safeImageDataUrl blockiert data:text/html', Utils.safeImageDataUrl('data:text/html;base64,PHNjcmlwdD4=') === '');

for (const file of ['js/ausgaben.js', 'js/buchungen.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    ok(file + ' nutzt safeImageDataUrl + escapeHtml fuer belegFoto', src.includes('Utils.safeImageDataUrl(') && src.includes('Utils.escapeHtml(safeFoto)'));
}

console.log(`\n${pass} Checks bestanden.`);
