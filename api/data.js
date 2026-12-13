// Vercel Serverless Function — Stackr Daten (serverführende Datenhaltung, Schritt R3)
// =============================================================================
// plan/server-umbau-2026-10-22.md, Abschnitte 1–3. Lesbare Daten in Supabase, nur über die
// Datenfunktionen aus supabase/migrations/20261022000002_server_datenmodell.sql und
// 20261028000001_server_umzug.sql (RLS-Weg E-A: jede Funktion setzt stackr.user = Whop-ID).
// Der Browser spricht nie direkt mit Supabase.
//
// Ohne Pro-Abo: pull/changes bleiben lesend offen, solange der Nutzer im loeschplan steht.
// POST mit Whop-Bearer-Token (Pro, s. api/_auth.js), Body { action, company, … }:
//   pull           ohne company: { firmen } (firmen_lesen)
//                  mit company:  aenderungen_seit ab seq (Default 0 = Vollabzug), blätternd
//   changes        { company, seq }  → { seq, bis, mehr, rows }
//   push           { company, ops }  ops: { t:'r', art, id, data, version, geloescht }
//                                      | { t:'s', key, data, version }
//                  → { results: [{ status: ok|konflikt|doppelt|gesperrt|fehlt, … }] },
//                    HTTP 409, sobald ein Ergebnis 'konflikt' ist (Body trotzdem vollständig)
//   firma_anlegen  { company, name, rechtsform, land } → { status: angelegt|vorhanden }
//   migrate        { company, ops }  wie push, aber immer Neuanlage (Version null); ein schon
//                  vorhandener Datensatz mit gleichem Inhalt gilt als 'vorhanden' (Wiederholung)
//   migrate_commit { company, audit?: [Originaltexte], abschluss?, pruefsumme, anker? }
//                  audit → audit_uebernehmen (Stücke, wiederholbar). abschluss → Browser-Kette
//                  aus der DB prüfen, Prüfsumme Server = Browser vergleichen, dann
//                  umzug_abschliessen (Audit-Eintrag „Datenübernahme …“)
//   pruefsumme     { company } → { pruefsumme, records, settings } (Abgleich, täglich)
//   status         { company } → { firma, rolle, seq, umgezogen_am, server_fuehrt }
//   modus          { company, server_fuehrt } → { server_fuehrt } (R6, nur Owner)
//   nummer         { company, typ: rechnung|angebot|gutschrift|stornorechnung } → { nummer }
//                  (R7, N1 a: Server zieht die Rechnungsnummer vor dem Speichern, nur Owner)
//                  { company, typ: eigenbeleg, anzahl 1–500 } → { nummern: [...] } (R7 Eigenbelege,
//                  E1/E2: Formular 1, CSV-Import n Nummern in einem Aufruf)
//
// Body: JSON, oder gzip-komprimiertes JSON als application/octet-stream (der Browser
// komprimiert große Anfragen, damit Anhänge über 3,5 MB noch unter Vercels 4,5-MB-Grenze
// passen — verlustfrei, die Belege bleiben unverändert). Entpackt höchstens 64 MB.
//
// Grenzen: Vercel nimmt höchstens 4,5 MB Body — der Browser schickt in Stücken (MAX_OPS,
// MAX_AUDIT); was darüber liegt, lehnt Vercel selbst mit 413 ab. Spalten für Regeln (datum,
// quelle, gesperrt_grund) bestimmt dieser Endpunkt über js/server-abbild.js, nicht der Browser.
// nummer (R7): bei rech_dokumente die Dokumentnummer aus dem Inhalt; vergeben wird sie vorher
// über action 'nummer' (supabase/migrations/20261201000001_r7_rechnungen.sql). Bei eb_belege ist
// die Belegnummer die id (20261201000002_r7_eigenbelege.sql). p_kreis bleibt
// leer. Antwort 'gesperrt' trägt den Server-Stand (data, version), den der Browser übernimmt.
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (api/_db.js), Whop/Owner wie api/sync.js.
// =============================================================================
var crypto  = require('crypto');
var zlib    = require('zlib');
var _log    = require('./_log.js');
var db      = require('./_db.js');
var auth    = require('./_auth.js');
var store   = require('./_sync-store.js');
var alertOps = require('./_alert.js').alertOps;
var setzeCorsOrigin = require('./_cors.js');
var Abbild  = require('../js/server-abbild.js');

