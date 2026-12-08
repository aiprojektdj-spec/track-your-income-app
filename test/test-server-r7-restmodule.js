// R7 Regeln auf den Server, Restmodule (purchases, expenses, afa_anlagen, Stammdaten):
//   node test/test-server-r7-restmodule.js
// =============================================================================
// Ohne Datenbank (Supabase über fetch gemockt):
//   1. 20261207000002_r7_restmodule.sql: records_gobd_sperre + r7_restmodule_pruefen + Rechte
//   2. ServerStore: abgelehnte Neuanlage (z. B. afa_anlagen) wird lokal entfernt & als Entwurf
//      gesichert, ohne purchases-Status anzufassen; gesperrtes Update übernimmt Server-Stand
//
// Gegen echte Datenbank (Preview-Branch) noch zu prüfen:
//   a) purchases: Löschen/Storno bei aktivem Verkauf → 'gesperrt'; nach Verkaufsstorno → ok
//   b) expenses & purchases: Gegenbuchungs-Storno in festgeschriebener Periode → ok
//   c) afa_anlagen: Abgangsdatum bei festgeschriebener Anschaffungsperiode → ok, wenn Abgang
//      in offener Periode & >= Anschaffungsdatum; Abgang in festgeschriebener Periode → 'gesperrt'
//   d) stb_lesen: darf purchases, expenses, afa_anlagen, rech_kunden, rech_produkte lesen,
//      aber nicht schreiben (42501)
// =============================================================================
'use strict';
const assert = require('assert');
const fs     = require('fs');
const path   = require('path');
const { ladeModule } = require('./_lade-module.js');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };

// ── 1. Migration ──
const MIG = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261207000002_r7_restmodule.sql'), 'utf8').replace(/--[^\n]*/g, '');
assert.ok(/if tg_op = 'DELETE' then\s+if loeschung_erlaubt\(old\.company_id\) then return old; end if;\s+end if;/.test(MIG),
    'loeschung_erlaubt bleibt in records_gobd_sperre erhalten');
assert.ok(/if old\.art = 'rech_dokumente' then/.test(MIG), 'rech_dokumente-Zweig bleibt erhalten');
assert.ok(/if old\.art = 'afa_anlagen' and tg_op = 'UPDATE'/.test(MIG) &&
    /old\.data - array\['abgangsdatum', 'updatedAt', '_dev', '_checksum'\]/.test(MIG),
    'afa_anlagen Abgangs-Ausnahme vorhanden');
assert.ok(/new\.gesperrt_grund = 'gegengebucht'/.test(MIG) &&
    /old\.data - array\['gegengebucht', 'storniertAm', 'stornoGrund', 'updatedAt', '_dev', '_checksum'\]/.test(MIG),
    'Gegenbuchungs-Ausnahme vorhanden');
assert.ok(/create or replace function r7_restmodule_pruefen\(\)/.test(MIG) &&
    /after insert or update on records\s+for each row when \(new\.art in \('purchases', 'afa_anlagen'\)\)/.test(MIG),
    'r7_restmodule_pruefen Trigger definiert');
assert.ok(/Einkauf ist mit einem aktiven Verkauf verknuepft/.test(MIG), 'purchases Verkaufsschutz vorhanden');
assert.ok(/Abgangsdatum vor Anschaffungsdatum/.test(MIG) &&
    /Abgangsdatum liegt in festgeschriebener Periode/.test(MIG), 'afa_anlagen Abgangspruefung vorhanden');
for (const m of MIG.matchAll(/create or replace function (\w+)/g)) {
    assert.ok(new RegExp('alter function ' + m[1] + '\\(').test(MIG), 'Eigentümer: ' + m[1]);
    assert.ok(new RegExp('revoke all on function ' + m[1] + '\\(').test(MIG), 'revoke: ' + m[1]);
    assert.ok(new RegExp('grant execute on function ' + m[1] + '\\(\\)\\s+to stackr_app').test(MIG), 'grant: ' + m[1]);
}
ok('Migration: records_gobd_sperre, r7_restmodule_pruefen, Rechte');

