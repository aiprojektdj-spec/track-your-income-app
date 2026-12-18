// Stackr — Verkaufsimport: Verbindungs-Code widerrufen (Plan Task 5, Nachtrag zu Task 3/4)
// =============================================================================
// POST /api/verkauf-verbindung-widerruf   Header: Authorization: Bearer <Whop-Token>
//   Body: { id }   (ID aus der Erzeugungsantwort)
//   → 200 { ok: true }   auch wenn die ID einer anderen Person gehoert: dann bleibt alles
//                        unveraendert, ohne Hinweis darauf (keine Auskunft ueber fremde IDs)
//   → 400 ID fehlt/ungueltig · 401 nicht angemeldet · 405 kein POST · 503 nicht verfuegbar
//
// Widerrufen wirkt nur auf eigene Codes: die Person kommt aus der Anmeldung, nie aus dem Body.
// =============================================================================

'use strict';

const verbindung = require('./_verkauf-verbindung.js');
const auth       = require('./_auth.js');
const _log       = require('./_log.js');
const setzeCors  = require('./_cors.js');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
        _log.logError('verkauf-verbindung-widerruf', 'AUTH_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }
    if (!a || !a.ok) return res.status(401).json({ error: 'unauthorized' });

    const id = req.body && typeof req.body === 'object' ? req.body.id : undefined;
    if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: 'id_ungueltig' });

    try {
        await verbindung.widerrufe(a.userId, id);
    } catch (e) {
        _log.logError('verkauf-verbindung-widerruf', 'WIDERRUF_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }
    return res.status(200).json({ ok: true });
};
