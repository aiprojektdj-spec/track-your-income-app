// R7 Regeln auf den Server, Verkauf und Retouren (Antigravity E6):
//   node test/test-server-r7-verkauf-retouren.js
// =============================================================================
// Ohne Datenbank (Supabase/Whop über fetch gemockt):
//   1. 20261204000001_r7_verkauf_retouren.sql: Nummernkreis, Trigger, Rechte (nur Textprüfung)
//   2. api/data.js: action 'nummer' typ 'retoure'; push schreibt Verkäufe und Retouren in
//      fester Reihenfolge, Ergebnisse bleiben in Eingangsreihenfolge
//   3. Browser: Retourennummer vom Server, abgelehnte Neuanlage wird lokal entfernt
//
// Gegen echte Datenbank (Preview-Branch) geprüft am 2026-12-08, alle bestanden, ein offener Befund
// zur Erstattungsgrenze: plan/db-test-r7-verkauf-2026-12-08.md, Aufgabe 1.12 d in plan/01-AUFGABEN.md.
//   a) retoure_nummer_vergeben: Start = höchste RT-JJJJ-Nummer + 1, Audit, Nicht-Owner 42501
//   b) Doppelverkauf: zweiter Verkauf derselben purchaseId → 'gesperrt'; erlaubt nach Löschen,
//      Storno, Gegenbuchung, Rechnungsstorno, Retoure 'zurueck'/'defekt'
//   c) Erstattung: bis zum offenen Betrag ok, +0,01 → 'gesperrt'; Rechnung mit Teilzahlungen:
//      Grenze über alle Zahlungsverkäufe
//      Retoure auf stornierten/gegengebuchten Verkauf → 'gesperrt' (1.12 d); Betrag senken bleibt ok
//   d) server_fuehrt = false (Umzug, Spiegel): nichts wird abgelehnt
//   e) Shopify-Doppelimport meldet weiter 'doppelt' (Trigger läuft nach dem Unique-Index)
// =============================================================================
'use strict';
const assert = require('assert');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { ladeModule } = require('./_lade-module.js');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };
const j = (x) => JSON.parse(JSON.stringify(x));

// ── 1. Migration ──
const MIG = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261204000001_r7_verkauf_retouren.sql'), 'utf8').replace(/--[^\n]*/g, '');
assert.ok(/create or replace function retoure_nummer_vergeben\(p_user text, p_company text\)/.test(MIG));
assert.ok(/ist_owner\(/.test(MIG) && /pg_advisory_xact_lock/.test(MIG) && /for update/.test(MIG));
assert.ok(/'nummer_vergeben', 'retouren'/.test(MIG));
assert.ok(/after insert or update on records/.test(MIG), 'after: Doppelimport-Index greift zuerst');
assert.ok(/server_fuehrt/.test(MIG), 'nur bei „Server führt“');
assert.ok(/\+ 0\.005/.test(MIG), 'Toleranz wie js/retouren.js');
assert.ok(/v_rech <> '' and s\.data->>'_invoiceId' = v_rech\s+and r7_verkauf_aktiv\(s\.data\)/.test(MIG),
    'Erstattungsgrenze: Zahlungen der Rechnung nur, wenn aktiv (auch nicht gegengebucht)');
assert.ok(/if v_sale is null then return null; end if;\s+if not r7_verkauf_aktiv\(v_sale\) then\s+raise exception using errcode = 'SR001'/.test(MIG),
    '1.12 d: keine Retoure auf stornierten oder gegengebuchten Verkauf');
assert.ok(/new\.art = 'retouren' and tg_op = 'UPDATE' and not old\.geloescht[\s\S]*?weiterverkauft/.test(MIG),
    'J1 Fund 5: Retoure nach Weiterverkauf gegen Loeschen/Aendern geschuetzt');
assert.ok(/grant execute on function retoure_nummer_vergeben\(text, text\) to service_role;/.test(MIG));
for (const m of MIG.matchAll(/create or replace function (\w+)/g)) {
    assert.ok(new RegExp('alter function ' + m[1] + '\\(').test(MIG), 'Eigentümer: ' + m[1]);
    assert.ok(new RegExp('revoke all on function ' + m[1] + '\\(').test(MIG), 'revoke: ' + m[1]);
}
ok('Migration: Nummernkreis, Trigger, Rechte');

// ── 2. Endpunkt ──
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
async function call(body) {
    const r = { code: 0, body: null, setHeader() {} };
    r.status = (c) => { r.code = c; return { json: (b) => { r.body = b; return r; }, end: () => r }; };
    await handler({ method: 'POST', headers: { authorization: 'Bearer tok' }, body }, r);
    return r;
}

// ── 3. Browser ──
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
        document: { addEventListener() {}, readyState: 'complete', getElementById: () => null },
        Utils: { showToast: (t) => toasts.push(t) }
    });
    ctx.ServerStore._speicher = {
        getMeta: async (c) => (mem.meta[c] ? j(mem.meta[c]) : null), putMeta: async (c, m) => { mem.meta[c] = j(m); },
        alleOps: async () => Object.values(mem.out), putOps: async (l) => l.forEach((e) => { mem.out[e.k] = e; }),
        ersetzeOps: async (l) => l.forEach((e) => { mem.out[e.k] = e; }),
        loescheOps: async (l) => l.forEach((e) => { delete mem.out[e.k]; })
    };
    const S = ctx.Store;
    S._cache = {};
    S._idbPut = (k) => ctx.ServerStore.notiere(k);
    S._companyId = 'co_f';
    S._triggerAutoBackup = () => {};
    S._addAuditEntry = () => {};
    S.syncApplyKeys = (o) => Object.assign(S._cache, o);
    ctx.ServerStore._neuZeichnen = (a, text) => toasts.push(text);
    ls.set('oyi_active_company', 'co_f');
    ls.set('stackr_server_spiegel', JSON.stringify(['co_f']));
    return { Store: S, SS: ctx.ServerStore, toasts, nav, anfragen, ls, mem };
}

