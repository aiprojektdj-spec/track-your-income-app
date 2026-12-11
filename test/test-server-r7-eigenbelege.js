// R7 Regeln auf den Server, Modul Eigenbelege (plan/server-umbau-2026-10-22.md, P3):
//   node test/test-server-r7-eigenbelege.js
// =============================================================================
// Ohne Datenbank (Supabase/Whop über fetch gemockt):
//   1. 20261201000002_r7_eigenbelege.sql: RLS-Weg E-A (Eigentümer stackr_app, set_config zuerst,
//      execute nur service_role), Präfix/Reset aus eb_einstellungen, Audit je Nummer, 1–500
//   2. api/data.js: action 'nummer' typ 'eigenbeleg' → eb_nummern_vergeben mit anzahl;
//      push von eb_belege setzt p_nummer = id
//   3. js/server-abbild.js: belegDatum → Spalte datum (Periodensperre, E3), storniert sperrt
//   4. Browser (echtes js/store.js + js/server-store.js + EB aus eigenbelege/js/app.js):
//      bei „Server führt“ kommen die Nummern vom Server (1 bzw. n auf einmal), ohne Antwort
//      keine lokale Nummer; offline nur lesen (E4); CSV-Import nimmt vorab gezogene Nummern
//
// Gegen echte Datenbank (Preview-Branch, siehe plan Abschnitt 7 R7), Prüfliste:
//   a) eb_nummern_vergeben: Start nach Umzug = max(num aus eb_naechste_nummer, höchste
//      Nummer + 1), Präfix aus eb_einstellungen, jahresReset false → Kreis 'eb', belegte Nummer
//      übersprungen, n Nummern lückenlos, je Nummer Audit 'nummer_vergeben', Nicht-Owner 42501
//   b) Eigenbeleg mit belegDatum in festgeschriebener Periode: Ändern/Löschen abgelehnt;
//      storniert: Ändern abgelehnt; offener Beleg: Storno ok; jede Schreibung mit Audit-Eintrag
// =============================================================================
'use strict';
const assert = require('assert');
const fs     = require('fs');
const path   = require('path');
const vm     = require('vm');
const crypto = require('crypto');
const { ladeModule } = require('./_lade-module.js');

const ROOT = path.join(__dirname, '..');
const MIG  = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261201000002_r7_eigenbelege.sql'), 'utf8').replace(/--[^\n]*/g, '');
let pass = 0;
const j = (x) => JSON.parse(JSON.stringify(x));   // vm-Kontext: eigene Array-Prototypen
const ok = (m) => { pass++; console.log('✓ ' + m); };

// ── 1. Migration ──────────────────────────────────────────────────────────────
const fn = /create or replace function eb_nummern_vergeben\(p_user text, p_company text, p_anzahl integer\)([\s\S]*?)end \$\$;/.exec(MIG);
assert.ok(fn, 'eb_nummern_vergeben fehlt');
const f = fn[1];
assert.ok(/security definer/.test(f) && /set search_path = public, pg_temp/.test(f));
assert.ok(/begin\s+perform set_config\('stackr\.user', p_user, true\);/.test(f), 'set_config als erste Anweisung');
assert.ok(/ist_owner\(/.test(f), 'nur Owner');
assert.ok(/p_anzahl < 1 or p_anzahl > 500/.test(f), 'Anzahl 1–500');
assert.ok(/for update/.test(f) && /pg_advisory_xact_lock/.test(f), 'Zeilen- und Anlegesperre');
assert.ok(/for i in 1 \.\. p_anzahl loop[\s\S]*insert into audit_log[\s\S]*'nummer_vergeben', 'eb_belege'[\s\S]*end loop;/.test(f), 'Audit je Nummer');
assert.ok(/s\.key = 'eb_einstellungen'/.test(f) && /v_einst->>'prefix'/.test(f) && /v_einst->>'jahresReset'/.test(f), 'Präfix/Reset aus den Einstellungen');
assert.ok(/regexp_replace\(coalesce\(v_einst->>'prefix', ''\), '\[\^A-Za-z0-9-\]', '', 'g'\), 12\)/.test(f), 'Präfix bereinigt wie im Browser');
assert.ok(/s\.key = 'eb_naechste_nummer'/.test(f), 'Startwert aus dem Browser-Zähler');
assert.ok(/'eb_' \|\| v_jahr else 'eb'/.test(f), 'Kreis je Jahr bzw. ohne Reset durchgehend');
assert.ok(/length\(v_n::text\) >= 3/.test(f), 'lpad schneidet lange Nummern nicht ab');
assert.ok(/alter function eb_nummern_vergeben\(text, text, integer\) owner to stackr_app;/.test(MIG));
assert.ok(/revoke all on function eb_nummern_vergeben\(text, text, integer\) from public, anon, authenticated;/.test(MIG));
assert.ok(/grant execute on function eb_nummern_vergeben\(text, text, integer\) to service_role;/.test(MIG));
assert.ok(!/records_gobd_sperre/.test(MIG), 'E3: Trigger bleibt unverändert');
// Präfix-Bereinigung im Browser ist dieselbe
const ebSrc = fs.readFileSync(path.join(ROOT, 'eigenbelege/js/app.js'), 'utf8');
assert.ok(ebSrc.includes(".replace(/[^A-Za-z0-9\\-]/g,'').slice(0,12) || 'EB'"), 'Browser-Präfixregel unverändert');
ok('Migration: RLS-Weg E-A, Präfix/Reset/Startwert, Audit je Nummer');