var COMPANY_RE  = /^co_[a-z0-9]{1,40}$/;   // wie companies.id in der Migration
var MAX_OPS     = 200;                     // je push/migrate
var MAX_AUDIT   = 2000;                    // Einträge je migrate_commit
var PARALLEL    = 4;                       // gleichzeitige RPCs je Request (DB serialisiert je Firma)
var RATE_MAX    = 120;                     // je Nutzer und Minute — der Umzug schickt viele Stücke
var IP_RATE_MAX = 120;                     // je IP und Minute, vor Whop
var STB_EINLOESEN_MAX     = 10;            // Einlöse-Versuche je Nutzer bzw. IP …
var STB_EINLOESEN_FENSTER = 600;           // … in 10 Minuten
var MAX_ENTPACKT = 64 * 1024 * 1024;       // gzip-Body entpackt (Schutz gegen gzip-Bomben)
var PRAEFIX     = { rechnung: 'RE', angebot: 'AN', gutschrift: 'GU', stornorechnung: 'SR' };   // wie Store

function sha256(s) { return crypto.createHash('sha256').update(s, 'utf8').digest('hex'); }

// PostgREST: 42501 (kein Recht) → 403; alles andere ist für den Browser ein Serverfehler.
function rpcFehler(res, e, wo) {
    var m = /HTTP (\d{3})/.exec((e && e.message) || '');
    if (m && m[1] === '403') return res.status(403).json({ error: 'kein_zugriff' });
    _log.logError('data', wo, e);
    return res.status(502).json({ error: 'db_fehler' });
}

