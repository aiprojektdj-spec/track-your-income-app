// UX Server-Modus: Meldungen in Alltagssprache (js/server-meldungen.js)  node test/test-server-meldungen.js
// Prüft: R7-Ablehnungen (sqlerrm-Texte aus den Triggern) werden übersetzt, HTTP-Fehler aus
// api/data.js bekommen einen ganzen Satz, Netzfehler und Umzugsfehler sind verständlich.
// =============================================================================
'use strict';
const assert = require('assert');
const M = require('../js/server-meldungen.js');

const ok = (name) => console.log('✓ ' + name);

// 1. Ablehnungen: jeder Trigger-Text wird übersetzt, kein GoBD-Rohtext, kein Leerstring
const faelle = [
    ['GoBD: Datensatz gesperrt (festgeschriebene Periode)', /abgeschlossen \(festgeschrieben\)/],
    ['GoBD: Rechnung gesperrt (storniert)', /storniert/],
    ['GoBD: Rechnung gesperrt (gegengebucht)', /gegengebucht/],
    ['Abgangsdatum liegt in festgeschriebener Periode', /abgeschlossen/],
    ['Artikel ist bereits verkauft', /bereits verkauft/],
    ['Einkauf ist mit einem aktiven Verkauf verknuepft', /aktiven Verkauf/],
    ['Erstattung ueber dem noch nicht erstatteten Verkaufsbetrag', /Erstattung/],
    ['', /Der Server hat diese Änderung nicht übernommen/],
];
for (const [grund, muster] of faelle) {
    const t = M.ablehnung(grund);
    assert.ok(muster.test(t), 'Ablehnung „' + grund + '“ → ' + t);
    assert.ok(!/GoBD: |sqlerrm|SR00/.test(t), 'kein Rohtext: ' + t);
}
ok('Ablehnungen aus den Triggern in Alltagssprache');

// 2. HTTP-Fehler aus api/data.js
assert.match(M.http(403, { error: 'kein_zugriff' }), /keine Schreibberechtigung/);
assert.match(M.http(403, {}), /keine Schreibberechtigung/);
assert.match(M.http(403, { error: 'pro_required' }), /Pro-Tarif/);
assert.match(M.http(429, { error: 'rate_limited' }), /zu viele Anfragen/);
assert.match(M.http(502, { error: 'db_fehler' }), /nicht erreichbar.*automatisch/);
assert.match(M.http(0, {}), /nicht erreichbar/);
assert.match(M.http(413, {}), /zu groß/);
assert.match(M.http(401, {}), /Anmeldung/);
assert.match(M.http(418, {}), /Unerwarteter Serverfehler/);
for (const s of [403, 429, 502, 0, 413, 401, 418]) assert.ok(!/HTTP|\d{3}/.test(M.http(s, {})), 'kein Statuscode im Text: ' + s);
ok('HTTP-Fehler ohne Statuscode-Jargon');

// 3. Nummern: Nomen + Grund + „Nichts wurde gespeichert“
const n = M.nummer('Rechnungsnummer', 403, { error: 'kein_zugriff' });
assert.match(n, /^Rechnungsnummer konnte nicht vergeben werden\./);
assert.match(n, /Nichts wurde gespeichert/);
assert.ok(!/HTTP/.test(n));
ok('Nummernfehler mit Nichts-gespeichert-Hinweis');

// 4. Netzfehler (fetch wirft) und Umzugsausnahme
assert.ok(M.istNetzFehler(new Error('Failed to fetch')));
assert.ok(M.istNetzFehler(new TypeError('NetworkError when attempting to fetch resource.')));
assert.ok(!M.istNetzFehler(new Error('kaputt')));
assert.match(M.umzugAusnahme(new TypeError('Failed to fetch')), /Verbindung ist unterbrochen/);
assert.match(M.umzugAusnahme(new Error('xyz')), /Unerwarteter Fehler beim Umzug/);
assert.ok(!/Failed to fetch/.test(M.umzugAusnahme(new TypeError('Failed to fetch'))));
ok('Netzabbruch und Umzugsausnahme auf Deutsch');

// 5. Prüfsumme: kein Hash im Satz, Umzug nicht abgeschlossen, Daten unverändert
const p = M.pruefsummeAbweichung();
assert.ok(!/[0-9a-f]{12}/.test(p));
assert.match(p, /deine Daten auf diesem Gerät sind unverändert/);
ok('Prüfsummen-Abweichung ohne Hashes');

// 6. Konflikt nennt den Eintrag und sagt, dass die Änderung als Entwurf gesichert ist
assert.match(M.konflikt('Rechnung RE-2026-001'), /„Rechnung RE-2026-001“.*als Entwurf gesichert/);
assert.match(M.konflikt(''), /„ein Eintrag“/);
ok('Konflikttext mit Entwurf-Hinweis');

console.log('Alle Meldungs-Tests grün.');
