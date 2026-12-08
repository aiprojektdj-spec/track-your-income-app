// R9: api/sync.js lehnt Pushes ab, sobald der Server die Firma fuehrt:  node test/test-sync-push-sperre.js
'use strict';
const assert = require('assert');
process.env.UPSTASH_REDIS_REST_URL = 'http://redis.mock';
process.env.UPSTASH_REDIS_REST_TOKEN = 'x';
process.env.SUPABASE_URL = 'http://sb.mock';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
delete process.env.STORAGE_BACKEND;
let fuehrt = true;
global.fetch = async (url, opts) => {
    if (url === 'http://redis.mock') return { json: async () => ({ result: JSON.parse(opts.body)[0] === 'GET' ? null : 1 }) };
    if (url.includes('/rpc/firma_modus')) return { ok: true, status: 200, text: async () => JSON.stringify({ server_fuehrt: fuehrt }) };
    if (url.includes('/rpc/')) return { ok: true, status: 200, text: async () => '' };
    if (url.includes('/oauth/userinfo')) return { ok: true, json: async () => ({ sub: 'u1' }) };
    return { ok: true, status: 200, json: async () => ({ valid: true }) };
};
const handler = require('../api/sync.js');
async function push() {
    const res = { code: 0, body: null, setHeader() {} };
    res.status = (c) => { res.code = c; return { json: (b) => { res.body = b; }, end() {} }; };
    await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { action: 'push', scope: 'co_a', version: 0, iv: 'x', ciphertext: 'y' } }, res);
    return res;
}
(async () => {
    let r = await push();
    assert.strictEqual(r.code, 409);
    assert.strictEqual(r.body.error, 'umgezogen');
    fuehrt = false;
    r = await push();
    assert.notStrictEqual(r.body && r.body.error, 'umgezogen');
    console.log('✓ Push-Sperre nur fuer serverfuehrende Firmen');
})().catch((e) => { console.error(e); process.exit(1); });
