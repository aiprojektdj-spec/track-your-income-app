// Verkaufsimport Routen fuer Verbindungs-Codes (Plan Task 5, Nachtrag zu Task 3/4).
// POST /api/verkauf-verbindung und POST /api/verkauf-verbindung-widerruf mit gemockten Helfern.
// Keine echte Datenbank, kein Whop. Fehlschlag beendet den Lauf mit Exit-Code 1.
'use strict';

const path = require('path');

let pass = 0, total = 0, fail = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { fail++; console.error('✗ FAIL ' + name); }
}

const apiDir = path.join(__dirname, '..', 'api');
const USER = '11111111-1111-4111-8111-111111111111';
const FREMD = '99999999-9999-4999-8999-999999999999';
const KLARTEXT = 'stk_GEHEIM_testcode_0123456789';
const ID_EIGEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_FREMD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// ── Gemockte Helfer ──
let AUTH = { ok: true, userId: USER, pro: true };
let rateZaehler = 0;
let erzeugeAufrufe = [];
let widerrufAufrufe = [];
let erzeugeFehler = false;
let aktiv = { [ID_EIGEN]: USER, [ID_FREMD]: FREMD }; // Besitz der Codes
let logFehler = [];

function setzeMock(name, exporte) {
    const p = require.resolve(path.join(apiDir, name));
    require.cache[p] = { id: p, filename: p, loaded: true, exports: exporte };
}
setzeMock('_auth.js', { pruefe: async () => AUTH });
setzeMock('_sync-store.js', { rateHit: async () => ++rateZaehler });
setzeMock('_log.js', {
    logError: (scope, code, e) => { logFehler.push({ scope, code, msg: String(e && e.message) }); },
    logWarn:  () => {},
});
setzeMock('_cors.js', function setzeCors() {});
setzeMock('_verkauf-verbindung.js', {
    erzeugeCode: async (userId, quelle) => {
        erzeugeAufrufe.push({ userId, quelle });
        if (erzeugeFehler) throw new Error('INTERN_GEHEIM supabase-fehler');
        return { code: KLARTEXT, id: ID_EIGEN, angelegt_am: '2026-12-18T10:00:00+00:00' };
    },
    widerrufe: async (userId, id) => {
        widerrufAufrufe.push({ userId, id });
        if (aktiv[id] === userId) delete aktiv[id]; // nur eigene Codes
    },
    pruefeCode: async () => null,
});

// ── Gemockte Antwort ──
function resMock() {
    return {
        statusCode: 200, body: undefined, headers: {},
        setHeader(k, v) { this.headers[k] = v; },
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; },
        end() { return this; },
    };
}
async function rufe(route, req) {
    const handler = require(path.join(apiDir, route));
    const res = resMock();
    await handler(Object.assign({ headers: { authorization: 'Bearer whop-token' }, body: {} }, req), res);
    return res;
}
function zuruecksetzen() {
    AUTH = { ok: true, userId: USER, pro: true };
    rateZaehler = 0; erzeugeAufrufe = []; widerrufAufrufe = []; erzeugeFehler = false;
    aktiv = { [ID_EIGEN]: USER, [ID_FREMD]: FREMD };
}

const ERZEUGEN = 'verkauf-verbindung.js';
const WIDERRUF = 'verkauf-verbindung-widerruf.js';