// ── 3. Spalten ────────────────────────────────────────────────────────────────
const Abbild = require('../js/server-abbild.js');
assert.strictEqual(Abbild.spalten({ id: 'EB-2026-001', belegDatum: '2026-03-04' }).datum, '2026-03-04');
assert.strictEqual(Abbild.spalten({ belegDatum: '2026-02-30' }).datum, null);
assert.strictEqual(Abbild.spalten({ datum: '2026-01-01', belegDatum: '2026-03-04' }).datum, '2026-01-01');
assert.strictEqual(Abbild.spalten({ belegDatum: '2026-03-04', storniert: true }).gesperrt_grund, 'storniert');
ok('Spalten: belegDatum → datum, storniert sperrt');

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
// EB-Objekt aus eigenbelege/js/app.js (Kopf bis Ende von const EB) — die Seite selbst braucht DOM
const ebKopf = ebSrc.slice(0, ebSrc.indexOf('\n};', ebSrc.indexOf('const EB = {')) + 3).replace(/^const EB =/m, 'var EB =');
function geraet(serverAntwort) {
    const ls = new Map(), mem = { meta: {}, out: {} }, toasts = [], nav = { onLine: true }, anfragen = [];
    const localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
    const ctx = ladeModule(['js/store.js', 'js/server-meldungen.js', 'js/server-abbild.js', 'js/server-store.js'], {
        localStorage,
        fetch: async (url, o) => {
            const b = JSON.parse(o.body); anfragen.push(b);
            const r = serverAntwort(b);
            return { status: r.status || 200, json: async () => r.json };
        },
        setTimeout: () => 0, clearTimeout: () => {}, crypto: crypto.webcrypto, TextEncoder, navigator: nav,
        document: { addEventListener() {}, readyState: 'complete' },
        Utils: { showToast: (t) => toasts.push(t) }
    });
    vm.runInContext(ebKopf, ctx, { filename: 'eigenbelege/js/app.js (EB)' });
    ctx.ServerStore._speicher = {
        getMeta: async (c) => (mem.meta[c] ? JSON.parse(JSON.stringify(mem.meta[c])) : null), putMeta: async (c, m) => { mem.meta[c] = JSON.parse(JSON.stringify(m)); },
        alleOps: async () => Object.values(mem.out), putOps: async (l) => l.forEach((e) => { mem.out[e.k] = e; }),
        ersetzeOps: async (l) => l.forEach((e) => { mem.out[e.k] = e; }),
        loescheOps: async (l) => l.forEach((e) => { delete mem.out[e.k]; })
    };
    ctx.Store._cache = {};
    ctx.Store._idbPut = () => {};
    ctx.Store._companyId = 'co_f';
    ls.set('oyi_active_company', 'co_f');
    ls.set('stackr_server_spiegel', JSON.stringify(['co_f']));
    return { Store: ctx.Store, SS: ctx.ServerStore, EB: ctx.EB, toasts, nav, anfragen, ls };
}

