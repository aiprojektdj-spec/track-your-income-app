// Stackr — schmaler Supabase-Zugriff für api/ (PostgREST per fetch, kein supabase-js)
// =============================================================================
// Entscheidung E3 (2026-10-06): keine neue Abhängigkeit. Jede Speicheroperation ist
// eine Postgres-Funktion aus supabase/migrations/ und wird über /rest/v1/rpc/<name>
// aufgerufen — eine Anfrage, eine Transaktion.
//
// Env (Vercel, als Sensitive anlegen — trägt der User selbst ein):
//   SUPABASE_URL                https://<projekt>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY   Service-Key; umgeht RLS, darf NIE in den Browser
//
// Fehler tragen nur Funktionsname und HTTP-Status, nie den Antwort-Body: der kann
// bei PostgREST Parameterwerte wiederholen (siehe api/_log.js).
//
// Der Service-Key wird vor Gebrauch geprüft (Befund B3, plan/archiv/audit-supabase-
// security-2026-10-07.md): Steckt ein Zeichen darin, das in einem HTTP-Header ungültig ist (z. B.
// ein Zeilenumbruch MITTEN im Wert nach dem Kopieren), wirft fetch eine Meldung, die den
// vollen Wert wiederholt — und die landete über _log/alertOps in Log und Alarm-Mail. Ein
// solcher Wert gilt deshalb als nicht gesetzt; die Meldung nennt dann nur den Namen.
//
// Der Dateiname beginnt mit "_", damit Vercel sie NICHT als Route ausliefert.
// =============================================================================

function config() {
    return {
        url: (process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
        key: serviceKey()
    };
}

// Service-Key, oder '' wenn er fehlt oder ein Zeichen außerhalb von sichtbarem ASCII
// enthält (JWT und sb_secret_… bestehen nur daraus). Leerraum am Rand wird abgeschnitten,
// wie es fetch ohnehin täte.
function serviceKey() {
    var k = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    return /^[\x21-\x7e]+$/.test(k) ? k : '';
}

// Neue Keys (sb_secret_…) gehören nur in `apikey`; als Bearer lehnt Supabase sie ab.
// Der Legacy-service_role (JWT) braucht weiterhin beide Header.
function authHeaders(k) {
    return k.startsWith('sb_') ? { 'apikey': k } : { 'apikey': k, 'Authorization': 'Bearer ' + k };
}

function isConfigured() {
    var c = config();
    return !!(c.url && c.key);
}

// timeoutMs: optional, Default 8 s. Kürzer nur auf Fehlerpfaden (api/_alert.js), die
// den eigentlichen Request nicht aufhalten dürfen.
async function rpc(name, args, timeoutMs) {
    var c = config();
    var r = await fetch(c.url + '/rest/v1/rpc/' + name, {
        method:  'POST',
        headers: {
            ...authHeaders(c.key),
            'Content-Type':  'application/json',
            'Accept':        'application/json'
        },
        body:   JSON.stringify(args || {}),
        signal: AbortSignal.timeout(timeoutMs || 8000)
    });
    if (!r.ok) throw new Error('Supabase rpc ' + name + ' HTTP ' + r.status);
    // void-Funktionen antworten mit 204 bzw. leerem Body
    var text = await r.text();
    return text ? JSON.parse(text) : null;
}

module.exports = { rpc: rpc, isConfigured: isConfigured, serviceKey: serviceKey, authHeaders: authHeaders };
