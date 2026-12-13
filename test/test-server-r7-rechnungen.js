// R7 Regeln auf den Server, Modul Rechnungen (plan/server-umbau-2026-10-22.md, P3):
//   node test/test-server-r7-rechnungen.js
// =============================================================================
// Ohne Datenbank (Supabase/Whop über fetch gemockt):
//   1. 20261201000001_r7_rechnungen.sql folgt RLS-Weg E-A (Eigentümer stackr_app, set_config
//      zuerst, execute nur service_role bzw. Trigger nur stackr_app), freie Felder vollständig
//   2. api/data.js: action 'nummer' → nummer_vergeben mit Präfix; push von rech_dokumente setzt
//      p_nummer; 'gesperrt' trägt den Server-Stand
//   3. js/server-abbild.js: status 'storniert' → gesperrt_grund
//   4. Browser (echtes js/store.js + js/server-store.js): bei „Server führt“ kommt die Nummer
//      vom Server, ohne Antwort wird nicht lokal nummeriert; 'gesperrt' → Server-Stand gilt
//
// Gegen echte Datenbank (Preview-Branch, siehe plan Abschnitt 7 R7), Prüfliste:
//   a) nummer_vergeben: Start nach Umzug = max(Zähler, höchste Nummer) + 1, lückenlos,
//      belegte Nummer übersprungen, Audit-Eintrag 'nummer_vergeben', Nicht-Owner 42501
//   b) closed_years/ust_perioden → perioden, Wiederöffnen
//   c) versendete/stornierte/festgeschriebene Rechnung: Inhalt → gesperrt, Status/Zahlung → ok,
//      storniert → zurück abgelehnt, Löschen abgelehnt; jede Schreibung mit Audit-Eintrag
// =============================================================================
'use strict';
const assert = require('assert');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { ladeModule } = require('./_lade-module.js');

const ROOT = path.join(__dirname, '..');
const MIG  = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261201000001_r7_rechnungen.sql'), 'utf8').replace(/--[^\n]*/g, '');
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };

