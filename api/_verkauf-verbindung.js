// Stackr — Verbindungs-Codes für den Verkaufsimport (Plan Task 3, Spec 2026-12-13)
// =============================================================================
// Ein Code verbindet die Extension oder Crosso mit einem Konto. Der Klartext entsteht nur
// in erzeugeCode und wird genau einmal zurückgegeben; in der Datenbank liegt nur der
// SHA-256-Hash (Spalte code_hash, Migration 20261218000001_verkauf_eingang.sql).
//
// Zugriff: PostgREST auf die Tabelle verkauf_verbindungen mit dem Service-Key, wie es
// api/_db.js vorgibt (Env SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY). Die Migration gibt
// service_role die Tabellenrechte; anon und authenticated haben keine.
// Fehler tragen nur Methode und HTTP-Status, nie den Antwort-Body (siehe api/_log.js).
//
// Der Dateiname beginnt mit "_", damit Vercel sie NICHT als Route ausliefert.
// =============================================================================

'use strict';

const crypto = require('crypto');
const db     = require('./_db.js');

const PRAEFIX  = 'stk_';          // erkennbar, 16 Byte Zufall = 128 Bit
const QUELLEN  = ['extension', 'crosso'];

function hash(code) {
    return crypto.createHash('sha256').update(code, 'utf8').digest('hex');
}

// Ein Aufruf der Tabelle. abfrage: Query-String inkl. '?' oder ''. mitRueckgabe: Zeile zurückholen.
async function tabelle(methode, abfrage, body, mitRueckgabe) {
    if (!db.isConfigured()) throw new Error('verkauf_verbindungen: Supabase nicht konfiguriert');
    const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '') + '/rest/v1/verkauf_verbindungen' + abfrage;
    const key = db.serviceKey();
    const headers = {
        ...db.authHeaders(key),
        'Content-Type': 'application/json',
        'Accept':       'application/json'
    };
    if (mitRueckgabe) headers['Prefer'] = 'return=representation';
    const r = await fetch(url, {
        method:  methode,
        headers: headers,
        body:    body === undefined ? undefined : JSON.stringify(body),
        signal:  AbortSignal.timeout(8000)
    });
    if (!r.ok) throw new Error('verkauf_verbindungen ' + methode + ' HTTP ' + r.status);
    if (methode !== 'GET' && !mitRueckgabe) return null;
    const text = await r.text();
    return text ? JSON.parse(text) : [];
}

// Neuer Code für eine Person. Rückgabe: { code (Klartext, nur hier), id, angelegt_am }.
async function erzeugeCode(userId, quelle) {
    if (!userId || typeof userId !== 'string') throw new Error('erzeugeCode: userId fehlt');
    if (!QUELLEN.includes(quelle))             throw new Error('erzeugeCode: unbekannte Quelle');
    const code = PRAEFIX + crypto.randomBytes(16).toString('base64url');
    const zeilen = await tabelle('POST', '?select=id,angelegt_am', { user_id: userId, quelle: quelle, code_hash: hash(code) }, true);
    return { code: code, id: zeilen[0].id, angelegt_am: zeilen[0].angelegt_am };
}

// Prüft einen Klartext-Code. Rückgabe: { userId, quelle, id } oder null (unbekannt, widerrufen,
// falsches Format). Bei Erfolg wird zuletzt_genutzt_am gesetzt.
async function pruefeCode(code) {
    if (typeof code !== 'string' || !code.startsWith(PRAEFIX)) return null;
    const zeilen = await tabelle('GET', '?code_hash=eq.' + hash(code) + '&select=id,user_id,quelle,widerrufen_am');
    const z = zeilen[0];
    if (!z || z.widerrufen_am) return null;
    await tabelle('PATCH', '?id=eq.' + encodeURIComponent(z.id), { zuletzt_genutzt_am: new Date().toISOString() });
    return { userId: z.user_id, quelle: z.quelle, id: z.id };
}

// Widerruft einen Code. Greift nur, wenn der Code der angegebenen Person gehört.
async function widerrufe(userId, id) {
    if (!userId || !id) throw new Error('widerrufe: userId und id noetig');
    await tabelle('PATCH',
        '?id=eq.' + encodeURIComponent(id) +
        '&user_id=eq.' + encodeURIComponent(userId) +
        '&widerrufen_am=is.null',
        { widerrufen_am: new Date().toISOString() });
}

module.exports = { erzeugeCode: erzeugeCode, pruefeCode: pruefeCode, widerrufe: widerrufe };