(async () => {
    // ── 2. Endpunkt ──
    antwort = { sync_auth_cache_get: { user_id: 'user_1', pro: true }, eb_nummern_vergeben: { nummern: ['EB-2026-004', 'EB-2026-005'] } };
    let res = await call({ action: 'nummer', company: 'co_f', typ: 'eigenbeleg', anzahl: 2 });
    assert.strictEqual(res.code, 200);
    assert.deepStrictEqual(res.body.nummern, ['EB-2026-004', 'EB-2026-005']);
    assert.deepStrictEqual(rpcs.find(r => r.name === 'eb_nummern_vergeben').args, { p_user: 'user_1', p_company: 'co_f', p_anzahl: 2 });
    assert.ok(!rpcs.some(r => r.name === 'nummer_vergeben'));
    rpcs = [];
    await call({ action: 'nummer', company: 'co_f', typ: 'eigenbeleg' });
    assert.strictEqual(rpcs.find(r => r.name === 'eb_nummern_vergeben').args.p_anzahl, 1, 'ohne anzahl: 1');
    for (const a of [0, 501, 1.5, '2', null]) {
        rpcs = [];
        assert.strictEqual((await call({ action: 'nummer', company: 'co_f', typ: 'eigenbeleg', anzahl: a })).code, 400, 'anzahl ' + a);
        assert.ok(!rpcs.some(r => r.name === 'eb_nummern_vergeben'));
    }
    ok('Endpunkt: typ eigenbeleg → eb_nummern_vergeben, anzahl 1–500, sonst 400');

    rpcs = [];
    antwort.datensatz_schreiben = { status: 'ok', version: 1, seq: 3 };
    await call({ action: 'push', company: 'co_f', ops: [
        { t: 'r', art: 'eb_belege', id: 'EB-2026-004', data: { id: 'EB-2026-004', belegDatum: '2026-11-30' } },
        { t: 'r', art: 'rech_dokumente', id: 'i1', data: { id: 'i1', nummer: 'RE-2026-007' } },
        { t: 'r', art: 'sales', id: 's1', data: { id: 's1' } }] });
    const ds = rpcs.filter(r => r.name === 'datensatz_schreiben');
    const eb = ds.find(r => r.args.p_art === 'eb_belege').args;
    assert.strictEqual(eb.p_nummer, 'EB-2026-004');
    assert.strictEqual(eb.p_datum, '2026-11-30', 'Periodensperre bekommt das Belegdatum');
    assert.strictEqual(ds.find(r => r.args.p_art === 'rech_dokumente').args.p_nummer, 'RE-2026-007', 'Rechnungen unverändert');
    assert.strictEqual(ds.find(r => r.args.p_art === 'sales').args.p_nummer, null);
    ok('Endpunkt: push eb_belege mit p_nummer = id und p_datum = belegDatum');

    // ── 4. Browser: Nummer vom Server ──
    let zug = 0;
    let G = geraet((b) => b.action === 'nummer'
        ? { json: { nummern: Array.from({ length: b.anzahl }, () => 'EB-2026-' + String(40 + (++zug)).padStart(3, '0')) } }
        : { json: {} });
    // Browser führt: lokal wie bisher
    assert.deepStrictEqual(j(await G.EB.neueIds(1)), ['EB-' + new Date().getFullYear() + '-001']);
    assert.ok(!G.anfragen.some(b => b.action === 'nummer'), 'P1: lokal');
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    assert.deepStrictEqual(j(await G.EB.neueIds(1)), ['EB-2026-041']);
    assert.deepStrictEqual(j(await G.EB.neueIds(3)), ['EB-2026-042', 'EB-2026-043', 'EB-2026-044']);
    assert.deepStrictEqual(G.anfragen.filter(b => b.action === 'nummer').map(b => [b.company, b.typ, b.anzahl]),
        [['co_f', 'eigenbeleg', 1], ['co_f', 'eigenbeleg', 3]], 'CSV: eine Anfrage für alle');
    assert.deepStrictEqual(JSON.parse(G.Store._cache['co_f__eigenbelege_naechste_nummer']), { year: 2026, num: 45 }, 'Vorschau-Zähler nachgezogen');
    ok('Browser: bei „Server führt“ vergibt der Server (1 bzw. n auf einmal), Zähler für die Vorschau');

    // ohne Antwort: Fehler, keine lokale Ersatznummer
    G = geraet((b) => b.action === 'nummer' ? { json: { nummern: ['EB-2026-001'] } } : { json: {} });
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    await assert.rejects(() => G.EB.neueIds(2), /konnte nicht vergeben werden/, 'falsche Anzahl');
    G = geraet(() => ({ status: 502, json: { error: 'db_fehler' } }));
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    await assert.rejects(() => G.EB.neueIds(1), /konnte nicht vergeben werden/);
    assert.ok(G.toasts.some(t => /Nichts wurde gespeichert/.test(t)));
    assert.strictEqual(G.Store._cache['co_f__eigenbelege_naechste_nummer'], undefined, 'kein lokaler Zähler verbraucht');
    G.nav.onLine = false;
    await assert.rejects(() => G.EB.neueIds(1), /Offline/);
    ok('Browser: Server-Fehler oder offline → keine eigene Nummer');

    // E4: offline nur lesen — saveBelege schreibt nicht
    G.Store._cache['co_f__eigenbelege_belege'] = JSON.stringify([{ id: 'EB-2026-001' }]);
    assert.throws(() => G.EB.saveBelege([{ id: 'EB-2026-001', storniert: true }]), /Nur lesen/);
    assert.ok(!JSON.parse(G.Store._cache['co_f__eigenbelege_belege'])[0].storniert);
    G.nav.onLine = true;
    G.EB.saveBelege([{ id: 'EB-2026-001', storniert: true }]);
    assert.ok(JSON.parse(G.Store._cache['co_f__eigenbelege_belege'])[0].storniert, 'online wird gespeichert');
    ok('Browser: offline bei „Server führt“ speichert die Eigenbelege-Seite nicht (E4)');

    // CSV-Import: vorab gezogene Nummern, keine lokale Vergabe
    const Imp = ladeModule(['js/import-kern.js', 'js/import-lager.js', 'js/eigenbeleg-status.js', 'js/import-eigenbelege.js']).EigenbelegImport;
    const erg = { zeilen: [true, false, true].map((i, n) => ({ importieren: i, row: { belegDatum: '2026-11-0' + (n + 1), betragBrutto: 5, mwstSatz: 0, verkaeufer: 'V', zweck: 'Z' + n } })) };
    let lokal = 0, gespeichert = null;
    const n = Imp.anlegen(erg, { genId: () => { lokal++; return 'LOKAL'; }, calcMwst: (b) => ({ netto: b, mwst: 0 }), heute: () => '2026-12-01',
        einstellungen: {}, getBelege: () => [], saveBelege: (l) => { gespeichert = l; }, audit: () => {} }, ['EB-2026-050', 'EB-2026-051']);
    assert.strictEqual(n, 2);
    assert.strictEqual(lokal, 0);
    assert.deepStrictEqual(j(gespeichert.map(b => b.id)), ['EB-2026-050', 'EB-2026-051']);
    const impSrc = fs.readFileSync(path.join(ROOT, 'js/import-eigenbelege.js'), 'utf8');
    assert.ok(/ids = await d\.genIds\(anzahl\)/.test(impSrc) && /anlegen\(erg, d, ids\)/.test(impSrc), 'Dialog zieht vorab');
    assert.ok(/genIds: n => EB\.neueIds\(n\)/.test(ebSrc), 'Seite reicht neueIds durch');
    assert.ok(/await EB\.neueIds\(1\)/.test(ebSrc) && !/editId \|\| EB\.genId\(\)/.test(ebSrc), 'Formular holt die Nummer über neueIds');
    ok('CSV-Import und Formular: Nummern über neueIds');

    const html = fs.readFileSync(path.join(ROOT, 'eigenbelege/index.html'), 'utf8');
    assert.ok(html.indexOf('../js/server-abbild.js') > html.indexOf('../js/store.js') && html.indexOf('../js/server-store.js') > html.indexOf('../js/server-abbild.js')
        && html.indexOf('../js/server-store.js') < html.indexOf('src="js/app.js"'));
    ok('Eigenbelege-Seite lädt server-abbild.js und server-store.js');

    console.log('\n' + pass + '/9 Prüfungen bestanden ✅');
})().catch((e) => { console.error(e); process.exit(1); });
