// Stackr Reseller Academy — Widerrufsfunktion nach § 356a BGB
// =============================================================================
// POST /api/widerruf   (application/x-www-form-urlencoded aus academy-widerruf-erklaeren.html, ohne JS)
//   Felder: name, email, stufe (beginner|professional|scaling), bestellnr (optional),
//           website (Honigtopf, leer)
//   → 200 HTML-Eingangsbestätigung (zum Speichern/Drucken) · 400 Fehlerhinweis
//   → 403 fremder Origin · 405 kein POST · 413 zu groß · 429 Rate-Limit · 503 nichts festgehalten
//
// Ablauf (Vorbild: api/kuendigung.js, gleicher Versandweg):
//   1. Erklärung in widerrufe speichern (supabase/migrations/20261218000001_widerrufe.sql)
//   2. Meldung an ALERT_WEBHOOK_URL (Make) mit event 'widerruf' — das Make-Szenario schickt daraus
//      die Eingangsbestätigung per E-Mail an den Käufer (dauerhafter Datenträger) und benachrichtigt
//      den Betreiber (Felder mail_*, betreiber_*). Nicht über api/_alert.js (Entprellung).
//   KEINE Erstattung und KEINE Whop-Aktion: Die Erklärung wird nur erfasst und bestätigt;
//   Prüfung (Frist, Verbraucher, Erlöschen) und Erstattung macht der Betreiber von Hand.
//
// Die Erklärung ist wirksam, sobald sie hier ankommt. Nur wenn WEDER Supabase NOCH der Webhook
// sie festhalten konnten, antwortet die Seite mit 503 und nennt die Kontakt-E-Mail.
//
// Missbrauch: Honigtopf, nur gleicher Origin, 5 Erklärungen je IP in 10 Minuten, 300 je Tag
// gesamt. Rate-Limit FAIL-OPEN: ein Widerruf darf nicht an einem Speicher-Ausfall scheitern.
// Wer eine fremde E-Mail einträgt, löst nur eine Bestätigungsmail an diese Adresse aus;
// Erstattung gibt es ohnehin nur nach manueller Prüfung.
//
// Env: ALERT_WEBHOOK_URL, SUPABASE_*, STORAGE_BACKEND (wie bei der Kündigung).
// =============================================================================

var _log  = require('./_log.js');
var db    = require('./_db.js');
var store = require('./_sync-store.js');

var BODY_MAX    = 8192;
var IP_RATE_MAX = 5;
var DAY_MAX     = 300;
var KONTAKT     = 'secondlife.vintage07@gmail.com';
var STUFEN      = { beginner: 'Beginner', professional: 'Professional', scaling: 'Scaling' };

function _env(k, d) { return process.env[k] || d || ''; }

function _sameOrigin(req) {
    var origin = req.headers['origin'] || '';
    var host   = req.headers['x-forwarded-host'] || req.headers['host'] || '';
    if (!origin || !host) return false;
    try { return new URL(origin).host === host; } catch (e) { return false; }
}

function _felder(body) {
    if (body == null) return {};
    if (Buffer.isBuffer(body)) body = body.toString('utf8');
    if (typeof body === 'string') {
        var o = {};
        new URLSearchParams(body).forEach(function (v, k) { o[k] = v; });
        return o;
    }
    return body;
}

function _s(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max); }

// Prüft und normalisiert die Eingaben. Rückgabe { ok, fehler[], daten }.
function pruefe(f) {
    var d = {
        name:      _s(f.name, 200),
        email:     _s(f.email, 254).toLowerCase(),
        stufe:     STUFEN[f.stufe] ? f.stufe : '',
        bestellnr: _s(f.bestellnr, 200)
    };
    var fehler = [];
    if (!d.name) fehler.push('Bitte gib deinen Namen an.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) fehler.push('Bitte gib die E-Mail-Adresse an, mit der du den Kurs gekauft hast.');
    if (!d.stufe) fehler.push('Bitte wähle die Stufe, die du widerrufen möchtest.');
    return { ok: fehler.length === 0, fehler: fehler, daten: d };
}

function _berlin(t) {
    return t.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'long', timeStyle: 'short' }) + ' Uhr';
}

