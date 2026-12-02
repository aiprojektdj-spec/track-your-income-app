// Zählt Cloud-Stände in Redis, die noch aus der Zeit vor AAD stammen können (Fund R7)
// =============================================================================
//   node scripts/zaehle-alt-chiffrat.js
//
// Nur lesend: an Redis gehen ausschließlich SCAN und GET, an den Dateispeicher nur HEAD
// (dazu ein GET auf die Bucket-Daten, um den Zugang zu prüfen).
// Gibt nur Anzahlen aus, nie Nutzer-IDs, Firmen-IDs, URLs oder Inhalte.
//
// Env:  KV_REST_API_URL  und  KV_REST_API_READ_ONLY_TOKEN
//       (Ersatz: KV_REST_API_TOKEN bzw. UPSTASH_REDIS_REST_URL/_TOKEN)
//       Optional für Dateien in Supabase: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// Ob AAD benutzt wurde, sieht der Server nicht. updatedAt setzt aber der Server bei jedem
// Push, und seit 2026-08-09 schreibt jeder Push mit AAD. Grenze 2026-09-01 = Puffer für
// Tabs mit altem Code. Exit 0: nichts Altes und keine Datei fehlt, 1: sonst, 2: Fehler.
// =============================================================================
'use strict';
const path = require('path');
const { keyOf } = require(path.join(__dirname, '..', 'api', '_storage.js'));

const URL_  = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOKEN = process.env.KV_REST_API_READ_ONLY_TOKEN || process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const SB    = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SBKEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SICHER_ALT  = Date.parse('2026-08-09T00:00:00Z');
const VERDAECHTIG = Date.parse('2026-09-01T00:00:00Z');
const KEY_RE = /^sync:([^:]+):(__account|co_[a-z0-9_]+)$/;   // schließt sync:rl: und sync:iprl: aus

async function redis(...cmd) {
    const r = await fetch(URL_, { method: 'POST', body: JSON.stringify(cmd), signal: AbortSignal.timeout(20000),
        headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' } });
    const j = await r.json().catch(() => ({}));
    // Nur den Befehl nennen: Schlüsselnamen enthalten Nutzer-IDs
    if (!r.ok || j.error) throw new Error('Redis ' + cmd[0] + ' HTTP ' + r.status);
    return j.result;
}

async function head(url, headers, method) {
    try {
        const r = await fetch(url, { method: method || 'HEAD', headers: headers || {}, redirect: 'error', signal: AbortSignal.timeout(20000) });
        // Supabase antwortet auf HEAD je nach Version mit 400 statt 404
        return r.ok ? 'da' : (r.status === 404 || (headers && r.status === 400)) ? 'fehlt' : 'unklar';
    } catch (e) { return 'unklar'; }
}

// Wie api/_storage.js sign(): Kopie in Supabase oder, bei Vercel-Referenz, das alte Objekt.
async function dateiStatus(ref) {
    const key = keyOf(ref);
    if (!key) return 'unklar';
    let sb = 'unklar';
    if (SB && SBKEY) sb = await head(SB + '/storage/v1/object/authenticated/attachments/' + key.split('/').map(encodeURIComponent).join('/'),
        { apikey: SBKEY, Authorization: 'Bearer ' + SBKEY });
    if (sb === 'da' || ref.startsWith('sb:')) return sb;
    // Fehlt sie bei Vercel, kann sie noch in Supabase liegen: ohne Antwort von dort bleibt es unklar
    const v = await head(ref);
    return v === 'fehlt' ? sb : v;
}

(async () => {
    if (!URL_ || !TOKEN) throw new Error('KV_REST_API_URL und KV_REST_API_READ_ONLY_TOKEN fehlen');
    const keys = new Set();
    let cursor = '0';
    do {
        const [next, teil] = await redis('SCAN', cursor, 'MATCH', 'sync:*', 'COUNT', '500');
        teil.forEach(k => { if (KEY_RE.test(k)) keys.add(k); });
        cursor = String(next);
    } while (cursor !== '0');
    if (!keys.size) throw new Error('Kein einziger Cloud-Stand gefunden: falsche Datenbank?');

    // Ein falscher Schlüssel sähe bei HEAD aus wie eine fehlende Datei, deshalb vorab prüfen
    if (SB && SBKEY && await head(SB + '/storage/v1/bucket/attachments', { apikey: SBKEY, Authorization: 'Bearer ' + SBKEY }, 'GET') !== 'da')
        throw new Error('Supabase-Zugang funktioniert nicht (SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY prüfen)');

    const n = { alt: 0, verdacht: 0, neu: 0, ohneDatum: 0, weg: 0 };
    const konten = new Set(), dateien = { da: 0, fehlt: 0, unklar: 0 }, altDateien = { da: 0, fehlt: 0, unklar: 0 };
    for (const k of keys) {
        const roh = await redis('GET', k);
        if (roh == null) { n.weg++; continue; }   // zwischen SCAN und GET gelöscht
        let o = null;
        try { o = JSON.parse(roh); } catch (e) { /* zählt als ohne Datum */ }
        const t = o && Number(o.updatedAt);
        const art = !t ? 'ohneDatum' : t < SICHER_ALT ? 'alt' : t < VERDAECHTIG ? 'verdacht' : 'neu';
        n[art]++;
        if (art !== 'neu') konten.add(k.match(KEY_RE)[1]);
        if (o && o.blobUrl) {
            const s = await dateiStatus(o.blobUrl);
            dateien[s]++;
            if (art !== 'neu') altDateien[s]++;
        }
    }
    const offen = n.alt + n.verdacht + n.ohneDatum;
    const zeile = d => d.da + ' vorhanden, ' + d.fehlt + ' fehlen, ' + d.unklar + ' unklar';
    console.log('Cloud-Stände gesamt:                ' + (keys.size - n.weg));
    console.log('  vor 09.08.2026 (sicher ohne AAD): ' + n.alt);
    console.log('  09.08. bis 31.08.2026 (Verdacht): ' + n.verdacht);
    console.log('  ohne lesbares Datum (Verdacht):   ' + n.ohneDatum);
    console.log('  ab 01.09.2026 (in Ordnung):       ' + n.neu);
    console.log('Betroffene Konten:                  ' + konten.size);
    console.log('Ausgelagerte Dateien gesamt:        ' + zeile(dateien));
    console.log('  davon bei alten Ständen:          ' + zeile(altDateien));
    if (dateien.unklar && !(SB && SBKEY)) console.log('Hinweis: unklar heißt hier meist, dass die Supabase-Env fehlt.');
    process.exitCode = offen || dateien.fehlt ? 1 : 0;
})().catch(e => { console.error('Abbruch: ' + e.message); process.exitCode = 2; });
