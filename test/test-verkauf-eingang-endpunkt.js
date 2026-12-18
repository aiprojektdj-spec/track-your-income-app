// Verkaufsimport Endpunkt POST /api/verkauf-eingang (Plan Task 4).
// Gemockter req/res; Verbindungs-Code, Datenbank und Rate-Limit-Speicher sind gemockt.
// Fehlschlag beendet den Lauf mit Exit-Code 1.
'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

let pass = 0, total = 0, fail = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { fail++; console.error('✗ FAIL ' + name); }
}

const apiDir = path.join(__dirname, '..', 'api');

// ── Gemockte Helfer, vor dem Laden des Endpunkts in den require-Cache legen ──
const KLARTEXT = 'stk_GEHEIM_testcode_0123456789';
const USER = '11111111-1111-4111-8111-111111111111';
const CODES = { [KLARTEXT]: { userId: USER, quelle: 'extension', id: 'verb-1' } };

let pruefAufrufe = [];
let rpcAufrufe = [];
let rpcRueckgabe = null;      // null = Anzahl der übergebenen Datensätze
let zaehler = new Map();
let logFehler = [];

function setzeMock(name, exporte) {
    const p = require.resolve(path.join(apiDir, name));
    require.cache[p] = { id: p, filename: p, loaded: true, exports: exporte };
}

setzeMock('_verkauf-verbindung.js', {
    pruefeCode: async (code) => { pruefAufrufe.push(code); return CODES[code] || null; },
    erzeugeCode: async () => { throw new Error('nicht im Test'); },
    widerrufe: async () => {},
});
setzeMock('_db.js', {
    isConfigured: () => true,
    serviceKey: () => 'sb_secret_testschluessel',
    authHeaders: (k) => ({ apikey: k }),
    rpc: async (name, args) => {
        rpcAufrufe.push({ name, args });
        if (rpcRueckgabe !== null) return rpcRueckgabe;
        return args.p_datensaetze.length;
    },
});
setzeMock('_sync-store.js', {
    configProblem: () => null,
    rateHit: async (key) => {
        const n = (zaehler.get(key) || 0) + 1;
        zaehler.set(key, n);
        return n;
    },
});
setzeMock('_log.js', {
    logError: (scope, code, e) => { logFehler.push({ scope, code, msg: String(e && e.message) }); },
    logWarn: (scope, code, e) => { logFehler.push({ scope, code, msg: String(e && e.message) }); },
});

// ── Req/Res-Attrappen ────────────────────────────────────────────────────────
function mkRes() {
    const r = { code: 200, headers: {}, body: undefined, ended: false };
    r.setHeader = (k, v) => { r.headers[k] = v; return r; };
    r.status = (c) => { r.code = c; return r; };
    r.json = (o) => { r.body = o; return r; };
    r.end = () => { r.ended = true; return r; };
    return r;
}
function mkReq(opts) {
    opts = opts || {};
    return {
        method: opts.method || 'POST',
        headers: Object.assign({ origin: 'https://getstackr.de' }, opts.headers || {}),
        body: opts.body,
    };
}
function mitCode(code) { return { authorization: 'Bearer ' + code }; }

function gueltigeLieferung(extra) {
    return Object.assign({
        version: 1,
        quelle: 'extension',
        datensaetze: [{
            art: 'verkauf', plattform: 'vinted', externeId: 'T-1', status: 'abgeschlossen',
            datum: '24.11.2026', titel: 'Jacke', preis: '45,00', gebuehr: '2,50', waehrung: 'EUR',
        }],
    }, extra || {});
}

function reset() {
    pruefAufrufe = []; rpcAufrufe = []; rpcRueckgabe = null; zaehler = new Map(); logFehler = [];
}

