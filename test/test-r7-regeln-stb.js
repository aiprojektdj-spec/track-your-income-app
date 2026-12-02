// R7: Regeln je Modul (Nummernkreise, Perioden-Sync) & StB-Rolle (stb_lesen)
//   node test/test-r7-regeln-stb.js
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const Abbild = require('../js/server-abbild.js');

// Mocks vor require('../api/data.js') setzen
const rpcCalls = [];
let mockAuth = { ok: true, userId: 'user_owner', pro: true };
let mockRolle = 'owner';

const dbPath = require.resolve('../api/_db.js');
require.cache[dbPath] = {
    id: dbPath, filename: dbPath, loaded: true,
    exports: {
        isConfigured: () => true,
        rpc: async (fn, args) => {
            rpcCalls.push({ fn, args });
            if (fn === 'datensatz_schreiben') return { status: 'ok', version: 1, seq: 1, nummer: args.p_nummer || '1' };
            if (fn === 'einstellung_schreiben') return { status: 'ok', version: 1, seq: 2 };
            if (fn === 'periode_eintrag_setzen') return null;
            if (fn === 'firma_rolle') return mockRolle;
            if (fn === 'aenderungen_seit') return { seq: 0, bis: 0, mehr: false, rows: [] };
            if (fn === 'stb_einladung_erstellen') return { status: 'ok', gueltig_bis: '2026-12-05T00:00:00Z' };
            if (fn === 'stb_einladung_einloesen') return { status: 'ok', company_id: 'co_a', name: 'Testfirma' };
            if (fn === 'stb_mitglieder_lesen') return { mitglieder: [{ user_id: 'user_stb', rolle: 'stb_lesen', revoked_at: null }], einladungen: [] };
            if (fn === 'stb_zugang_widerrufen') return { status: 'widerrufen' };
            return null;
        }
    }
};

const authPath = require.resolve('../api/_auth.js');
require.cache[authPath] = {
    id: authPath, filename: authPath, loaded: true,
    exports: { pruefe: async () => mockAuth }
};

const storePath = require.resolve('../api/_sync-store.js');
require.cache[storePath] = {
    id: storePath, filename: storePath, loaded: true,
    exports: { configProblem: () => 'no_redis', rateHit: async () => 1 }
};

const handler = require('../api/data.js');

function mockRes() {
    const r = { statusCode: 0, headers: {}, body: undefined };
    r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
    r.status = c => { r.statusCode = c; return r; };
    r.json = b => { r.body = b; return r; };
    r.end = () => r;
    return r;
}

let pass = 0;
function ok(name, cond) {
    assert(cond, 'FAIL: ' + name);
    pass++;
    console.log('✓ ' + name);
}