(async () => {
    // ── Erzeugen: Methode und Anmeldung ──
    zuruecksetzen();
    let r = await rufe(ERZEUGEN, { method: 'GET', body: { quelle: 'extension' } });
    check('Erzeugen: GET -> 405', r.statusCode === 405 && erzeugeAufrufe.length === 0);

    zuruecksetzen();
    AUTH = { ok: false, status: 401, error: 'no_token' };
    r = await rufe(ERZEUGEN, { method: 'POST', body: { quelle: 'extension' } });
    check('Erzeugen ohne Anmeldung -> 401, kein Code erzeugt', r.statusCode === 401 && erzeugeAufrufe.length === 0);

    zuruecksetzen();
    AUTH = { ok: true, userId: USER, pro: false };
    r = await rufe(ERZEUGEN, { method: 'POST', body: { quelle: 'extension' } });
    check('Erzeugen ohne Pro -> 403 (Annahme)', r.statusCode === 403 && erzeugeAufrufe.length === 0);

    // ── Erzeugen: Quelle ──
    zuruecksetzen();
    r = await rufe(ERZEUGEN, { method: 'POST', body: { quelle: 'evil' } });
    check('Erzeugen: unbekannte Quelle -> 400', r.statusCode === 400 && erzeugeAufrufe.length === 0);

    zuruecksetzen();
    r = await rufe(ERZEUGEN, { method: 'POST', body: {} });
    check('Erzeugen: fehlende Quelle -> 400', r.statusCode === 400 && erzeugeAufrufe.length === 0);

    // ── Erzeugen: Erfolg, Klartext nur hier ──
    zuruecksetzen();
    r = await rufe(ERZEUGEN, { method: 'POST', body: { quelle: 'crosso' } });
    check('Erzeugen Erfolg -> 200', r.statusCode === 200);
    check('Erzeugen nutzt Anmelde-ID, nicht Body', erzeugeAufrufe[0] && erzeugeAufrufe[0].userId === USER && erzeugeAufrufe[0].quelle === 'crosso');
    check('Erzeugen Antwort enthaelt Klartext-Code', r.body && r.body.code === KLARTEXT);
    check('Erzeugen Antwort hat genau Code, ID, Quelle, Datum',
        r.body && Object.keys(r.body).sort().join(',') === 'angelegt_am,code,id,quelle' && r.body.quelle === 'crosso');
    check('Erzeugen Antwort ist nicht zwischenspeicherbar', r.headers['Cache-Control'] === 'no-store');

    // ── Erzeugen: Rate-Limit und Fehler ──
    zuruecksetzen();
    rateZaehler = 3; // naechster Treffer = 4 (Grenze 3 je Stunde, vom User entschieden)
    r = await rufe(ERZEUGEN, { method: 'POST', body: { quelle: 'extension' } });
    check('Erzeugen Rate-Limit -> 429 nach dem dritten Code (Grenze 3/Stunde)', r.statusCode === 429 && erzeugeAufrufe.length === 0);

    zuruecksetzen();
    erzeugeFehler = true;
    r = await rufe(ERZEUGEN, { method: 'POST', body: { quelle: 'extension' } });
    check('Erzeugen Serverfehler -> 503', r.statusCode === 503);
    check('Erzeugen Fehler ohne Interna', !JSON.stringify(r.body).includes('INTERN_GEHEIM') && !JSON.stringify(r.body).includes('supabase'));

    // ── Widerruf ──
    zuruecksetzen();
    r = await rufe(WIDERRUF, { method: 'GET', body: { id: ID_EIGEN } });
    check('Widerruf: GET -> 405', r.statusCode === 405 && widerrufAufrufe.length === 0);

    zuruecksetzen();
    AUTH = { ok: false, status: 401, error: 'no_token' };
    r = await rufe(WIDERRUF, { method: 'POST', body: { id: ID_EIGEN } });
    check('Widerruf ohne Anmeldung -> 401', r.statusCode === 401 && widerrufAufrufe.length === 0);

    zuruecksetzen();
    r = await rufe(WIDERRUF, { method: 'POST', body: { id: ID_EIGEN } });
    check('Widerruf eigener Code -> 200 ok', r.statusCode === 200 && r.body && r.body.ok === true);
    check('Widerruf nutzt Anmelde-ID', widerrufAufrufe[0] && widerrufAufrufe[0].userId === USER && widerrufAufrufe[0].id === ID_EIGEN);
    check('Widerruf eigener Code wirkt (Besitz entfernt)', aktiv[ID_EIGEN] === undefined);

    // Fremde Person widerruft einen Code, der ihr nicht gehoert: nichts aendert sich
    zuruecksetzen();
    AUTH = { ok: true, userId: FREMD, pro: true };
    r = await rufe(WIDERRUF, { method: 'POST', body: { id: ID_EIGEN } });
    check('Widerruf fremder Code: Route ohne Fehler', r.statusCode === 200);
    check('Widerruf fremder Code: Code bleibt bestehen', aktiv[ID_EIGEN] === USER);

    // Fremde user_id im Body wird ignoriert
    zuruecksetzen();
    r = await rufe(WIDERRUF, { method: 'POST', body: { id: ID_EIGEN, user_id: FREMD } });
    check('Widerruf: user_id aus Body wird ignoriert', widerrufAufrufe[0] && widerrufAufrufe[0].userId === USER);

    zuruecksetzen();
    r = await rufe(WIDERRUF, { method: 'POST', body: { id: "x'; drop table verkauf_verbindungen;--" } });
    check('Widerruf: ungueltige ID -> 400, kein Aufruf', r.statusCode === 400 && widerrufAufrufe.length === 0);

    zuruecksetzen();
    r = await rufe(WIDERRUF, { method: 'POST', body: {} });
    check('Widerruf: fehlende ID -> 400', r.statusCode === 400);

    zuruecksetzen();
    r = await rufe(WIDERRUF, { method: 'POST', body: { id: ID_EIGEN } });
    check('Widerruf-Antwort enthaelt keinen Klartext-Code', !JSON.stringify(r.body).includes('stk_'));

    // Klartext erscheint in der Erzeugungsantwort, nie in Widerruf-Antwort
    zuruecksetzen();
    const e = await rufe(ERZEUGEN, { method: 'POST', body: { quelle: 'extension' } });
    check('Klartext erscheint in der Erzeugungsantwort', JSON.stringify(e.body).includes(KLARTEXT));

    zuruecksetzen();
    erzeugeFehler = false;
    const w = await rufe(WIDERRUF, { method: 'POST', body: { id: ID_EIGEN } });
    check('Klartext nie in Widerruf-Antwort', !JSON.stringify(w.body).includes(KLARTEXT));

    console.log(`\n${pass}/${total} bestanden`);
    if (fail > 0) { console.error(`${fail} fehlgeschlagen`); process.exit(1); }
})().catch((e) => { console.error('✗ FAIL unerwartet: ' + e.stack); process.exit(1); });
