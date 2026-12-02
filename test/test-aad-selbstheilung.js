// AAD-Selbstheilung als Verhaltenstest:  node test/test-aad-selbstheilung.js
//
// test-aad-fallback-ablauf.js prüft nur den Quelltext. Hier läuft syncNow() wirklich durch,
// gegen einen nachgebauten Server, einmal über den Krypto-Worker und einmal inline:
//   - Alt-Chiffrat (ohne AAD) ohne lokale Änderung -> genau ein Push, und der trägt AAD
//   - zweiter Lauf -> kein weiterer Push
//   - Chiffrat mit AAD ohne Änderung -> nie ein Push (Gegenprobe)
//   - Alt-Chiffrat eines anderen Scopes -> scope_mismatch, nichts verändert (Fund R7)
//   - nach AAD_FALLBACK_UNTIL -> key_mismatch, kein Push, lokale Daten unverändert
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CS_PFAD = require.resolve('../js/cloud-sync.js');
const src = fs.readFileSync(CS_PFAD, 'utf8');
const FRIST = Date.parse(src.match(/AAD_FALLBACK_UNTIL = Date\.parse\('([^']+)'\)/)[1]);
const TAG = 86400000;
const UID = 'user_test', CO = 'co_test1', KEY = CO + '__reselling_purchases';
const DATEN = [{ id: 'p1', marke: 'Muster', updatedAt: 100 }];
const b64 = u => Buffer.from(u).toString('base64');
const unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));
const aad = scope => new TextEncoder().encode(UID + '|' + scope + '|sync-v1');

const ls = new Map();
global.localStorage = {
    getItem: k => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: k => ls.delete(k),
    key: i => [...ls.keys()][i] || null,
    get length() { return ls.size; }
};
global.document = { readyState: 'complete', getElementById: () => null, addEventListener: () => {} };
global.window = { addEventListener: () => {} };
global.App = { closeModal() {} };
global.Utils = { showToast() {} };
global.CompanyManager = { getAll: () => [{ id: CO, name: 'Testfirma' }], getActiveId: () => 'co_andere' };
global.BlobAttachments = { hydrateFields: async k => k, offloadLargeFields: async (s, k) => k };
global.Store = {
    _cache: {},
    _syncReadRaw(k) { const v = this._cache[k] || ls.get(k); return v == null ? null : JSON.parse(v); },
    syncApplyKeys(m) { Object.assign(this._cache, m); },
    isTombstoned: () => false,
    _deviceId: () => 'dev'
};

// Worker-Nachbau: der echte js/crypto-worker.js in eigener Umgebung. Zählt die Aufrufe,
// damit belegt ist, welcher der beiden Wege gelaufen ist.
const wsrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'crypto-worker.js'), 'utf8');
let workerAufrufe = 0;
class WorkerNachbau {
    constructor() {
        const self = { crypto: globalThis.crypto, btoa, atob, Blob, Response, CompressionStream, DecompressionStream };
        self.postMessage = d => this.onmessage({ data: d });
        vm.runInNewContext(wsrc, { self, TextEncoder, TextDecoder, Uint8Array });
        this._self = self;
    }
    postMessage(m) { if (m.op === 'decrypt') workerAufrufe++; this._self.onmessage({ data: m }); }
    terminate() {}
}

async function verschluessle(key, obj, scope) {   // scope null = Alt-Chiffrat ohne AAD
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const p = { name: 'AES-GCM', iv };
    if (scope) p.additionalData = aad(scope);
    const ct = await crypto.subtle.encrypt(p, key, new TextEncoder().encode(JSON.stringify(obj)));
    return { ciphertext: b64(new Uint8Array(ct)), iv: b64(iv), version: 1 };
}
// Liest NUR mit AAD, ohne jeden Fallback
async function liesMitAad(key, blob, scope) {
    const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: unb64(blob.iv), additionalData: aad(scope) }, key, unb64(blob.ciphertext));
    let b = Buffer.from(pt);
    if (b[0] === 0x1f && b[1] === 0x8b) b = require('zlib').gunzipSync(b);
    return JSON.parse(b.toString('utf8'));
}

const echtesNow = Date.now;
let pass = 0;

