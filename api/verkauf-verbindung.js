// Stackr — Verkaufsimport: Verbindungs-Code erzeugen (Plan Task 5, Nachtrag zu Task 3/4)
// =============================================================================
// POST /api/verkauf-verbindung   Header: Authorization: Bearer <Whop-Token> (api/_auth.js)
//   Body: { quelle: 'extension' | 'crosso' }
//   → 200 { code, id, quelle, angelegt_am }   code = Klartext, nur in dieser Antwort
//   → 400 Quelle unbekannt · 401 nicht angemeldet · 403 kein Pro (Annahme)
//   → 405 kein POST · 429 Rate-Limit · 503 nicht verfuegbar
//
// Der Klartext-Code wird nirgends gespeichert und nirgends sonst ausgegeben (siehe
// api/_verkauf-verbindung.js). Fehlerantworten enthalten keine Interna.
// =============================================================================

'use strict';

const verbindung = require('./_verkauf-verbindung.js');
const auth       = require('./_auth.js');
const store      = require('./_sync-store.js');
const _log       = require('./_log.js');
const setzeCors  = require('./_cors.js');

const QUELLEN = ['extension', 'crosso'];
const RATE_MAX_PRO_STUNDE = 3; // vom User entschieden: 3 neue Codes je Person und Stunde
const RATE_FENSTER_S      = 3600;

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    setzeCors(req, res);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

    let a;
    try {
        a = await auth.pruefe(req);
    } catch (e) {
        _log.logError('verkauf-verbindung', 'AUTH_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }
    if (!a || !a.ok) {
        if (a && a.status === 403) return res.status(403).json({ error: 'forbidden' });
        return res.status(401).json({ error: 'unauthorized' });
    }
    if (!a.pro) return res.status(403).json({ error: 'forbidden' });

    const quelle = req.body && typeof req.body === 'object' ? req.body.quelle : undefined;
    if (!QUELLEN.includes(quelle)) return res.status(400).json({ error: 'quelle_ungueltig' });

    try {
        const n = await store.rateHit('verkauf-verbindung:rl:' + a.userId, RATE_FENSTER_S);
        if (n > RATE_MAX_PRO_STUNDE) return res.status(429).json({ error: 'rate_limited' });
    } catch (e) {
        _log.logError('verkauf-verbindung', 'RATE_LIMIT_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }

    try {
        const neu = await verbindung.erzeugeCode(a.userId, quelle);
        return res.status(200).json({ code: neu.code, id: neu.id, quelle: quelle, angelegt_am: neu.angelegt_am });
    } catch (e) {
        _log.logError('verkauf-verbindung', 'ERZEUGEN_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }
};
