// Widerrufsfunktion § 356a BGB:  node test/test-widerruf.js
// Geprüft wird api/widerruf.js mit Attrappen für Supabase und den Make-Webhook:
//   1) GET -> 405, fremder Origin -> 403, Body zu groß -> 413
//   2) Pflichtfelder/Stufe fehlen -> 400, nichts gespeichert, kein Webhook
//   3) Honigtopf -> 200 ohne Speicherung
//   4) gültiger Widerruf: Zeile, Webhook (event widerruf, Mail an Käufer, Betreiber-Text), Bestätigungsseite
//   5) KEINE Whop-Aufrufe, keine Erstattung
//   6) Rate-Limit je IP -> 429 nach 5; Rate-Limit-Ausfall bremst nicht (fail-open)
//   7) Supabase UND Webhook aus -> 503; nur einer aus -> 200
//   8) HTML-escaped, CSP; Migration passt zu den RPC-Parametern; Seite/Links/vercel.json
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

let pass = 0, total = 0;
function check(name, cond) { total++; if (cond) { pass++; console.log('✓ ' + name); } else { console.log('✗ ' + name); } }

process.env.SUPABASE_URL = 'https://sb.example';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
process.env.STORAGE_BACKEND = 'supabase';
process.env.ALERT_WEBHOOK_URL = 'https://hook.example/make';

let rows, rl, calls, sbFail, hookFail, rlFail;
function reset() { rows = []; rl = {}; calls = []; sbFail = false; hookFail = false; rlFail = false; }
function ok(body) { return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body), text: () => Promise.resolve(body == null ? '' : JSON.stringify(body)) }); }
function fail(st) { return Promise.resolve({ ok: false, status: st, json: () => Promise.resolve({}), text: () => Promise.resolve('') }); }

global.fetch = function (url, opts) {
    opts = opts || {};
    calls.push({ url: url, opts: opts });
    if (url.indexOf('https://sb.example/rest/v1/rpc/') === 0) {
        const name = url.split('/').pop(), a = JSON.parse(opts.body);
        if (name === 'sync_rate_hit') { if (rlFail) return fail(503); rl[a.p_key] = (rl[a.p_key] || 0) + 1; return ok(rl[a.p_key]); }
        if (sbFail) return fail(503);
        if (name === 'sync_widerruf_add') { const r = Object.assign({ id: rows.length + 1, eingang: '2026-12-18T08:30:00Z' }, a); rows.push(r); return ok({ id: r.id, eingang: r.eingang }); }
        throw new Error('unbekannte rpc ' + name);
    }
    if (url === 'https://hook.example/make') return hookFail ? fail(500) : ok({});
    throw new Error('unerwarteter fetch ' + url);
};

const handler = require(path.join(root, 'api', 'widerruf.js'));

function anfrage(felder, extra) {
    extra = extra || {};
    const body = new URLSearchParams(felder).toString();
    return {
        method: extra.method || 'POST',
        headers: Object.assign({ origin: 'https://getstackr.de', host: 'getstackr.de', 'content-length': String(Buffer.byteLength(body)), 'x-forwarded-for': '1.2.3.4' }, extra.headers || {}),
        body: body
    };
}
function antwort() {
    const r = { statusCode: 0, headers: {}, body: '' };
    r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
    r.status = (c) => { r.statusCode = c; return r; };
    r.send = (b) => { r.body = String(b); return r; };
    r.json = (b) => { r.body = JSON.stringify(b); return r; };
    return r;
}
async function lauf(felder, extra) { const res = antwort(); await handler(anfrage(felder, extra), res); return res; }
const hookCalls = () => calls.filter(c => c.url === 'https://hook.example/make');
const BASIS = { name: 'Kim Kunde', email: 'Kunde@Example.de ', stufe: 'professional', bestellnr: 'ord_123' };