// ── 1. Migration ──────────────────────────────────────────────────────────────
const nv = /create or replace function nummer_vergeben\(p_user text, p_company text, p_praefix text\)([\s\S]*?)end \$\$;/.exec(MIG);
assert.ok(nv, 'nummer_vergeben fehlt');
assert.ok(/security definer/.test(nv[1]) && /set search_path = public, pg_temp/.test(nv[1]));
assert.ok(/begin\s+perform set_config\('stackr\.user', p_user, true\);/.test(nv[1]), 'set_config als erste Anweisung');
assert.ok(/for update/.test(nv[1]), 'Zeilensperre auf nummernkreise');
assert.ok(/insert into audit_log[\s\S]*'nummer_vergeben'/.test(nv[1]), 'Audit in derselben Funktion');
assert.ok(/ist_owner\(/.test(nv[1]), 'nur Owner');
assert.ok(/length\(v_n::text\) >= v_pad/.test(nv[1]), 'lpad schneidet lange Nummern nicht ab');
for (const f of ['nummer_vergeben(text, text, text)', 'perioden_aus_settings()', 'rech_freie_felder()', 'records_gobd_sperre()'])
    assert.ok(MIG.includes('alter function ' + f) && new RegExp('alter function ' + f.replace(/[()]/g, '\\$&') + '\\s+owner to stackr_app').test(MIG), 'Eigentümer ' + f);
assert.ok(/revoke all on function nummer_vergeben\(text, text, text\) from public, anon, authenticated;/.test(MIG));
assert.ok(/grant execute on function nummer_vergeben\(text, text, text\) to service_role;/.test(MIG));
for (const f of ['perioden_aus_settings()', 'rech_freie_felder()', 'records_gobd_sperre()']) {
    assert.ok(new RegExp('revoke all on function ' + f.replace(/[()]/g, '\\$&') + '\\s+from public, anon, authenticated, service_role;').test(MIG), 'kein service_role: ' + f);
    assert.ok(!new RegExp('grant execute on function ' + f.replace(/[()]/g, '\\$&') + '\\s+to service_role').test(MIG));
}
assert.ok(/after insert or update on settings\s+for each row when \(new\.key in \('closed_years', 'ust_perioden'\)\)/.test(MIG));
// Ablauf-Felder, die der Browser an gestellten Rechnungen setzt (Status, Zahlung, Mahnung,
// Storno, Stempel) — fehlt eines, lehnt der Server einen erlaubten Vorgang ab.
const frei = /array\[([\s\S]*?)\]/.exec(/function rech_freie_felder\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/.exec(MIG)[1])[1]
    .split(',').map(s => s.trim().replace(/'/g, ''));
for (const f of ['status', 'versendet', 'versandDatum', 'bezahltAm', 'verkaufsplattform', 'teilzahlungen', 'mahnungen',
                 'storniertAm', 'stornoGrund', 'stornoRechnungId', 'stornoModell', 'statusVorStorno', '_storniert',
                 '_convertedToInvoiceId', 'updatedAt', '_dev', '_checksum'])
    assert.ok(frei.includes(f), 'freies Feld ' + f);
for (const f of ['positionen', 'nummer', 'datum', 'kundeId', 'typ', 'lieferdatum', 'isKlein'])
    assert.ok(!frei.includes(f), 'Inhalt bleibt gesperrt: ' + f);
// Stempel aus Store._stampRecord und Ablauf-Zuweisungen im Rechnungsbuch sind abgedeckt
const stamp = /_stampRecord\(record\) \{([\s\S]*?)\n    \},/.exec(fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8'))[1];
for (const m of stamp.matchAll(/record\.(\w+) =/g)) assert.ok(frei.includes(m[1]), 'Stempel ' + m[1]);
const sperre = /function records_gobd_sperre\(\)([\s\S]*?)end \$\$;/.exec(MIG)[1];
assert.ok(/old\.art = 'rech_dokumente'/.test(sperre) && /in \('versendet', 'bezahlt'\)/.test(sperre), 'S2: versendet/bezahlt sperren');
assert.ok(/new\.data->>'status' is distinct from 'storniert'/.test(sperre), 'storniert bleibt storniert');
assert.ok(/periode_festgeschrieben\(old\.company_id, old\.datum\)/.test(sperre));
ok('Migration: RLS-Weg E-A, Sperre und freie Felder');

// ── 3. Spalten ────────────────────────────────────────────────────────────────
const Abbild = require('../js/server-abbild.js');
assert.strictEqual(Abbild.spalten({ status: 'storniert' }).gesperrt_grund, 'storniert');
assert.strictEqual(Abbild.spalten({ status: 'versendet' }).gesperrt_grund, null);
assert.strictEqual(Abbild.spalten({ storniert: true }).gesperrt_grund, 'storniert');
ok('Spalten: status storniert sperrt');

// ── 2. Endpunkt ───────────────────────────────────────────────────────────────
for (const key of ['STORAGE_BACKEND', 'STORAGE_MIRROR', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'SYNC_OWNER_IDS', 'SYNC_OWNER_USERNAMES', 'WHOP_API_KEY']) delete process.env[key];
process.env.SUPABASE_URL = 'http://sb.mock';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
let rpcs = [], antwort = {};
global.fetch = async (url, opts) => {
    if (url.startsWith('http://sb.mock/rest/v1/rpc/')) {
        const name = url.split('/').pop(), args = JSON.parse(opts.body);
        rpcs.push({ name, args });
        const a = antwort[name];
        const v = typeof a === 'function' ? a(args) : (a === undefined ? null : a);
        return { ok: true, status: 200, text: async () => (v === null ? '' : JSON.stringify(v)) };
    }
    if (url.includes('/oauth/userinfo')) return { ok: true, json: async () => ({ sub: 'user_1', preferred_username: 'u1' }) };
    if (url.includes('/me/has_access/')) return { ok: true, status: 200, json: async () => ({ valid: true }) };
    return { ok: false, status: 404 };
};
const handler = require('../api/data.js');
function mkRes() { const r = { code: 0, body: null }; r.setHeader = () => {}; r.status = (c) => { r.code = c; return { json: (b) => { r.body = b; return r; }, end: () => r }; }; return r; }
async function call(body) { const res = mkRes(); await handler({ method: 'POST', headers: { authorization: 'Bearer tok' }, body }, res); return res; }

// ── 4. Browser ────────────────────────────────────────────────────────────────
function geraet(serverAntwort) {
    const ls = new Map(), mem = { meta: {}, out: {} }, toasts = [], nav = { onLine: true }, anfragen = [];
    const ctx = ladeModule(['js/store.js', 'js/server-meldungen.js', 'js/server-abbild.js', 'js/server-store.js'], {
        localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
        fetch: async (url, o) => {
            const b = JSON.parse(o.body); anfragen.push(b);
            const r = serverAntwort(b);
            return { status: r.status || 200, json: async () => r.json };
        },
        setTimeout: () => 0, clearTimeout: () => {}, crypto: crypto.webcrypto, TextEncoder, navigator: nav,
        document: { addEventListener() {}, readyState: 'complete' },
        Utils: { showToast: (t) => toasts.push(t) }
    });
    ctx.ServerStore._speicher = {
        getMeta: async (c) => (mem.meta[c] ? JSON.parse(JSON.stringify(mem.meta[c])) : null), putMeta: async (c, m) => { mem.meta[c] = JSON.parse(JSON.stringify(m)); },
        alleOps: async () => Object.values(mem.out), putOps: async (l) => l.forEach((e) => { mem.out[e.k] = e; }),
        ersetzeOps: async (l) => l.forEach((e) => { mem.out[e.k] = e; }),
        loescheOps: async (l) => l.forEach((e) => { delete mem.out[e.k]; })
    };
    ctx.Store._cache = {};
    ctx.Store._companyId = 'co_f';
    ls.set('stackr_server_spiegel', JSON.stringify(['co_f']));
    return { Store: ctx.Store, SS: ctx.ServerStore, toasts, nav, anfragen, ls };
}

(async () => {
    // ── 2. Endpunkt ──
    antwort = { sync_auth_cache_get: { user_id: 'user_1', pro: true }, nummer_vergeben: { nummer: 'RE-2026-007' } };
    let res = await call({ action: 'nummer', company: 'co_f', typ: 'rechnung' });
    assert.strictEqual(res.code, 200);
    assert.strictEqual(res.body.nummer, 'RE-2026-007');
    const nr = rpcs.find(r => r.name === 'nummer_vergeben');
    assert.deepStrictEqual(nr.args, { p_user: 'user_1', p_company: 'co_f', p_praefix: 'RE' });
    for (const [typ, p] of [['angebot', 'AN'], ['gutschrift', 'GU'], ['stornorechnung', 'SR']]) {
        rpcs = []; await call({ action: 'nummer', company: 'co_f', typ });
        assert.strictEqual(rpcs.find(r => r.name === 'nummer_vergeben').args.p_praefix, p);
    }
    rpcs = [];
    assert.strictEqual((await call({ action: 'nummer', company: 'co_f', typ: 'quatsch' })).code, 400);
    assert.ok(!rpcs.some(r => r.name === 'nummer_vergeben'));
    ok('Endpunkt: action nummer → nummer_vergeben mit Präfix, unbekannter Typ 400');

    rpcs = [];
    antwort.datensatz_schreiben = { status: 'ok', version: 1, seq: 3 };
    await call({ action: 'push', company: 'co_f', ops: [
        { t: 'r', art: 'rech_dokumente', id: 'i1', data: { id: 'i1', nummer: 'RE-2026-007', datum: '2026-12-01' } },
        { t: 'r', art: 'sales', id: 's1', data: { id: 's1', nummer: 'X' } }] });
    const ds = rpcs.filter(r => r.name === 'datensatz_schreiben');
    assert.strictEqual(ds.find(r => r.args.p_art === 'rech_dokumente').args.p_nummer, 'RE-2026-007');
    assert.strictEqual(ds.find(r => r.args.p_art === 'sales').args.p_nummer, null);
    assert.ok(ds.every(r => r.args.p_kreis === null));

    rpcs = [];
    antwort.datensatz_schreiben = { status: 'gesperrt', grund: 'GoBD: Rechnung gesperrt (storniert)' };
    antwort.datensatz_lesen = { data: { id: 'i1', status: 'storniert' }, version: 4, geloescht: false };
    res = await call({ action: 'push', company: 'co_f', ops: [{ t: 'r', art: 'rech_dokumente', id: 'i1', data: { id: 'i1', status: 'offen' }, version: 4 }] });
    assert.strictEqual(res.code, 200);
    assert.deepStrictEqual(res.body.results[0], { t: 'r', art: 'rech_dokumente', id: 'i1', status: 'gesperrt',
        grund: 'GoBD: Rechnung gesperrt (storniert)', data: { id: 'i1', status: 'storniert' }, version: 4, geloescht: false });
    ok('Endpunkt: p_nummer nur für rech_dokumente, gesperrt mit Server-Stand');

    // ── 4. Browser: Nummer vom Server ──
    let G = geraet((b) => b.action === 'nummer' ? { json: { nummer: b.typ === 'stornorechnung' ? 'SR-2026-0003' : 'RE-2026-012' } } : { json: {} });
    G.Store._cache['co_f__rechnungsbuch_invoice_counter'] = JSON.stringify({ RE: 2, _year: 2026 });
    // Browser führt: lokale Vergabe wie bisher
    const lokal = await G.Store.nextRechInvoiceNumber('rechnung');
    assert.ok(/^RE-\d{4}-\d{3}$/.test(lokal) && !G.anfragen.some(b => b.action === 'nummer'), 'P1: lokal');
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    assert.strictEqual(await G.Store.nextRechInvoiceNumber('rechnung'), 'RE-2026-012');
    assert.deepStrictEqual(G.anfragen.filter(b => b.action === 'nummer').map(b => [b.company, b.typ]), [['co_f', 'rechnung']]);
    assert.strictEqual(await G.Store.nextStornoNumber(), 'SR-2026-0003');
    const zaehler = JSON.parse(G.Store._cache['co_f__rechnungsbuch_invoice_counter']);
    assert.strictEqual(zaehler.RE, 12, 'Vorschau-Zähler nachgezogen');
    assert.strictEqual(zaehler.SR, 3);
    ok('Browser: bei „Server führt“ vergibt der Server (Rechnung und Storno), Zähler für die Vorschau');

    // ohne Antwort: Fehler, keine lokale Ersatznummer
    G = geraet(() => ({ status: 502, json: { error: 'db_fehler' } }));
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    await assert.rejects(() => G.Store.nextRechInvoiceNumber('rechnung'), /konnte nicht vergeben werden/);
    assert.ok(G.toasts.some(t => /Nichts wurde gespeichert/.test(t)));
    assert.strictEqual(G.Store._cache['co_f__rechnungsbuch_invoice_counter'], undefined, 'kein lokaler Zähler verbraucht');
    G.nav.onLine = false;
    await assert.rejects(() => G.Store.nextRechInvoiceNumber('rechnung'), /Offline/);
    ok('Browser: Server-Fehler oder offline → kein Speichern mit eigener Nummer');

    // ── 4. Browser: gesperrt → Server-Stand gilt ──
    const serverDoc = { id: 'i1', nummer: 'RE-2026-001', status: 'storniert', positionen: [{ menge: 1 }] };
    G = geraet((b) => {
        if (b.action === 'push') return { json: { results: b.ops.map((op) => op.t === 'r'
            ? { status: 'gesperrt', grund: 'GoBD: Rechnung gesperrt (storniert)', data: serverDoc, version: 3, geloescht: false }
            : { status: 'ok', version: 1 }) } };
        return { json: {} };
    });
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    G.Store.syncApplyKeys = (neu) => Object.assign(G.Store._cache, neu);
    G.Store._cache['co_f__rechnungsbuch_dokumente'] = JSON.stringify([Object.assign({}, serverDoc, { status: 'offen', positionen: [{ menge: 5 }] })]);
    G.SS.notiere('co_f__rechnungsbuch_dokumente');
    await G.SS.verarbeite();
    const doc = JSON.parse(G.Store._cache['co_f__rechnungsbuch_dokumente'])[0];
    assert.strictEqual(doc.status, 'storniert');
    assert.strictEqual(doc.positionen[0].menge, 1, 'Server-Stand übernommen');
    assert.ok(G.toasts.some(t => /storniert/.test(t)), 'Alltagstext statt GoBD-Rohtext');
    ok('Browser: gesperrte Änderung → Server-Stand übernommen, mit Hinweis');

    // rechnungen/index.html lädt den Server-Spiegel (sonst vergäbe die Seite lokal)
    const html = fs.readFileSync(path.join(ROOT, 'rechnungen/index.html'), 'utf8');
    assert.ok(html.indexOf('../js/server-abbild.js') > html.indexOf('../js/store.js') && html.indexOf('../js/server-store.js') > html.indexOf('../js/server-abbild.js'));
    ok('Rechnungsbuch-Seite lädt server-abbild.js und server-store.js');

    console.log('\n' + pass + '/8 Prüfungen bestanden ✅');
})().catch((e) => { console.error(e); process.exit(1); });