async function aufbau(mitWorker, altFirma) {
    ls.clear(); workerAufrufe = 0;
    if (mitWorker) global.Worker = WorkerNachbau; else delete global.Worker;
    const roh = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey('raw', roh, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const firmen = [{ id: CO, name: 'Testfirma', updatedAt: 1 }];
    ls.set('whop_user', JSON.stringify({ id: UID }));
    ls.set('whop_access_token', 'tok');
    ls.set('oyi_sync_enabled', '1');
    ls.set('oyi_sync_key_' + UID, b64(roh));
    ls.set('oyi_companies', JSON.stringify(firmen));
    Store._cache = { [KEY]: JSON.stringify(DATEN) };

    const server = {
        __account: await verschluessle(key, { v: 1, keys: { oyi_companies: firmen }, meta: {} }, '__account'),
        [CO]: await verschluessle(key, { v: 1, keys: { [KEY]: DATEN }, meta: {} }, altFirma ? null : CO)
    };
    const pushes = [];
    global.fetch = async (url, opts) => {
        const b = JSON.parse(opts.body);
        const json = { ok: true };
        if (b.action === 'pull') json.blob = server[b.scope] || null;
        else if (b.action === 'push') {
            pushes.push(b);
            server[b.scope] = { ciphertext: b.ciphertext, iv: b.iv, version: b.version + 1 };
        }
        return { ok: true, status: 200, json: async () => json };
    };
    delete require.cache[CS_PFAD];
    const CS = require(CS_PFAD);
    // syncNow() gibt kein Promise zurück: fertig ist der Lauf, sobald LS_LAST_OK oder
    // LS_LAST_ERR neu geschrieben wurde.
    const lauf = async () => {
        ls.delete('oyi_sync_last_ok'); ls.delete('oyi_sync_last_err');
        CS.syncNow();
        for (let i = 0; i < 400; i++) {
            const fertig = ls.has('oyi_sync_last_err') || ls.has('oyi_sync_last_ok');
            await new Promise(r => setTimeout(r, 10));
            if (!fertig) continue;
            return ls.has('oyi_sync_last_err') ? JSON.parse(ls.get('oyi_sync_last_err')).msg : 'ok';
        }
        throw new Error('Sync-Lauf nicht fertig geworden');
    };
    return { key, server, pushes, lauf, mitWorker };
}
function pruefeWeg(u, name) {
    assert.ok(u.mitWorker ? workerAufrufe > 0 : workerAufrufe === 0, name + ': falscher Krypto-Weg gelaufen');
}

(async () => {
    for (const mitWorker of [true, false]) {
        const weg = mitWorker ? 'Worker' : 'Inline';

        // 1) Alt-Chiffrat heilt sich mit genau einem Push
        Date.now = () => FRIST - TAG;
        let u = await aufbau(mitWorker, true);
        await assert.rejects(liesMitAad(u.key, u.server[CO], CO), weg + ': Ausgangslage ist mit AAD unlesbar');
        assert.strictEqual(await u.lauf(), 'ok', weg + ': erster Lauf');
        assert.deepStrictEqual(u.pushes.map(p => p.scope), [CO], weg + ': genau ein Push, nur die Alt-Firma');
        const neu = await liesMitAad(u.key, u.server[CO], CO);
        assert.deepStrictEqual(neu.keys[KEY], DATEN, weg + ': Daten unverändert, jetzt mit AAD');
        assert.ok(!('_ohneAad' in neu), weg + ': Merker landet nicht im Chiffrat');
        await assert.rejects(liesMitAad(u.key, u.server[CO], 'co_fremd'), weg + ': an den Scope gebunden');
        assert.strictEqual(await u.lauf(), 'ok', weg + ': zweiter Lauf');
        assert.strictEqual(u.pushes.length, 1, weg + ': kein zweiter Push');
        pruefeWeg(u, weg);
        pass++; console.log('✓ ' + weg + ': Alt-Chiffrat -> genau ein Push mit AAD, danach keiner');

        // 2) Der geheilte Scope läuft nach der Frist weiter
        Date.now = () => FRIST + TAG;
        assert.strictEqual(await u.lauf(), 'ok', weg + ': geheilter Scope nach Fristende');
        assert.strictEqual(u.pushes.length, 1, weg + ': auch dann kein Push');
        pass++; console.log('✓ ' + weg + ': geheilter Scope läuft nach Fristende weiter');

        // 3) Gegenprobe
        Date.now = () => FRIST - TAG;
        u = await aufbau(mitWorker, false);
        assert.strictEqual(await u.lauf(), 'ok', weg + ': Lauf mit AAD-Chiffrat');
        assert.strictEqual(u.pushes.length, 0, weg + ': Chiffrat mit AAD löst keinen Push aus');
        pruefeWeg(u, weg);
        pass++; console.log('✓ ' + weg + ': Chiffrat mit AAD -> kein Push');

        // 4) Genau am Stichtag noch erlaubt, eine Millisekunde später nicht mehr
        Date.now = () => FRIST;
        u = await aufbau(mitWorker, true);
        assert.strictEqual(await u.lauf(), 'ok', weg + ': am Stichtag selbst noch lesbar');
        Date.now = () => FRIST + 1;
        u = await aufbau(mitWorker, true);
        const vorher = JSON.stringify(u.server[CO]);
        assert.strictEqual(await u.lauf(), 'key_mismatch', weg + ': nach Fristende gesperrt');
        assert.strictEqual(u.pushes.length, 0, weg + ': nach Fristende kein Push');
        assert.strictEqual(JSON.stringify(u.server[CO]), vorher, weg + ': Cloud-Stand unberührt');
        assert.strictEqual(Store._cache[KEY], JSON.stringify(DATEN), weg + ': lokale Daten unberührt');
        pruefeWeg(u, weg);
        pass++; console.log('✓ ' + weg + ': nach Fristende key_mismatch ohne Push');

        // 5) Vertauschtes Alt-Chiffrat (Fund R7): fremde Schlüssel im Klartext -> Abbruch,
        //    nichts gemerged, nichts gepusht
        Date.now = () => FRIST - TAG;
        const A = 'co_fremd__reselling_purchases', A_LOKAL = JSON.stringify([{ id: 'a1', marke: 'lokal', updatedAt: 999 }]);
        const altA = [{ id: 'a1', marke: 'alt', updatedAt: 5 }];
        const faelle = [
            ['Firma A in Slot B', CO, { [A]: altA }],
            ['gemischt', CO, { [KEY]: DATEN, [A]: altA }],
            ['Scope nur als Namensanfang', CO, { 'co_test12__reselling_purchases': altA }],
            ['Registry in Firmen-Slot', CO, { oyi_companies: [] }],
            ['Firma in Registry-Slot', '__account', { [A]: altA }]
        ];
        for (const [name, slot, keys] of faelle) {
            u = await aufbau(mitWorker, false);
            Store._cache[A] = A_LOKAL;
            const registry = ls.get('oyi_companies');
            u.server[slot] = await verschluessle(u.key, { v: 1, keys, meta: {} }, null);
            const stand = JSON.stringify(u.server);
            assert.strictEqual(await u.lauf(), 'scope_mismatch', weg + ': ' + name);
            assert.strictEqual(u.pushes.length, 0, weg + ': ' + name + ' -> kein Push');
            assert.strictEqual(JSON.stringify(u.server), stand, weg + ': ' + name + ' -> Cloud unberührt');
            assert.deepStrictEqual(Store._cache, { [KEY]: JSON.stringify(DATEN), [A]: A_LOKAL }, weg + ': ' + name + ' -> lokal unberührt');
            assert.strictEqual(ls.get('oyi_companies'), registry, weg + ': ' + name + ' -> Registry unberührt');
            assert.ok(!ls.has('oyi_sync_key_mismatch'), weg + ': ' + name + ' -> keine Schlüssel-Sackgasse markiert');
            pruefeWeg(u, weg);
        }
        pass++; console.log('✓ ' + weg + ': vertauschtes Alt-Chiffrat -> scope_mismatch, nichts verändert');

        // 6) Echtes Alt-Chiffrat der Registry heilt sich weiterhin (beide Account-Schlüssel)
        u = await aufbau(mitWorker, false);
        u.server.__account = await verschluessle(u.key, { v: 1, keys: {
            oyi_companies: JSON.parse(ls.get('oyi_companies')), oyi_company_tombstones: [] }, meta: {} }, null);
        assert.strictEqual(await u.lauf(), 'ok', weg + ': Alt-Registry');
        assert.deepStrictEqual(u.pushes.map(p => p.scope), ['__account'], weg + ': Alt-Registry genau ein Push');
        await liesMitAad(u.key, u.server.__account, '__account');
        pass++; console.log('✓ ' + weg + ': Alt-Chiffrat der Registry heilt sich');
    }
    Date.now = echtesNow;
    console.log('\n' + pass + '/12 Tests bestanden ✅');
    process.exit(0);   // Auto-Init-Timer von cloud-sync.js nicht abwarten
})().catch(e => { console.error(e); process.exit(1); });