// Inhalt der Bestätigung für Seite und E-Mail.
function bestaetigung(d, id, eingang) {
    return {
        nr: id ? 'W-' + id : '',
        zeilen: [
            ['Eingang',     _berlin(eingang)],
            ['Erklärung',   'Widerruf des Vertrags über die Stackr Reseller Academy'],
            ['Stufe',       STUFEN[d.stufe]],
            ['Name',        d.name],
            ['E-Mail',      d.email],
            d.bestellnr ? ['Bestellnummer', d.bestellnr] : null
        ].filter(Boolean)
    };
}

async function _speichern(d) {
    if (!db.isConfigured()) return null;
    try {
        return await db.rpc('sync_widerruf_add', {
            p_name: d.name, p_email: d.email, p_stufe: d.stufe, p_bestellnr: d.bestellnr
        });
    } catch (e) { _log.logError('widerruf', 'STORE_FAILED', e); return null; }
}

async function _melden(d, b) {
    var url = _env('ALERT_WEBHOOK_URL');
    if (!url) return false;
    var liste = b.zeilen.map(function (z) { return z[0] + ': ' + z[1]; }).join('\n');
    var text = 'Eingangsbestätigung deines Widerrufs' + (b.nr ? ' (' + b.nr + ')' : '') + '\n\n' + liste +
               '\n\nDiese E-Mail bestätigt den Eingang deiner Widerrufserklärung nach § 356a BGB. ' +
               'Wir prüfen sie und melden uns zur Abwicklung bei dir.' +
               '\nFragen: ' + KONTAKT;
    try {
        var r = await fetch(url, {
            method:  'POST',
            // charset MUSS mit, sonst dekodiert Make als Latin-1 (s. api/_alert.js)
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body:    JSON.stringify({
                text:   '[Stackr] widerruf — ' + d.stufe + (b.nr ? ' ' + b.nr : ''),
                source: 'widerruf',
                event:  'widerruf',
                env:    _env('VERCEL_ENV', 'unknown'),
                ts:     new Date().toISOString(),
                widerruf:  b.nr,
                email:     d.email,
                name:      d.name,
                stufe:     d.stufe,
                bestellnr: d.bestellnr,
                mail_betreff: 'Eingangsbestätigung deines Widerrufs bei Stackr' + (b.nr ? ' (' + b.nr + ')' : ''),
                mail_text:    text,
                betreiber_betreff: 'Widerruf Reseller Academy' + (b.nr ? ' ' + b.nr : '') + ' (' + STUFEN[d.stufe] + ')',
                betreiber_text:    'Neue Widerrufserklärung — Prüfung und Erstattung von Hand, es wurde nichts automatisch ausgeführt.\n\n' + liste
            }),
            signal: AbortSignal.timeout(4000)
        });
        return !!r.ok;
    } catch (e) { _log.logError('widerruf', 'WEBHOOK_FAILED', e); return false; }
}

// ── HTML ──────────────────────────────────────────────────────────────────────
function _esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

var CSP = "default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; " +
          "script-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'; frame-src 'none'";

function _seite(titel, inhalt) {
    return '<!DOCTYPE html>\n<html lang="de">\n<head>\n<meta charset="UTF-8">\n' +
        '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
        '<meta name="robots" content="noindex">\n' +
        '<link rel="icon" href="/assets/stackr-concepts/raute-facette.svg" type="image/svg+xml">\n' +
        '<title>' + _esc(titel) + ' — Stackr Reseller Academy</title>\n<link rel="stylesheet" href="/css/legal.css">\n</head>\n<body>\n' +
        '<nav class="legal-header" aria-label="Hauptnavigation">\n' +
        '    <a href="/" class="nav-brand"><span class="nav-brand-icon">◆</span><span class="nav-brand-text">stackr</span></a>\n' +
        '    <a href="/reseller-academy.html" class="nav-back">Zur Academy</a>\n</nav>\n' +
        '<main class="page-wrap" id="inhalt">\n' + inhalt + '\n</main>\n</body>\n</html>\n';
}