// ── 2. Browser ServerStore ──
function geraet(serverAntwort) {
    const ls = new Map(), mem = { meta: {}, out: {} }, toasts = [], nav = { onLine: true }, anfragen = [];
    const localStorage = {
        getItem: (k) => (ls.has(k) ? ls.get(k) : null),
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k)
    };
    const ctx = ladeModule(['js/store.js', 'js/server-meldungen.js', 'js/server-abbild.js', 'js/server-store.js'], {
        localStorage,
        fetch: async (url, o) => {
            const b = JSON.parse(o.body);
            anfragen.push(b);
            const r = serverAntwort(b);
            return { status: r.status || 200, ok: true, json: async () => r.body };
        },
        navigator: nav,
        Utils: { showToast: (t, typ) => toasts.push({ t, typ }) },
        WhopAuth: { getToken: () => 'tok' },
        App: { refreshCurrentPage: () => {} }
    });
    ctx.ServerStore._speicher = {
        getMeta: async (c) => mem.meta[c] || null,
        putMeta: async (c, m) => { mem.meta[c] = JSON.parse(JSON.stringify(m)); },
        putOps: async (ops) => ops.forEach((op) => { mem.out[op.k] = JSON.parse(JSON.stringify(op)); }),
        alleOps: async () => Object.values(mem.out).sort((a, b) => a.rev - b.rev),
        loescheOps: async (ops) => ops.forEach((op) => { delete mem.out[op.k]; }),
        ersetzeOps: async (ops) => ops.forEach((op) => { mem.out[op.k] = JSON.parse(JSON.stringify(op)); }),
        leere: async () => { mem.meta = {}; mem.out = {}; }
    };
    ctx.Store._companyId = 'co_1';
    localStorage.setItem('stackr_server_spiegel', JSON.stringify(['co_1']));
    localStorage.setItem('stackr_server_fuehrt', JSON.stringify(['co_1']));
    return { ctx, ls, mem, toasts, anfragen };
}

(async () => {
    // 2a: Abgelehnte Neuanlage einer AfA-Anlage (kein Server-Stand) → lokal entfernt & als Entwurf gesichert
    {
        const { ctx, mem, toasts } = geraet((b) => {
            const res = b.ops.map((op) => op.art === 'afa_anlagen'
                ? { status: 'gesperrt', grund: 'Abgangsdatum liegt in festgeschriebener Periode' }
                : { status: 'ok', version: 1 });
            return { body: { results: res } };
        });
        ctx.Store._cache['co_1__reselling_purchases'] = JSON.stringify([
            { id: 'p1', beschreibung: 'Ware', status: 'verkauft' }
        ]);
        ctx.Store._cache['co_1__reselling_afa_anlagen'] = JSON.stringify([
            { id: 'afa1', bezeichnung: 'Laptop', anschaffungsdatum: '2026-01-10', abgangsdatum: '2025-12-01' }
        ]);
        mem.meta.co_1 = {
            versionen: { 'r/purchases/p1': 1 },
            basis: { purchases: { voll: 'co_1__reselling_purchases', art: 'purchases', ids: { p1: 'h1' }, oh: 'o1' } }
        };
        await ctx.ServerStore.abgleich('co_1');
        const afaNach = JSON.parse(ctx.Store._cache['co_1__reselling_afa_anlagen'] || '[]');
        const entwuerfe = JSON.parse(ctx.Store._cache['co_1__reselling_abgelehnte_entwuerfe'] || '[]');
        const purchasesNach = JSON.parse(ctx.Store._cache['co_1__reselling_purchases'] || '[]');
        assert.strictEqual(afaNach.length, 0, 'abgelehnte AfA-Anlage lokal entfernt');
        assert.strictEqual(entwuerfe.length, 1, 'abgelehnte AfA-Anlage als Entwurf gesichert');
        assert.strictEqual(entwuerfe[0].art, 'afa_anlagen');
        assert.strictEqual(purchasesNach[0].status, 'verkauft', 'purchases-Status nicht versehentlich geaendert');
        assert.ok(toasts.some((t) => /festgeschrieben/.test(t.t) && !/Bestandscheck/.test(t.t)),
            'Hinweis ohne Bestandscheck-Text fuer AfA');
        ok('ServerStore: abgelehnte AfA-Neuanlage entfernt & als Entwurf gesichert');
    }

    // 2b: Gesperrtes Update auf purchases → Server-Stand wird uebernommen
    {
        const serverStand = { id: 'p1', beschreibung: 'Alt', einkaufspreis: 50 };
        const { ctx, mem, toasts } = geraet((b) => {
            const res = b.ops.map((op) => op.art === 'purchases'
                ? { status: 'gesperrt', grund: 'Einkauf ist mit einem aktiven Verkauf verknuepft', version: 2, data: serverStand }
                : { status: 'ok', version: 1 });
            return { body: { results: res } };
        });
        ctx.Store._cache['co_1__reselling_purchases'] = JSON.stringify([
            { id: 'p1', beschreibung: 'Alt', einkaufspreis: 50, storniert: true }
        ]);
        mem.meta.co_1 = {
            versionen: { 'r/purchases/p1': 2 },
            basis: { purchases: { voll: 'co_1__reselling_purchases', art: 'purchases', ids: { p1: 'old_hash' }, oh: 'o1' } }
        };
        await ctx.ServerStore.abgleich('co_1');
        const pNach = JSON.parse(ctx.Store._cache['co_1__reselling_purchases'] || '[]');
        assert.strictEqual(pNach.length, 1);
        assert.ok(!pNach[0].storniert, 'Server-Stand ohne Storno wiederhergestellt');
        assert.ok(toasts.some((t) => /aktiven Verkauf/.test(t.t)), 'Alltagstext statt Roh-Grund');
        ok('ServerStore: gesperrtes purchases-Update uebernimmt Server-Stand');
    }

    console.log('\n' + pass + ' bestanden');
})().catch((e) => { console.error(e); process.exit(1); });