async function main() {
    // Endpunkt-Datei muss existieren; sonst laeuft der Rest ins Leere.
    const ziel = path.join(apiDir, 'verkauf-eingang.js');
    check('Endpunkt api/verkauf-eingang.js vorhanden', fs.existsSync(ziel));
    if (!fs.existsSync(ziel)) {
        console.log('');
        console.log(`${pass}/${total} Pruefungen bestanden, ${fail} fehlgeschlagen`);
        process.exit(1);
    }
    const h = require(ziel);

    // 1) 401 ohne Code: keine DB-Abfrage, keine Speicherung
    reset();
    let r = mkRes();
    await h(mkReq({ headers: {} }), r);
    check('401 ohne Authorization-Header', r.code === 401);
    check('401 ohne Code: keine Speicherung', rpcAufrufe.length === 0);

    // 2) 401 mit falschem Code
    reset();
    r = mkRes();
    await h(mkReq({ headers: mitCode('stk_falsch_0000') , }), r);
    check('401 bei falschem Code', r.code === 401);
    check('401 bei falschem Code: keine Speicherung', rpcAufrufe.length === 0);
    check('401-Antwort enthaelt keinen Code', !JSON.stringify(r.body || {}).includes('stk_'));

    // 3) Methode
    reset();
    r = mkRes();
    await h(mkReq({ method: 'GET', headers: mitCode(KLARTEXT) }), r);
    check('405 bei GET', r.code === 405);

    // 4) 413 ueber Limit (256 KB)
    reset();
    r = mkRes();
    const gross = 'x'.repeat(300 * 1024);
    await h(mkReq({ headers: mitCode(KLARTEXT), body: gross }), r);
    check('413 ueber 256 KB', r.code === 413);
    check('413: keine Speicherung', rpcAufrufe.length === 0);

    // 5) 400 bei Strukturfehler mit Feldliste
    reset();
    r = mkRes();
    await h(mkReq({ headers: mitCode(KLARTEXT), body: { version: 2, datensaetze: [] } }), r);
    check('400 bei version 2', r.code === 400);
    check('400 nennt Fehlerliste', r.body && Array.isArray(r.body.fehler) && r.body.fehler.length > 0);
    check('400: keine Speicherung', rpcAufrufe.length === 0);

    // 6) 200 bei gueltigem Code, Teilfehler gemeldet, Quelle gesetzt
    reset();
    r = mkRes();
    const lief = gueltigeLieferung();
    lief.datensaetze.push({ art: 'verkauf', plattform: 'vinted', externeId: 'T-2', status: 'offen', datum: '2026-11-25', preis: 0, waehrung: 'EUR' });
    await h(mkReq({ headers: mitCode(KLARTEXT), body: lief }), r);
    check('200 bei gueltigem Code', r.code === 200);
    check('200: angenommen = 1', r.body && r.body.angenommen === 1);
    check('200: neu = 1', r.body && r.body.neu === 1);
    check('200: abgelehnt mit index 1', r.body && r.body.abgelehnt.length === 1 && r.body.abgelehnt[0].index === 1);
    check('RPC mit user_id aus Code', rpcAufrufe.length === 1 && rpcAufrufe[0].name === 'sync_verkauf_eingang_speichern' && rpcAufrufe[0].args.p_user_id === USER);
    check('Quelle je Datensatz aus Code', rpcAufrufe[0] && rpcAufrufe[0].args.p_datensaetze[0].quelle === 'extension');
    check('Antwort enthaelt keinen Klartext-Code', !JSON.stringify(r.body).includes(KLARTEXT));
    check('Log enthaelt keinen Klartext-Code', !JSON.stringify(logFehler).includes(KLARTEXT));

    // 7) Titel mit <script> unveraendert gespeichert
    reset();
    r = mkRes();
    const xss = '<script>alert(1)</script>';
    await h(mkReq({ headers: mitCode(KLARTEXT), body: gueltigeLieferung({ datensaetze: [{ art: 'verkauf', plattform: 'vinted', externeId: 'T-3', status: 'abgeschlossen', datum: '2026-11-24', titel: xss, preis: 10, waehrung: 'EUR' }] }) }), r);
    check('Titel mit <script> wird unveraendert gespeichert', rpcAufrufe[0] && rpcAufrufe[0].args.p_datensaetze[0].titel === xss);

    // 8) 429 nach 60 Anfragen je Code
    reset();
    let letzte = null;
    for (let i = 0; i < 61; i++) {
        letzte = mkRes();
        await h(mkReq({ headers: mitCode(KLARTEXT), body: gueltigeLieferung() }), letzte);
    }
    check('429 nach 60 Anfragen', letzte.code === 429);
    const schluessel = [...zaehler.keys()];
    check('Rate-Limit-Schluessel enthaelt nicht den Klartext-Code', schluessel.length > 0 && schluessel.every(k => !k.includes(KLARTEXT) && !k.includes('stk_')));
    check('Ersten 60 Anfragen durchgelassen', rpcAufrufe.length === 60);

    // 9) CORS: fremde Origin bekommt nie ihre eigene Adresse zurueck
    reset();
    r = mkRes();
    await h(mkReq({ headers: Object.assign({ origin: 'https://evil.example' }, mitCode(KLARTEXT)), body: gueltigeLieferung() }), r);
    check('CORS: fremde Origin nicht gespiegelt', r.headers['Access-Control-Allow-Origin'] !== 'https://evil.example');

    console.log('');
    console.log(`${pass}/${total} Pruefungen bestanden` + (fail ? `, ${fail} fehlgeschlagen` : ''));
    process.exit(fail ? 1 : 0);
}

// vercel.json: Route mit eigener CSP, globale CSP unveraendert (Regel 8)
function pruefeVercel() {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
    const eintraege = v.headers || [];
    const route = eintraege.find(e => e.source === '/api/verkauf-eingang');
    check('vercel.json: Route /api/verkauf-eingang mit Header-Eintrag', !!route);
    check('vercel.json: Route hat eigene CSP', !!route && route.headers.some(h => h.key === 'Content-Security-Policy'));
    const global = eintraege.find(e => e.source === '/(.*)');
    check('vercel.json: globaler Block ohne CSP', !!global && !global.headers.some(h => h.key === 'Content-Security-Policy'));
}

pruefeVercel();
main().catch(e => { console.error('✗ FAIL Lauf abgebrochen: ' + e.message); process.exit(1); });
