// Verkaufsimport Verbindungs-Codes (Plan Task 3): erzeugen, hashen, pruefen, widerrufen.
// Gegen einen gemockten fetch (PostgREST-Tabelle verkauf_verbindungen). Keine echte Datenbank.
// Fehlschlag beendet den Lauf mit Exit-Code 1.
'use strict';

const crypto = require('crypto');

let pass = 0, total = 0, fail = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { fail++; console.error('✗ FAIL ' + name); }
}

// Muss vor dem require stehen: _db.js liest die Env beim Aufruf, der Key muss das Format bestehen.
process.env.SUPABASE_URL = 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_testschluessel';

// ── Gemockte Tabelle + fetch ─────────────────────────────────────────────────
let zeilen = [];
let aufrufe = [];

function antwort(status, obj) {
    const text = obj === undefined ? '' : JSON.stringify(obj);
    return { ok: status < 300, status, text: async () => text, json: async () => obj };
}

function passt(zeile, k, v) {
    if (v === 'is.null') return zeile[k] == null;
    const m = /^eq\.(.*)$/.exec(v);
    if (!m) return true;
    return String(zeile[k] == null ? '' : zeile[k]) === m[1];
}

global.fetch = async function (url, opts) {
    opts = opts || {};
    const u = new URL(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    aufrufe.push({ method: opts.method || 'GET', pfad: u.pathname, query: u.search, body, headers: opts.headers || {} });
    if (u.pathname !== '/rest/v1/verkauf_verbindungen') return antwort(404);

    const filter = [...u.searchParams.entries()].filter(([k]) => k !== 'select');
    const treffer = zeilen.filter(z => filter.every(([k, v]) => passt(z, k, v)));
    const method = opts.method || 'GET';

    if (method === 'GET') return antwort(200, treffer.map(z => ({ ...z })));
    if (method === 'POST') {
        const neu = { id: crypto.randomUUID(), widerrufen_am: null, zuletzt_genutzt_am: null, ...body };
        zeilen.push(neu);
        return antwort(201, [neu]);
    }
    if (method === 'PATCH') {
        treffer.forEach(z => Object.assign(z, body));
        return antwort(204);
    }
    return antwort(405);
};

const verbindung = require('../api/_verkauf-verbindung.js');
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB   = '22222222-2222-4222-8222-222222222222';
const sha256 = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function reset() { zeilen = []; aufrufe = []; }

(async () => {
    // a) Nur der Hash wird gespeichert, der Klartext taucht in keinem Schreibzugriff auf
    reset();
    const { code, id } = await verbindung.erzeugeCode(ALICE, 'extension');
    const inserts = aufrufe.filter(a => a.method === 'POST');
    check('a) genau ein Insert', inserts.length === 1);
    const insertText = JSON.stringify(inserts.map(a => a.body));
    check('a) Klartext-Code kommt in keinem Insert vor', !insertText.includes(code));
    check('a) gespeichert wird SHA-256 des Codes', inserts[0] && inserts[0].body.code_hash === sha256(code));
    check('a) Code-Praefix stk_', code.startsWith('stk_'));
    check('a) Zufall mindestens 128 Bit (>= 16 Byte base64url)', code.length >= 4 + 22);
    check('a) id aus der DB zurueckgegeben', id === zeilen[0].id);
    check('a) Klartext steht in keiner Zeile der Tabelle', !JSON.stringify(zeilen).includes(code));
    const code2 = (await verbindung.erzeugeCode(ALICE, 'crosso')).code;
    check('a) zwei Codes sind verschieden', code !== code2);

    // Gueltiger Code liefert Person und Quelle
    reset();
    const ersterCode = (await verbindung.erzeugeCode(ALICE, 'extension')).code;
    const gefunden = await verbindung.pruefeCode(ersterCode);
    check('pruefe: gueltiger Code -> userId, quelle, id',
        !!gefunden && gefunden.userId === ALICE && gefunden.quelle === 'extension' && gefunden.id === zeilen[0].id);
    check('pruefe: setzt zuletzt_genutzt_am', !!zeilen[0].zuletzt_genutzt_am);

    // b) widerrufener Code -> null
    reset();
    const { code: wCode, id: wId } = await verbindung.erzeugeCode(ALICE, 'extension');
    await verbindung.widerrufe(ALICE, wId);
    check('b) widerrufe setzt widerrufen_am', !!zeilen[0].widerrufen_am);
    check('b) widerrufener Code -> null', (await verbindung.pruefeCode(wCode)) === null);

    // c) Code einer anderen Person: falsche user_id aendert nichts
    reset();
    const { code: cCode, id: cId } = await verbindung.erzeugeCode(ALICE, 'extension');
    await verbindung.widerrufe(BOB, cId);
    check('c) widerrufe mit fremder user_id aendert nichts', zeilen[0].widerrufen_am == null);
    check('c) Code bleibt nach fremdem Widerruf gueltig', (await verbindung.pruefeCode(cCode)) !== null);
    await verbindung.widerrufe(ALICE, cId);
    check('c) eigene user_id widerruft', !!zeilen[0].widerrufen_am);

    // d) unbekannter Code -> null (auch ohne Praefix, ohne DB-Zugriff)
    reset();
    await verbindung.erzeugeCode(ALICE, 'extension');
    check('d) unbekannter Code -> null', (await verbindung.pruefeCode('stk_' + 'A'.repeat(22))) === null);
    const vorher = aufrufe.length;
    check('d) Code ohne Praefix -> null', (await verbindung.pruefeCode('abc')) === null);
    check('d) Code ohne Praefix loest keinen DB-Zugriff aus', aufrufe.length === vorher);
    check('d) leerer Code -> null', (await verbindung.pruefeCode('')) === null);

    // Eingabepruefung
    let warf = false;
    try { await verbindung.erzeugeCode(ALICE, 'unbekannt'); } catch (e) { warf = true; }
    check('Eingabe: unbekannte Quelle wirft', warf);

    console.log('\n' + pass + '/' + total + ' Tests bestanden');
    if (fail > 0) { console.error(fail + ' fehlgeschlagen'); process.exit(1); }
    process.exit(0);
})().catch(e => { console.error('✗ FAIL Laufzeitfehler: ' + (e && e.stack || e)); process.exit(1); });