(async () => {
    antwort = { sync_auth_cache_get: { user_id: 'user_1', pro: true }, retoure_nummer_vergeben: { nummer: 'RT-2026-007' } };
    let res = await call({ action: 'nummer', company: 'co_f', typ: 'retoure' });
    assert.strictEqual(res.code, 200);
    assert.strictEqual(res.body.nummer, 'RT-2026-007');
    assert.deepStrictEqual(rpcs.find(r => r.name === 'retoure_nummer_vergeben').args, { p_user: 'user_1', p_company: 'co_f' });
    ok('Endpunkt: typ retoure → retoure_nummer_vergeben');

    rpcs = [];
    antwort.datensatz_schreiben = (a) => ({ status: 'ok', version: 1, seq: 1, id: a.p_id });
    const r = (art, id, data, extra) => Object.assign({ t: 'r', art, id, data }, extra);
    res = await call({ action: 'push', company: 'co_f', ops: [
        r('retouren', 'rt_neu', { id: 'rt_neu', saleId: 's_neu' }),
        r('sales', 's_neu', { id: 's_neu', purchaseId: 'p1' }),
        r('retouren', 'rt_alt', { id: 'rt_alt', saleId: 's_alt' }),
        r('sales', 's_weg', { id: 's_weg' }, { geloescht: true, version: 1 }),
        r('purchases', 'p1', { id: 'p1' })] });
    const folge = rpcs.filter(x => x.name === 'datensatz_schreiben').map(x => x.args.p_id);
    const vor = (a, b) => assert.ok(folge.indexOf(a) < folge.indexOf(b), a + ' vor ' + b + ': ' + folge);
    vor('s_weg', 'rt_alt'); vor('rt_alt', 's_neu'); vor('s_neu', 'rt_neu'); vor('p1', 's_neu');
    assert.deepStrictEqual(res.body.results.map(x => x.id), ['rt_neu', 's_neu', 'rt_alt', 's_weg', 'p1']);
    ok('Endpunkt: Freigaben vor neuen Verkäufen, Verkauf vor seiner Retoure, Ergebnisse in Eingangsreihenfolge');

    // Kette im selben Paket: Verkauf → Retoure → Wiederverkauf desselben Artikels, einzeln nach Anlagezeit
    rpcs = [];
    res = await call({ action: 'push', company: 'co_f', ops: [
        r('sales', 's2', { id: 's2', purchaseId: 'p1', createdAt: '2026-12-06T10:03:00Z' }),
        r('retouren', 'rt1', { id: 'rt1', saleId: 's1', ware: 'zurueck', createdAt: '2026-12-06T10:02:00Z' }),
        r('sales', 'gb', { id: 'gb', purchaseId: 'p1', _gegenbuchungZu: 's0', createdAt: '2026-12-06T09:00:00Z' }),
        r('sales', 's3', { id: 's3', purchaseIds: ['p9'], createdAt: '2026-12-06T10:04:00Z' }),
        r('sales', 's1', { id: 's1', purchaseIds: ['p1'], createdAt: '2026-12-06T10:01:00Z' })] });
    const folge2 = rpcs.filter(x => x.name === 'datensatz_schreiben').map(x => x.args.p_id);
    assert.deepStrictEqual(folge2.filter(id => ['s1', 'rt1', 's2'].includes(id)), ['s1', 'rt1', 's2'], 'Kette nach Anlagezeit: ' + folge2);
    assert.ok(folge2.indexOf('gb') < folge2.indexOf('s1'), 'Gegenbuchung zählt nicht als Verkauf (Stufe 0): ' + folge2);
    assert.ok(folge2.indexOf('s3') < folge2.indexOf('s1'), 'Verkauf ohne Kettenbezug bleibt in Stufe 2: ' + folge2);
    assert.deepStrictEqual(res.body.results.map(x => x.id), ['s2', 'rt1', 'gb', 's3', 's1']);
    ok('Endpunkt: Kette Verkauf → Retoure → Wiederverkauf im selben Paket in Anlagereihenfolge');

    // Nummer
    let G = geraet((b) => b.action === 'nummer' ? { json: { nummer: 'RT-2026-012' } } : { json: {} });
    assert.ok(/^RT-\d{4}-001$/.test(G.Store.saveRetoure({ datum: '2026-12-01' }).nummer), 'Browser führt: lokal');
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    assert.strictEqual(G.Store.saveRetoure({ datum: '2026-12-01' }), null, 'ohne Server-Nummer nichts speichern');
    const nr = await G.SS.nummer('co_f', 'retoure');
    assert.strictEqual(nr, 'RT-2026-012');
    assert.strictEqual(G.Store.saveRetoure({ datum: '2026-12-01', nummer: nr }).nummer, nr);
    G.nav.onLine = false;
    await assert.rejects(() => G.SS.nummer('co_f', 'retoure'), /Offline/);
    for (const datei of ['js/retouren.js', 'js/storno-vorgang.js'])
        assert.ok(/ServerStore\.nummer\([^)]*'retoure'\)/.test(fs.readFileSync(path.join(ROOT, datei), 'utf8')), datei);
    ok('Browser: Retourennummer vom Server, ohne Antwort wird nicht gespeichert');

    // Abgelehnte Neuanlage
    G = geraet((b) => b.action === 'push' ? { json: { results: b.ops.map((o) =>
        o.id === 's2' ? { status: 'gesperrt', grund: 'Artikel bereits verkauft' } : { status: 'ok', version: 1 }) } } : { json: {} });
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    G.Store._cache['co_f__reselling_sales'] = JSON.stringify([{ id: 's1' }, { id: 's2', purchaseId: 'p1' }]);
    G.SS.notiere('co_f__reselling_sales');
    await G.SS.verarbeite();
    assert.deepStrictEqual(JSON.parse(G.Store._cache['co_f__reselling_sales']).map(s => s.id), ['s1']);
    assert.ok(G.toasts.some(t => /Entwurf/.test(t) && /Lagerstatus/.test(t) && /bereits verkauft/.test(t)), G.toasts.join('|'));
    G.anfragen.length = 0;
    await G.SS.verarbeite();
    const ops = G.anfragen.flatMap(b => b.ops || []);
    assert.ok(!ops.some(o => o.id === 's2'), 'kein Lösch-Op für den nie angelegten Satz');
    assert.deepStrictEqual(ops.find(o => o.key === 'ord__sales').data, ['s1'], 'Reihenfolge nachgezogen');
    ok('Browser: abgelehnte Neuanlage wird lokal entfernt und gemeldet');

    // Artikelstatus der abgelehnten Neuanlage zurücksetzen
    G = geraet((b) => b.action === 'push' ? { json: { results: b.ops.map((o) =>
        o.id === 's2' ? { status: 'gesperrt', grund: 'Periode festgeschrieben' } : { status: 'ok', version: 1 }) } } : { json: {} });
    G.ls.set('stackr_server_fuehrt', JSON.stringify(['co_f']));
    G.Store._cache['co_f__reselling_purchases'] = JSON.stringify([{ id: 'p1', status: 'verkauft' }, { id: 'p2', status: 'verkauft' }]);
    G.Store._cache['co_f__reselling_sales'] = JSON.stringify([{ id: 's1', purchaseId: 'p2' }, { id: 's2', purchaseId: 'p1' }]);
    G.SS.notiere('co_f__reselling_sales');
    await G.SS.verarbeite();
    const st = Object.fromEntries(JSON.parse(G.Store._cache['co_f__reselling_purchases']).map(p => [p.id, p.status]));
    assert.deepStrictEqual(st, { p1: 'verfuegbar', p2: 'verkauft' }, 'nur der Artikel des abgelehnten Verkaufs');
    const ent = JSON.parse(G.Store._cache['co_f__reselling_abgelehnte_entwuerfe']);
    assert.strictEqual(ent.length, 1);
    assert.deepStrictEqual([ent[0].id, ent[0].art, ent[0].grund, ent[0].data.purchaseId], ['s2', 'sales', 'Periode festgeschrieben', 'p1']);
    assert.ok(!G.SS._speicher || !Object.values(G.mem.out).some(o => /abgelehnte_entwuerfe/.test(JSON.stringify(o))), 'Entwurf wird nie gesendet');
    ok('Browser: abgelehnter Verkauf gibt seinen Artikel wieder frei, Datensatz bleibt als Entwurf');

    assert.ok(/ServerStore\.vergibtNummer/.test(fs.readFileSync(path.join(ROOT, 'js/shopify-import.js'), 'utf8')), 'Shopify-Import prüft Server führt');
    ok('Shopify-Import: bei Server führt vorab abgelehnt');

    console.log('\n' + pass + ' Prüfungen ok');
})().catch((e) => { console.error(e); process.exit(1); });