(async function () {
    reset();
    check('GET -> 405', (await lauf(BASIS, { method: 'GET' })).statusCode === 405);
    check('fremder Origin -> 403', (await lauf(BASIS, { headers: { origin: 'https://evil.example' } })).statusCode === 403);
    check('Body zu groß -> 413', (await lauf(BASIS, { headers: { 'content-length': '99999' } })).statusCode === 413);

    reset();
    let r = await lauf({ name: '', email: 'kaputt', stufe: 'gratis' });
    check('Pflichtfelder/Stufe fehlen -> 400', r.statusCode === 400 && ['Namen', 'E-Mail', 'Stufe'].every(w => r.body.indexOf(w) !== -1));
    check('400: nichts gespeichert, kein Webhook', rows.length === 0 && hookCalls().length === 0);

    reset();
    r = await lauf(Object.assign({ website: 'spam' }, BASIS));
    check('Honigtopf -> 200 ohne Speicherung', r.statusCode === 200 && rows.length === 0 && hookCalls().length === 0);

    reset();
    r = await lauf(BASIS);
    check('gültig: 200', r.statusCode === 200);
    check('Zeile mit normalisierter E-Mail, Stufe, Bestellnr', rows.length === 1 && rows[0].p_email === 'kunde@example.de' && rows[0].p_stufe === 'professional' && rows[0].p_bestellnr === 'ord_123');
    const h = JSON.parse(hookCalls()[0].opts.body);
    check('Webhook: event widerruf, E-Mail des Käufers, Nummer', h.event === 'widerruf' && h.email === 'kunde@example.de' && h.widerruf === 'W-1');
    check('Mailtext an Käufer mit § 356a, Eingang, Stufe', /§ 356a BGB/.test(h.mail_text) && /18\. Dezember 2026 um 09:30 Uhr/.test(h.mail_text) && /Stufe: Professional/.test(h.mail_text) && /Eingangsbestätigung/.test(h.mail_betreff));
    check('Betreiber-Text vorhanden, nichts automatisch', /Betreiber|Prüfung und Erstattung von Hand/.test(h.betreiber_text) && /Professional/.test(h.betreiber_betreff));
    check('Webhook mit charset=utf-8', hookCalls()[0].opts.headers['Content-Type'] === 'application/json; charset=utf-8');
    check('Seite: Nummer, Zeitpunkt, Drucken-Hinweis, keine automatische Erstattung', /W-1/.test(r.body) && /18\. Dezember 2026 um 09:30 Uhr/.test(r.body) && /drucke diese Seite/.test(r.body) && /nicht automatisch/.test(r.body));
    check('keine Whop-Aufrufe', calls.every(c => c.url.indexOf('whop.com') === -1));

    reset();
    let codes = [];
    for (let i = 0; i < 7; i++) codes.push((await lauf(BASIS)).statusCode);
    check('IP-Limit: 5 ok, danach 429', codes.slice(0, 5).every(c => c === 200) && codes[5] === 429 && codes[6] === 429);
    reset(); rlFail = true;
    check('Rate-Limit-Ausfall -> fail-open, 200', (await lauf(BASIS)).statusCode === 200);

    reset(); sbFail = true; hookFail = true;
    check('Supabase und Webhook aus -> 503 mit Kontakt', await lauf(BASIS).then(x => x.statusCode === 503 && /mailto:/.test(x.body)));
    reset(); sbFail = true;
    check('nur Supabase aus -> 200', (await lauf(BASIS)).statusCode === 200);
    reset(); hookFail = true;
    r = await lauf(BASIS);
    check('nur Webhook aus -> 200 ohne Mail-Versprechen', r.statusCode === 200 && !/zusätzlich an die angegebene E-Mail/.test(r.body));

    reset();
    r = await lauf(Object.assign({}, BASIS, { name: '<script>alert(1)</script>' }));
    check('Name HTML-escaped', r.body.indexOf('<script>') === -1 && r.body.indexOf('&lt;script&gt;') !== -1);
    check('CSP-Header script-src none', /script-src 'none'/.test(r.headers['content-security-policy'] || ''));

    const sql = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20261218000001_widerrufe.sql'), 'utf8');
    check('Migration: sync_widerruf_add(p_name, p_email, p_stufe, p_bestellnr), 3 Jahre', /sync_widerruf_add\(\s*p_name text, p_email text, p_stufe text, p_bestellnr text\)/.test(sql) && /interval '3 years'/.test(sql));
    const seite = fs.readFileSync(path.join(root, 'academy-widerruf-erklaeren.html'), 'utf8');
    check('Seite: Formular an /api/widerruf, Pflichtfelder, Button', /action="\/api\/widerruf"/.test(seite) && /name="name"[^>]*required/.test(seite) && /name="email"[^>]*required/.test(seite) && /name="stufe"[^>]*required|id="w-stufe" name="stufe" required/.test(seite) && /Vertrag widerrufen<\/button>/.test(seite) && /name="website"/.test(seite));
    check('Seite: kein Skript', !/<script/i.test(seite));
    check('verlinkt aus academy-widerruf.html und reseller-academy.html', ['academy-widerruf.html', 'reseller-academy.html'].every(f => fs.readFileSync(path.join(root, f), 'utf8').indexOf('academy-widerruf-erklaeren.html') !== -1));
    const v = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
    const route = (v.headers || []).find(x => x.source === '/academy-widerruf-erklaeren.html');
    check('vercel.json: CSP-Route fuer die Seite', !!route && /script-src 'none'/.test(route.headers[0].value));

    console.log('\n' + pass + '/' + total + ' Widerrufs-Tests bestanden ' + (pass === total ? '✅' : '❌'));
    if (pass !== total) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
