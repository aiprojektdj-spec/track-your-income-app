// scripts/zaehle-alt-chiffrat.js gegen nachgebautes Redis und Dateispeicher:
//   node test/test-zaehle-alt-chiffrat.js
// Prüft: Zuordnung nach Datum, nur lesende Aufrufe, keine IDs in der Ausgabe, Exit-Codes.
'use strict';
const assert = require('assert');
const path = require('path');
const SKRIPT = require.resolve(path.join('..', 'scripts', 'zaehle-alt-chiffrat.js'));
const ts = s => Date.parse(s + 'T12:00:00Z');
const V = 'https://store1.public.blob.vercel-storage.com/';
const warte = ms => new Promise(r => setTimeout(r, ms));

async function lauf(daten, opt) {
    opt = opt || {};
    const aufrufe = [], aus = [];
    process.env.KV_REST_API_URL = 'https://redis.test';
    process.env.KV_REST_API_READ_ONLY_TOKEN = 'lesen';
    process.env.SUPABASE_URL = opt.ohneSb ? '' : 'https://sb.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = opt.ohneSb ? '' : 'sbkey';
    global.fetch = async (url, o) => {
        if (url === 'https://redis.test') {
            const c = JSON.parse(o.body);
            aufrufe.push(c[0]);
            if (opt.redisFehler) return { ok: false, status: 401, json: async () => ({ error: 'WRONGPASS user_geheim' }) };
            const alle = Object.keys(daten);   // zwei SCAN-Seiten mit einem doppelten Schlüssel
            const result = c[0] === 'SCAN' ? (c[1] === '0' ? ['7', alle] : ['0', alle.slice(0, 1)]) : daten[c[1]];
            return { ok: true, status: 200, json: async () => ({ result }) };
        }
        if (url.endsWith('/bucket/attachments')) return { ok: !opt.sbFalsch, status: opt.sbFalsch ? 400 : 200 };
        aufrufe.push(o.method);
        const da = url.includes('vorhanden') && (url.startsWith('https://sb.test') === url.includes('insb'));
        return { ok: da, status: da ? 200 : 404 };
    };
    const log = console.log, err = console.error;
    console.log = console.error = m => aus.push(String(m));
    process.exitCode = undefined;
    delete require.cache[SKRIPT];
    try {
        require(SKRIPT);
        for (let i = 0; i < 200 && process.exitCode === undefined; i++) await warte(5);
    } finally { console.log = log; console.error = err; }
    const code = process.exitCode;
    process.exitCode = 0;
    return { aus: aus.join('\n'), aufrufe, code };
}

(async () => {
    const j = o => JSON.stringify(Object.assign({ iv: 'x', ciphertext: 'geheim' }, o));
    const r = await lauf({
        'sync:user_a:__account': j({ updatedAt: ts('2026-11-01') }),
        'sync:user_a:co_1': j({ updatedAt: ts('2026-08-02'), blobUrl: V + 'stackr/fehltganz' }),
        'sync:user_a:co_2': j({ updatedAt: ts('2026-08-02'), blobUrl: V + 'stackr/vorhanden-insb' }),
        'sync:user_b:co_3': j({ updatedAt: ts('2026-08-13') }),
        'sync:user_c:co_4': 'kein json',
        'sync:user_d:co_5': j({ updatedAt: ts('2026-09-01'), blobUrl: V + 'stackr/vorhanden' }),
        'sync:user_d:co_6': j({ updatedAt: ts('2026-10-01'), blobUrl: 'sb:stackr/vorhanden-insb' }),
        'sync:rl:user_a': '5', 'sync:iprl:1.2.3.4': '5'
    });
    const zahl = t => Number(r.aus.split('\n').find(z => z.includes(t)).split(':').pop().match(/\d+/)[0]);
    assert.strictEqual(zahl('Cloud-Stände gesamt'), 7, 'Zähler-Schlüssel und Doppelte zählen nicht mit');
    assert.strictEqual(zahl('sicher ohne AAD'), 2);
    assert.strictEqual(zahl('bis 31.08.2026'), 1);
    assert.strictEqual(zahl('ohne lesbares Datum'), 1);
    assert.strictEqual(zahl('in Ordnung'), 3);
    assert.strictEqual(zahl('Betroffene Konten'), 3);
    assert.ok(/gesamt: +3 vorhanden, 1 fehlen, 0 unklar/.test(r.aus), r.aus);
    assert.ok(/alten Ständen: +1 vorhanden, 1 fehlen, 0 unklar/.test(r.aus), r.aus);
    assert.strictEqual(r.code, 1);
    assert.deepStrictEqual([...new Set(r.aufrufe)].sort(), ['GET', 'HEAD', 'SCAN'], 'nur lesende Aufrufe');
    assert.ok(!/user_|co_\d|https:|geheim|stackr\//.test(r.aus), 'keine IDs, URLs oder Inhalte');
    console.log('✓ Zählung, nur lesend, anonym');

    const s = await lauf({ 'sync:user_a:co_1': j({ updatedAt: ts('2026-10-01'), blobUrl: V + 'stackr/fehltganz' }) }, { ohneSb: true });
    assert.ok(/gesamt: +0 vorhanden, 0 fehlen, 1 unklar/.test(s.aus), 'ohne Supabase-Env nie "fehlt" behaupten');
    const g = await lauf({ 'sync:user_a:co_1': j({ updatedAt: ts('2026-10-01') }) }, { sbFalsch: true });
    assert.strictEqual(g.code, 2, 'falscher Supabase-Schlüssel bricht ab statt Dateien als fehlend zu melden');
    console.log('✓ ohne Supabase-Env: unklar statt fehlt');

    assert.strictEqual((await lauf({ 'sync:user_a:co_1': j({ updatedAt: ts('2026-10-01') }) })).code, 0);
    assert.strictEqual((await lauf({})).code, 2, 'leere Datenbank ist kein Erfolg');
    const f = await lauf({}, { redisFehler: true });
    assert.strictEqual(f.code, 2);
    assert.ok(!/user_geheim/.test(f.aus), 'Fehlertext von Redis wird nicht ausgegeben');
    console.log('✓ Exit-Codes\n\n3/3 Tests bestanden ✅');
})().catch(e => { console.error(e); process.exit(1); });