// Vercel nimmt auch als Antwort nur 4,5 MB. Ein einzelner Datensatz mit grossem Anhang kam
// gzip-komprimiert herein (s. Kopf) und geht deshalb auch so wieder hinaus.
function antworte(req, res, obj) {
    var s = JSON.stringify(obj);
    if (s.length <= 3.5 * 1024 * 1024 || !/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return res.status(200).json(obj);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.status(200).send(zlib.gzipSync(s));
}

// Kleine Warteschlange: höchstens n Aufrufe gleichzeitig, Ergebnisse in Eingangsreihenfolge.
async function jeweils(liste, n, fn) {
    var out = new Array(liste.length), i = 0;
    async function arbeiter() { while (i < liste.length) { var k = i++; out[k] = await fn(liste[k], k); } }
    var a = []; for (var j = 0; j < Math.min(n, liste.length); j++) a.push(arbeiter());
    await Promise.all(a);
    return out;
}

function pruefeOp(op) {
    if (!op || typeof op !== 'object') return 'op';
    if (op.t === 'r') {
        if (!Abbild.ART_RE.test(String(op.art || ''))) return 'art';
        if (typeof op.id !== 'string' || !op.id || op.id.length > 100) return 'id';
        if (!op.geloescht && (!op.data || typeof op.data !== 'object')) return 'data';
    } else if (op.t === 's') {
        if (!Abbild.KEY_RE.test(String(op.key || ''))) return 'key';
        if (!op.geloescht && (op.data === null || op.data === undefined)) return 'data';
    } else return 't';
    if (op.version != null && !(Number.isInteger(op.version) && op.version > 0)) return 'version';
    return null;
}

async function schreibeOp(userId, company, op, umzug) {
    if (op.t === 's') {
        if (op.geloescht) {
            var rl = await db.rpc('einstellung_loeschen', {
                p_user: userId, p_company: company, p_key: op.key,
                p_version: umzug ? null : (op.version || null)
            });
            return Object.assign({ t: 's', key: op.key }, rl);
        }
        var rs = await db.rpc('einstellung_schreiben', {
            p_user: userId, p_company: company, p_key: op.key, p_data: op.data,
            p_version: umzug ? null : (op.version || null)
        });
        if (umzug && rs.status === 'konflikt' && Abbild.kanonisch(rs.data) === Abbild.kanonisch(op.data))
            rs = { status: 'vorhanden', version: rs.version };
        return Object.assign({ t: 's', key: op.key }, rs);
    }
    var data = op.data, version = umzug ? null : (op.version || null);
    // Löschen ohne Inhalt: data bleibt der Server-Stand (das Protokoll hält alt/neu fest)
    if (op.geloescht && !data) {
        var alt = await db.rpc('datensatz_lesen', { p_user: userId, p_company: company, p_art: op.art, p_id: op.id });
        if (!alt) return { t: 'r', art: op.art, id: op.id, status: 'fehlt' };
        data = alt.data;
        if (!version) version = alt.version;
    }
    var sp = Abbild.spalten(data);
    var nr = op.art === 'rech_dokumente' ? data.nummer : op.art === 'eb_belege' ? data.id : null;
    var nummer = (typeof nr === 'string' && nr) ? nr.slice(0, 100) : null;
    var r = await db.rpc('datensatz_schreiben', {
        p_user: userId, p_company: company, p_art: op.art, p_id: op.id, p_data: data,
        p_version: version, p_datum: sp.datum, p_nummer: nummer, p_quelle: sp.quelle,
        p_gesperrt_grund: sp.gesperrt_grund, p_geloescht: !!op.geloescht, p_kreis: null
    });
    if (umzug && r.status === 'konflikt' && Abbild.kanonisch(r.data) === Abbild.kanonisch(data))
        r = { status: 'vorhanden', version: r.version };
    // Gesperrt: Server-Stand mitgeben, damit der Browser ihn übernehmen kann (Server führt)
    if (r.status === 'gesperrt') {
        var stand = await db.rpc('datensatz_lesen', { p_user: userId, p_company: company, p_art: op.art, p_id: op.id });
        if (stand) r = Object.assign({}, r, { data: stand.data, version: stand.version, geloescht: !!stand.geloescht });
    }
    return Object.assign({ t: 'r', art: op.art, id: op.id }, r);
}

// R7: Reihenfolge, in der die Verkaufs-Trigger richtig prüfen: erst alles Übrige und was Verkäufe
// freigibt (Löschen, Storno), dann Retouren zu vorhandenen Verkäufen, dann Verkäufe, dann Retouren
// zu Verkäufen aus demselben Paket. Ergebnisse in Eingangsreihenfolge.
// Kette im selben Paket (Verkauf → Retoure → Wiederverkauf desselben Artikels): diese Retouren und
// alle Verkäufe ihrer Artikel laufen zuletzt einzeln, nach Anlagezeit — sonst prüft der Trigger den
// Wiederverkauf vor der Retoure, die den Artikel freigibt.
async function schreibeGeordnet(userId, company, ops, umzug) {
    var verkaeufe = {}, kettenArtikel = {};
    function aktiv(op) { return !op.geloescht && !!op.data && !op.data.storniert && !op.data.gegengebucht && !op.data._gegenbuchungZu; }
    function artikel(d) { return (d.purchaseIds || []).concat(d.purchaseId ? [d.purchaseId] : []); }
    function istVerkauf(op) { return op.t === 'r' && op.art === 'sales' && aktiv(op); }
    function istKettenRetoure(op) { return op.t === 'r' && op.art === 'retouren' && op.data && verkaeufe[op.data.saleId]; }
    ops.forEach(function (op) { if (istVerkauf(op)) verkaeufe[op.id] = op; });
    ops.forEach(function (op) { if (istKettenRetoure(op)) artikel(verkaeufe[op.data.saleId].data).forEach(function (p) { kettenArtikel[p] = true; }); });
    var stufen = [[], [], [], []], out = new Array(ops.length);
    ops.forEach(function (op, i) {
        var s = 0;
        if (istVerkauf(op)) s = artikel(op.data).some(function (p) { return kettenArtikel[p]; }) ? 3 : 2;
        else if (op.t === 'r' && op.art === 'retouren') s = istKettenRetoure(op) ? 3 : 1;
        stufen[s].push(i);
    });
    // Kette: nach createdAt (bei Gleichstand Verkauf vor Retoure), wenn alle eins haben (Store setzt
    // es immer); sonst wie bisher erst Verkäufe, dann Retouren.
    var mitZeit = stufen[3].every(function (i) { return ops[i].data.createdAt; });
    stufen[3].sort(function (a, b) {
        var z = mitZeit ? String(ops[a].data.createdAt).localeCompare(String(ops[b].data.createdAt)) : 0;
        return z || ((ops[a].art === 'retouren') - (ops[b].art === 'retouren')) || a - b;
    });
    for (var n = 0; n < stufen.length; n++) {
        await jeweils(stufen[n], n === 3 ? 1 : PARALLEL, async function (i) { out[i] = await schreibeOp(userId, company, ops[i], umzug); });
    }
    return out;
}

// Alle Zeilen der Firma vom Server (blätternd) → Prüfsumme wie im Browser.
async function serverPruefsumme(userId, company) {
    var records = [], settings = [], seq = 0, runde = 0;
    for (;;) {
        var s = await db.rpc('aenderungen_seit', { p_user: userId, p_company: company, p_seq: seq, p_limit: 1000 });
        (s.rows || []).forEach(function (z) {
            if (z.t === 'r') records.push({ art: z.art, id: z.id, data: z.data, geloescht: z.geloescht });
            else settings.push({ key: z.key, data: z.data, geloescht: !!z.geloescht });
        });
        if (!s.mehr || ++runde > 10000) break;
        seq = s.bis;
    }
    return {
        pruefsumme: sha256(Abbild.pruefzeilen(records, settings)),
        records: records.filter(function (r) { return !r.geloescht; }).length,
        settings: settings.filter(function (s) { return !s.geloescht && !Abbild.istOrd(s.key); }).length
    };
}

function umzugText(n, kette, summe, anker) {
    var t = 'Datenübernahme aus Browser: ' + n.records + ' Datensätze, ' + n.settings + ' Einstellungen, ' +
            kette.total + ' Protokolleinträge; Kette ' +
            (kette.broken ? 'mit ' + kette.broken + ' Brüchen (Eintrag ' + kette.positionen.map(function (p) { return p + 1; }).join(', ') +
                            (kette.broken > kette.positionen.length ? ', …' : '') + ')' : 'intakt') +
            (kette.clockBack ? ', ' + kette.clockBack + ' Uhr-Rücksprünge' : '') +
            '; SHA-256 des Bundles ' + summe + ' (Browser = Server)';
    // Anker-Abgleich meldet der Browser (CloudSync.verifyAuditAnchors) — Herkunft steht dabei.
    if (anker && typeof anker === 'object') {
        if (!anker.enabled) t += '; Anker-Abgleich: kein Cloud-Sync-Anker';
        else if (anker.error) t += '; Anker-Abgleich: nicht abrufbar';
        else t += '; Anker-Abgleich (Browser): ' + (+anker.ok || 0) + ' von ' + (+anker.total || 0) + ' bestätigt' +
                  (anker.vollstaendig ? ', vollständig' : ', unvollständig');
    }
    return t;
}

module.exports = async function handler(req, res) {
    setzeCorsOrigin(req, res);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST')    return res.status(405).json({ error: 'method_not_allowed' });

    if (!db.isConfigured()) {
        await alertOps('data', 'supabase-env-missing', 'SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY');
        return res.status(503).json({ error: 'data_not_configured' });
    }

    // R9: Freigabe des Umzugs kommt vom Server (ENV, zugleich der Rollback-Weg). Ohne Freigabe
    // und ohne Testschalter (body.test) endet die Startabfrage hier, vor Auth und Datenbank —
    // aber nur, solange die ENV nie gesetzt wurde. Rücknahme heißt '0', nicht löschen: dann muss
    // ein Zweitgerät weiter erfahren, dass die Firma schon umgezogen ist.
    var freigabe = process.env.SERVER_UMZUG_FREIGABE === '1';
    var kopf = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : null;
    if (!process.env.SERVER_UMZUG_FREIGABE && kopf && kopf.action === 'status' && kopf.umzug === true && !kopf.test)
        return res.status(200).json({ freigabe: false });

    var rateOk = !store.configProblem();
    if (rateOk) {
        try {
            var ip = req.headers['x-vercel-forwarded-for'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || 'unknown';
            if (await store.rateHit('data:iprl:' + ip, 60) > IP_RATE_MAX) return res.status(429).json({ error: 'rate_limited' });
        } catch (e) { await alertOps('data', 'ip-rate-limit-open', e && e.message); }
    }

    var a = await auth.pruefe(req);
    if (!a.ok) return res.status(a.status).json({ error: a.error });
    var userId = a.userId;

    if (rateOk) {
        try {
            if (await store.rateHit('data:rl:' + userId, 60) > RATE_MAX) return res.status(429).json({ error: 'rate_limited' });
        } catch (e) { await alertOps('data', 'rate-limit-open', e && e.message); }
    }

    var body = req.body;
    if (Buffer.isBuffer(body)) {
        try { body = JSON.parse(zlib.gunzipSync(body, { maxOutputLength: MAX_ENTPACKT }).toString('utf8')); }
        catch (e) { return res.status(400).json({ error: 'bad_body' }); }
    }
    body = body || {};
    var action = body.action;
    var company = String(body.company || '');
    var ohneCompany = (action === 'pull' && !body.company) || action === 'stb_einloesen';
    if (!ohneCompany && !COMPANY_RE.test(company))
        return res.status(400).json({ error: 'bad_company' });

    // StB-Zugang bleibt kostenlos (02-ENTSCHEIDUNGEN.md): stb_einloesen und lesendes
    // pull/changes/audit/status fuer Rolle stb_lesen brauchen kein Pro-Abo.
    var stbFirmen = null;
    // Gekuendigt, aber in der Loeschfrist (loeschplan, Entscheidung 2026-12-02): nur pull/changes/audit.
    var inFrist = false;
    if (!a.pro && (action === 'pull' || action === 'changes' || action === 'audit')) {
        try { inFrist = (await db.rpc('sync_loeschplan_eintrag', { p_user: userId })) === true; }
        catch (e) { return rpcFehler(res, e, 'LOESCHPLAN'); }
    }
    if (!a.pro && !inFrist) {
        var stbLesen = action === 'stb_einloesen';
        if (!stbLesen && action === 'pull' && !body.company) {
            try {
                var fList = (await db.rpc('firmen_lesen', { p_user: userId })) || [];
                if (fList.some(function (x) { return x.rolle === 'stb_lesen'; })) {
                    stbFirmen = fList.filter(function (x) { return x.rolle === 'stb_lesen'; });
                    stbLesen = true;
                }
            } catch (e) { return rpcFehler(res, e, 'FIRMEN_LESEN'); }
        } else if (!stbLesen && (action === 'pull' || action === 'changes' || action === 'audit' || action === 'status')) {
            try {
                var rolle = await db.rpc('firma_rolle', { p_user: userId, p_company: company });
                if (rolle === 'stb_lesen') stbLesen = true;
            } catch (e) { return rpcFehler(res, e, 'FIRMA_ROLLE'); }
        }
        if (!stbLesen) return res.status(403).json({ error: 'pro_required' });
    }

    try {
        if (action === 'pull' || action === 'changes') {
            if (action === 'pull' && !body.company) {
                return res.status(200).json({ firmen: stbFirmen || await db.rpc('firmen_lesen', { p_user: userId }) });
            }
            var seq = body.seq == null ? (action === 'pull' ? 0 : NaN) : Number(body.seq);
            if (!Number.isInteger(seq) || seq < 0) return res.status(400).json({ error: 'bad_seq' });
            var lim = Math.min(Math.max(parseInt(body.limit, 10) || 500, 1), 1000);
            return antworte(req, res, await db.rpc('aenderungen_seit', { p_user: userId, p_company: company, p_seq: seq, p_limit: lim }));
        }

        if (action === 'audit') {
            var aseq = body.seq == null ? 0 : Number(body.seq);
            if (!Number.isInteger(aseq) || aseq < 0) return res.status(400).json({ error: 'bad_seq' });
            var alim = Math.min(Math.max(parseInt(body.limit, 10) || 500, 1), 1000);
            return antworte(req, res, await db.rpc('audit_lesen', { p_user: userId, p_company: company, p_seq: aseq, p_limit: alim }));
        }

        if (action === 'push' || action === 'migrate') {
            var ops = body.ops;
            if (!Array.isArray(ops) || !ops.length) return res.status(400).json({ error: 'no_ops' });
            if (ops.length > MAX_OPS) return res.status(413).json({ error: 'too_many_ops', max: MAX_OPS });
            for (var i = 0; i < ops.length; i++) {
                var f = pruefeOp(ops[i]);
                if (f) return res.status(400).json({ error: 'bad_op', index: i, feld: f });
            }
            var umzug = action === 'migrate';
            var results = await schreibeGeordnet(userId, company, ops, umzug);
            var konflikt = results.some(function (r) { return r.status === 'konflikt'; });
            return res.status(konflikt ? 409 : 200).json({ results: results });
        }

        if (action === 'firma_anlegen') {
            return res.status(200).json(await db.rpc('firma_anlegen', {
                p_user: userId, p_company: company, p_name: String(body.name || '').slice(0, 200),
                p_rechtsform: body.rechtsform ? String(body.rechtsform).slice(0, 60) : null,
                p_land: String(body.land || 'DE').slice(0, 2).toUpperCase()
            }));
        }

        if (action === 'status') {
            var firmen = await db.rpc('firmen_lesen', { p_user: userId }) || [];
            var fa = firmen.filter(function (x) { return x.id === company; })[0];
            var stichtag = process.env.ALT_SYNC_STICHTAG || null; // Hinweis im Umzugsdialog, loescht nichts
            if (!fa) return res.status(200).json({ firma: false, freigabe: freigabe, stichtag: stichtag });
            var st = fa.rolle === 'owner'
                ? await db.rpc('umzug_stand', { p_user: userId, p_company: company, p_mit_audit: false }) : {};
            var mo = await db.rpc('firma_modus', { p_user: userId, p_company: company, p_server_fuehrt: null });
            return res.status(200).json({ firma: true, rolle: fa.rolle, seq: fa.seq, umgezogen_am: (st && st.umgezogen_am) || null,
                                          server_fuehrt: !!(mo && mo.server_fuehrt), freigabe: freigabe, stichtag: stichtag });
        }

        if (action === 'modus') {
            if (typeof body.server_fuehrt !== 'boolean') return res.status(400).json({ error: 'bad_modus' });
            return res.status(200).json(await db.rpc('firma_modus', { p_user: userId, p_company: company, p_server_fuehrt: body.server_fuehrt }));
        }

        if (action === 'nummer' && body.typ === 'eigenbeleg') {
            var anzahl = body.anzahl === undefined ? 1 : body.anzahl;
            if (!Number.isInteger(anzahl) || anzahl < 1 || anzahl > 500) return res.status(400).json({ error: 'bad_anzahl' });
            return res.status(200).json(await db.rpc('eb_nummern_vergeben', { p_user: userId, p_company: company, p_anzahl: anzahl }));
        }
        if (action === 'nummer' && body.typ === 'retoure') {
            return res.status(200).json(await db.rpc('retoure_nummer_vergeben', { p_user: userId, p_company: company }));
        }
        if (action === 'nummer') {
            var praefix = PRAEFIX[body.typ];
            if (!praefix) return res.status(400).json({ error: 'bad_typ' });
            return res.status(200).json(await db.rpc('nummer_vergeben', { p_user: userId, p_company: company, p_praefix: praefix }));
        }

        if (action === 'pruefsumme') {
            return res.status(200).json(await serverPruefsumme(userId, company));
        }

        if (action === 'migrate_commit') {
            var out = {};
            if (body.audit != null) {
                var texte = body.audit;
                if (!Array.isArray(texte) || texte.length > MAX_AUDIT) return res.status(400).json({ error: 'bad_audit' });
                for (var k = 0; k < texte.length; k++) {
                    var e = null;
                    if (typeof texte[k] === 'string') { try { e = JSON.parse(texte[k]); } catch (pe) {} }
                    if (!e || typeof e !== 'object' || Array.isArray(e) || e.id == null || String(e.id) === '')
                        return res.status(400).json({ error: 'bad_audit', index: k });
                }
                // Originaltext wortgleich als text[] — nicht über jsonb, dessen Schlüsselreihenfolge
                // die Browser-Prüfsumme bräche (s. Kopf der Migration).
                out.uebernommen = await db.rpc('audit_uebernehmen', { p_user: userId, p_company: company, p_eintraege: texte });
            }
            if (body.abschluss) {
                if (!/^[0-9a-f]{64}$/.test(String(body.pruefsumme || ''))) return res.status(400).json({ error: 'bad_pruefsumme' });
                var stand = await db.rpc('umzug_stand', { p_user: userId, p_company: company, p_mit_audit: true });
                if (stand && stand.umgezogen_am) return res.status(200).json(Object.assign(out, { status: 'vorhanden', umgezogen_am: stand.umgezogen_am }));
                var kette = Abbild.kettePruefen((stand && stand.audit) || []);
                var srv = await serverPruefsumme(userId, company);
                if (srv.pruefsumme !== body.pruefsumme) {
                    return res.status(409).json(Object.assign(out, { status: 'abweichung', server: srv, kette: kette }));
                }
                var text = umzugText(srv, kette, srv.pruefsumme, body.anker);
                var ab = await db.rpc('umzug_abschliessen', { p_user: userId, p_company: company, p_details: text });
                Object.assign(out, { status: ab && ab.status, server: srv, kette: kette, protokoll: text });
            }
            return res.status(200).json(out);
        }

        if (action === 'stb_einladen') {
            var code = 'STB-' + crypto.randomBytes(8).toString('hex').toUpperCase();
            var ttl  = Math.min(Math.max(parseInt(body.ttl_stunden, 10) || 72, 1), 168);
            var ein  = await db.rpc('stb_einladung_erstellen', {
                p_user: userId, p_company: company, p_code_hash: sha256(code), p_ttl_stunden: ttl
            });
            return res.status(200).json(Object.assign({ code: code }, ein));
        }

        if (action === 'stb_einloesen') {
            var rohCode = String(body.code || '').trim().toUpperCase();
            if (!/^STB-[0-9A-F]{16}$/.test(rohCode)) return res.status(400).json({ error: 'bad_code' });
            // Eigener enger Deckel gegen Code-Raten, je Nutzer und je IP (best-effort wie oben).
            if (rateOk) {
                try {
                    if (await store.rateHit('data:stb_einloesen:' + userId, STB_EINLOESEN_FENSTER) > STB_EINLOESEN_MAX
                        || await store.rateHit('data:stb_einloesen_ip:' + ip, STB_EINLOESEN_FENSTER) > STB_EINLOESEN_MAX)
                        return res.status(429).json({ error: 'rate_limited' });
                } catch (e) { await alertOps('data', 'stb-einloesen-rate-limit-open', e && e.message); }
            }
            return res.status(200).json(await db.rpc('stb_einladung_einloesen', {
                p_user: userId, p_code_hash: sha256(rohCode)
            }));
        }

        if (action === 'stb_liste') {
            return res.status(200).json(await db.rpc('stb_mitglieder_lesen', { p_user: userId, p_company: company }));
        }

        if (action === 'stb_einladungen_widerrufen') {
            return res.status(200).json(await db.rpc('stb_einladungen_widerrufen', { p_user: userId, p_company: company }));
        }

        if (action === 'stb_widerrufen') {
            var stbUser = String(body.stb_user || '').trim();
            if (!stbUser || stbUser.length > 100) return res.status(400).json({ error: 'bad_stb_user' });
            var weg = await db.rpc('stb_zugang_widerrufen', {
                p_user: userId, p_company: company, p_stb_user: stbUser
            });
            // Auch eine alte E2E-Freigabe (api/sync.js grant) beenden, sonst signiert
            // api/blob-upload.js diesem StB weiter Anhaenge. Gilt je Konto, nicht je Firma.
            await store.revokeGrant(userId, stbUser);
            return res.status(200).json(weg);
        }
    } catch (e) {
        return rpcFehler(res, e, 'RPC_' + String(action || '').toUpperCase());
    }
    return res.status(400).json({ error: 'bad_action' });
};

module.exports._test = { schreibeOp: schreibeOp, serverPruefsumme: serverPruefsumme, umzugText: umzugText, MAX_OPS: MAX_OPS, MAX_AUDIT: MAX_AUDIT };