(async () => {
    // 1. ServerAbbild.spalten(data, art): nummer & kreis
    const spRech = Abbild.spalten({ datum: '2026-12-01', nummer: 'RE-2026-001' }, 'rech_invoices');
    ok('spalten(rech_invoices): nummer & kreis gesetzt', spRech.nummer === 'RE-2026-001' && spRech.kreis === 'rech_invoices');
    const spEb = Abbild.spalten({ datum: '2026-12-01', belegNr: 'EB-01' }, 'eb_eigenbelege');
    ok('spalten(eb_eigenbelege): belegNr -> nummer & kreis', spEb.nummer === 'EB-01' && spEb.kreis === 'eb_eigenbelege');
    const spPur = Abbild.spalten({ datum: '2026-12-01', artikelNr: 'ART-9' }, 'purchases');
    ok('spalten(purchases): artikelNr -> nummer & kreis', spPur.nummer === 'ART-9' && spPur.kreis === 'purchases');
    const spOther = Abbild.spalten({ datum: '2026-12-01' }, 'notizen');
    ok('spalten(notizen): kein Nummernkreis', spOther.kreis === null);

    // 2. push: datensatz_schreiben erhaelt p_nummer und p_kreis; migrate laesst p_kreis null
    rpcCalls.length = 0;
    await handler._test.schreibeOp('user_owner', 'co_a', { t: 'r', art: 'rech_invoices', id: 'inv1', data: { datum: '2026-12-01' } }, false);
    const callPush = rpcCalls.find(c => c.fn === 'datensatz_schreiben');
    ok('push rech_invoices setzt p_kreis="rech_invoices"', callPush && callPush.args.p_kreis === 'rech_invoices');

    rpcCalls.length = 0;
    await handler._test.schreibeOp('user_owner', 'co_a', { t: 'r', art: 'rech_invoices', id: 'inv1', data: { datum: '2026-12-01', nummer: 'RE-1' } }, true);
    const callMig = rpcCalls.find(c => c.fn === 'datensatz_schreiben');
    ok('migrate rech_invoices behaelt p_nummer="RE-1" und setzt p_kreis=null', callMig && callMig.args.p_nummer === 'RE-1' && callMig.args.p_kreis === null);

    // 3. closed_years & ust_perioden syncen in perioden-Tabelle
    rpcCalls.length = 0;
    await handler._test.schreibeOp('user_owner', 'co_a', { t: 's', key: 'closed_years', data: [2024, 2025] }, false);
    const perClosed = rpcCalls.filter(c => c.fn === 'periode_eintrag_setzen');
    ok('closed_years [2024, 2025] -> 2 periode_eintrag_setzen Aufrufe', perClosed.length === 2 && perClosed[0].args.p_abgeschlossen === true && perClosed[1].args.p_jahr === 2025);

    rpcCalls.length = 0;
    await handler._test.schreibeOp('user_owner', 'co_a', { t: 's', key: 'ust_perioden', data: [{ year: 2026, quartal: 0, eingereichtAm: '2026-04-10T12:00:00Z' }] }, false);
    const perUst = rpcCalls.find(c => c.fn === 'periode_eintrag_setzen');
    ok('ust_perioden quartal 0 -> p_quartal=1 (1-basiert) mit eingereicht_am', perUst && perUst.args.p_quartal === 1 && perUst.args.p_eingereicht_am === '2026-04-10T12:00:00Z');

    // 4. StB-Einladung erstellen, einloesen, auflisten, widerrufen
    rpcCalls.length = 0;
    let res = mockRes();
    await handler({ method: 'POST', headers: {}, body: { action: 'stb_einladen', company: 'co_a', ttl_stunden: 48 } }, res);
    ok('stb_einladen liefert 200 + STB-Code', res.statusCode === 200 && /^STB-[0-9A-F]{8}$/.test(res.body.code));
    const einlCall = rpcCalls.find(c => c.fn === 'stb_einladung_erstellen');
    const erwarteterHash = crypto.createHash('sha256').update(res.body.code, 'utf8').digest('hex');
    ok('stb_einladen speichert nur SHA-256-Hash', einlCall && einlCall.args.p_code_hash === erwarteterHash);

    // Non-Pro StB kann stb_einloesen und lesen, aber NICHT pushen
    mockAuth = { ok: true, userId: 'user_stb', pro: false };
    mockRolle = 'stb_lesen';
    res = mockRes();
    await handler({ method: 'POST', headers: {}, body: { action: 'stb_einloesen', code: 'STB-1234ABCD' } }, res);
    ok('stb_einloesen ohne Pro-Abo -> 200 ok', res.statusCode === 200 && res.body.status === 'ok');

    res = mockRes();
    await handler({ method: 'POST', headers: {}, body: { action: 'changes', company: 'co_a', seq: 0 } }, res);
    ok('stb_lesen darf ohne Pro-Abo changes lesen', res.statusCode === 200);

    res = mockRes();
    await handler({ method: 'POST', headers: {}, body: { action: 'push', company: 'co_a', ops: [{ t: 'r', art: 'sales', id: 's1', data: {} }] } }, res);
    ok('stb_lesen ohne Pro-Abo darf NICHT pushen (403 pro_required)', res.statusCode === 403 && res.body.error === 'pro_required');

    // Owner widerruft StB-Zugang
    mockAuth = { ok: true, userId: 'user_owner', pro: true };
    res = mockRes();
    await handler({ method: 'POST', headers: {}, body: { action: 'stb_widerrufen', company: 'co_a', stb_user: 'user_stb' } }, res);
    ok('stb_widerrufen -> 200 widerrufen', res.statusCode === 200 && res.body.status === 'widerrufen');

    console.log(`\n${pass} R7-Checks bestanden.`);
})().catch(e => { console.error(e); process.exit(1); });
