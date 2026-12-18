// Stackr — Verkaufsimport: Annahme von Lieferungen (Plan Task 4, Spec 2026-12-13)
// =============================================================================
// POST /api/verkauf-eingang   Header: Authorization: Bearer <Verbindungs-Code>
//   Body: Format v1 (api/_verkauf-format.js)
//   → 200 { angenommen, neu, abgelehnt: [{ index, grund }] }
//   → 400 Strukturfehler mit Feldliste · 401 Code fehlt/ungueltig/widerrufen
//   → 405 kein POST · 413 Body zu gross · 429 Rate-Limit · 503 Speicher nicht erreichbar
//
// Der Klartext-Code erscheint weder in Antwort noch in Log oder Rate-Limit-Schluessel
// (dort nur die interne ID der Verbindung).
// =============================================================================

'use strict';

const verbindung = require('./_verkauf-verbindung.js');
const format     = require('./_verkauf-format.js');
const db         = require('./_db.js');
const store      = require('./_sync-store.js');
const _log       = require('./_log.js');
const setzeCors  = require('./_cors.js');

// Vorschlag, Annahme (Plan F4): bitte mit dem User abstimmen.
const MAX_BODY_BYTES     = 256 * 1024; // Annahme: 256 KB reichen fuer eine Lieferung Format v1
const RATE_MAX_PRO_STUNDE = 60;        // Annahme: 60 Anfragen je Stunde und Verbindungs-Code
const RATE_FENSTER_S     = 3600;

function bodyBytes(body, contentLength) {
    if (contentLength > MAX_BODY_BYTES) return MAX_BODY_BYTES + 1;
    if (body === undefined || body === null) return 0;
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return Buffer.byteLength(text, 'utf8');
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    setzeCors(req, res);
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

    const m = /^Bearer\s+(\S+)$/i.exec((req.headers && req.headers.authorization) || '');
    if (!m) return res.status(401).json({ error: 'unauthorized' });

    let verb;
    try {
        verb = await verbindung.pruefeCode(m[1]);
    } catch (e) {
        _log.logError('verkauf-eingang', 'CODE_PRUEFUNG_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }
    if (!verb) return res.status(401).json({ error: 'unauthorized' });

    // Groesse vor dem Parsen und vor jeder Speicherung
    const laenge = parseInt((req.headers && req.headers['content-length']) || '', 10);
    if (bodyBytes(req.body, laenge) > MAX_BODY_BYTES) return res.status(413).json({ error: 'too_large' });

    // Rate-Limit je Verbindung (ID, nicht der Code)
    try {
        const n = await store.rateHit('verkauf-eingang:rl:' + verb.id, RATE_FENSTER_S);
        if (n > RATE_MAX_PRO_STUNDE) return res.status(429).json({ error: 'rate_limited' });
    } catch (e) {
        _log.logError('verkauf-eingang', 'RATE_LIMIT_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }

    let body = req.body;
    if (typeof body === 'string') {
        try { body = JSON.parse(body); }
        catch (e) { return res.status(400).json({ error: 'bad_json' }); }
    }

    const lieferung = format.validiereLieferung(body);
    if (!lieferung.gueltig) {
        return res.status(400).json({ error: 'format_ungueltig', fehler: lieferung.fehler });
    }

    // Quelle kommt vom Code, nicht vom Datensatz
    const datensaetze = lieferung.datensaetze.map(s => Object.assign({}, s, { quelle: verb.quelle }));

    let neu;
    try {
        neu = await db.rpc('sync_verkauf_eingang_speichern', { p_user_id: verb.userId, p_datensaetze: datensaetze });
    } catch (e) {
        _log.logError('verkauf-eingang', 'SPEICHERN_FEHLGESCHLAGEN', e);
        return res.status(503).json({ error: 'nicht_verfuegbar' });
    }

    return res.status(200).json({
        angenommen: datensaetze.length,
        neu: Number(neu) || 0,
        abgelehnt: lieferung.fehler,
    });
};