function seiteBestaetigung(b, mailVersucht) {
    var zeilen = b.zeilen.map(function (z) {
        return '        <div class="data-row"><span class="data-lbl">' + _esc(z[0]) + ':</span> <span class="data-val">' + _esc(z[1]) + '</span></div>';
    }).join('\n');
    return _seite('Widerruf eingegangen',
        '    <h1>Dein Widerruf ist eingegangen</h1>\n' +
        (b.nr ? '    <p class="subtitle">Widerrufsnummer ' + _esc(b.nr) + '</p>\n' : '') +
        '    <div class="section">\n' + zeilen + '\n    </div>\n' +
        '    <div class="highlight-box">\n        <strong>Bitte speichere oder drucke diese Seite</strong> ' +
        '(z.&nbsp;B. mit Strg+P bzw. Cmd+P) als Nachweis über Inhalt, Datum und Uhrzeit deines Widerrufs.\n' +
        (mailVersucht ? '        Eine Eingangsbestätigung schicken wir dir zusätzlich an die angegebene E-Mail-Adresse.\n' : '') +
        '    </div>\n' +
        '    <p>Wir prüfen deine Erklärung und melden uns zur weiteren Abwicklung per E-Mail. ' +
        'Eine Erstattung erfolgt nicht automatisch.</p>\n' +
        '    <p>Fragen zum Widerruf: <a href="mailto:' + KONTAKT + '">' + KONTAKT + '</a></p>');
}

function seiteFehler(fehler, status) {
    return _seite('Widerruf nicht abgeschickt',
        '    <h1>Widerruf nicht abgeschickt</h1>\n    <div class="highlight-box">\n' +
        fehler.map(function (f) { return '        <p>' + _esc(f) + '</p>'; }).join('\n') +
        '\n    </div>\n' +
        (status === 400 ? '    <p><a href="/academy-widerruf-erklaeren.html">Zurück zum Formular</a></p>\n' : '') +
        '    <p>Du kannst deinen Widerruf auch jederzeit per E-Mail an ' +
        '<a href="mailto:' + KONTAKT + '">' + KONTAKT + '</a> schicken.</p>');
}

function _html(res, status, body) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', CSP);
    return res.status(status).send(body);
}

// ── Handler ───────────────────────────────────────────────────────────────────
async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
    if (!_sameOrigin(req))     return res.status(403).json({ error: 'forbidden' });
    if (parseInt(req.headers['content-length'], 10) > BODY_MAX) return res.status(413).json({ error: 'too_large' });

    var f = _felder(req.body);
    if (f.website) return _html(res, 200, seiteFehler(['Die Anfrage konnte nicht verarbeitet werden.'], 200)); // Honigtopf

    var p = pruefe(f);
    if (!p.ok) return _html(res, 400, seiteFehler(p.fehler, 400));
    var d = p.daten;

    // Rate-Limit FAIL-OPEN (s. Kopf)
    if (!store.configProblem()) {
        try {
            var ip = req.headers['x-vercel-forwarded-for'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
            if (await store.rateHit('widerruf:iprl:' + ip, 600) > IP_RATE_MAX) {
                return _html(res, 429, seiteFehler(['Zu viele Erklärungen in kurzer Zeit. Bitte versuche es in einigen Minuten erneut.'], 429));
            }
            if (await store.rateHit('widerruf:total:' + new Date().toISOString().slice(0, 10), 2 * 24 * 60 * 60) > DAY_MAX) {
                return _html(res, 429, seiteFehler(['Das Formular ist gerade überlastet. Bitte versuche es später erneut.'], 429));
            }
        } catch (e) { _log.logWarn('widerruf', 'RATE_LIMIT_OPEN', e); }
    }

    var row      = await _speichern(d);
    var eingang  = row && row.eingang ? new Date(row.eingang) : new Date();
    var b        = bestaetigung(d, row && row.id, eingang);
    var gemeldet = await _melden(d, b);

    if (!row && !gemeldet) {
        _log.logError('widerruf', 'NOT_RECORDED', 'weder Supabase noch Webhook');
        return _html(res, 503, seiteFehler(['Dein Widerruf konnte gerade technisch nicht entgegengenommen werden.'], 503));
    }
    return _html(res, 200, seiteBestaetigung(b, gemeldet));
}

module.exports = handler;
module.exports._intern = { pruefe: pruefe, bestaetigung: bestaetigung };
