// Probelauf der Alt-Sync-Loeschung ueber den echten Endpunkt api/blob-cleanup.js gegen einen
// Supabase-Preview-Branch. Nur erfundene Daten.
//
//   $env:SUPABASE_URL = 'https://<branch-ref>.supabase.co'
//   node scripts/probelauf-alt-sync.js      (fragt verdeckt nach dem service_role-Key; oder --zwischenablage)
//
// Voraussetzung: auf dem Branch laufen Basis-Migrationen (sync, storage, ...) und das Prod-Delta.
'use strict';

var url = process.env.SUPABASE_URL || '', key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!url) { console.log('SUPABASE_URL fehlt.'); process.exit(1); }
if (url.indexOf('usrhhjwvoefjdgrwovkg') !== -1) { console.log('Abbruch: das ist die Produktion.'); process.exit(1); }

// Key verdeckt abfragen, damit er weder in der Shell-Historie noch auf dem Schirm landet
function frage() {
    return new Promise(function (fertig) {
        var rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        process.stdout.write('service_role-Key des Branches einfuegen, dann Enter: ');
        rl._writeToOutput = function () {};
        rl.question('', function (a) { rl.close(); process.stdout.write('\n'); fertig(a.trim()); });
    });
}

// Key aus der Zwischenablage (Windows); nach einem vollen Durchlauf wird sie geleert. Nur ein service_role-Key genau
// dieses Branches wird angenommen, der Wert wird nie ausgegeben.
function ausZwischenablage() {
    var cp = require('child_process');
    var k = cp.execSync('powershell -NoProfile -Command Get-Clipboard', { encoding: 'utf8' }).trim();
    var p = {};
    try { p = JSON.parse(Buffer.from(k.split('.')[1], 'base64url').toString('utf8')); } catch (e) {}
    if (p.role !== 'service_role' || url.indexOf('//' + p.ref + '.') === -1) {
        console.log('In der Zwischenablage liegt nicht der service_role-Key dieses Branches. Bitte neu kopieren.');
        process.exit(1);
    }
    return k;
}

(async function () {
if (!key && process.argv.indexOf('--zwischenablage') !== -1) key = ausZwischenablage();
if (!key) key = await frage();
if (!key) { console.log('Kein Key eingegeben.'); process.exit(1); }
process.env.SUPABASE_SERVICE_ROLE_KEY = key;

process.env.STORAGE_BACKEND = 'supabase';
process.env.BLOB_BACKEND = 'supabase';
process.env.CRON_SECRET = 'probelauf';
['STORAGE_MIRROR', 'ALERT_WEBHOOK_URL', 'WHOP_API_KEY', 'BLOB_READ_WRITE_TOKEN', 'ALT_SYNC_STICHTAG',
 'ALT_SYNC_LOESCHUNG', 'SYNC_LOESCHUNG'].forEach(function (k) { delete process.env[k]; });

// Der Endpunkt raeumt nebenbei in Vercel Blob auf; hier gibt es keinen Zugang -> leere Attrappe
require.cache[require.resolve('@vercel/blob')] = { exports: {
    list: async function () { return { blobs: [], hasMore: false }; }, del: async function () {}, put: async function () {} } };

var store   = require('../api/_sync-store.js');
var db      = require('../api/_db.js');
var cleanup = require('../api/blob-cleanup.js');

var U = 'user_probelauf_' + Date.now(), ALT = 'co_probealt' + Date.now(), NEU = 'co_probeneu' + Date.now();
var ok = 0, alle = 0;
function check(name, bed) { alle++; if (bed) ok++; console.log((bed ? '✓ ' : '✗ ') + name); }

function lauf() {
    return new Promise(function (fertig) {
        var res = { setHeader: function () {}, status: function (s) { return {
            json: function (j) { fertig({ status: s, body: j }); }, end: function () { fertig({ status: s }); } }; } };
        cleanup({ method: 'GET', url: '/api/blob-cleanup', query: {}, headers: { authorization: 'Bearer probelauf' } }, res);
    });
}
async function scopes() { return (await store.listScopesAlle(U)) || []; }
async function offen() { return ((await db.rpc('sync_umgezogene_firmen', {})) || []).map(function (r) { return r.company_id; }); }

    for (var s of ['__account', ALT, NEU]) {
        await store.claimScope(U, s, 20);
        await store._backends.supabase.put(U, s, { version: 1, ct: 'probe' });
    }
    var r = await fetch(url.replace(/\/+$/, '') + '/rest/v1/alt_sync_umzug', {
        method: 'POST',
        headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_id: ALT, user_id: U, umgezogen_am: new Date(Date.now() - 31 * 86400000).toISOString() })
    });
    check('Testdaten angelegt (Umzug vor 31 Tagen)', r.ok && (await scopes()).indexOf(ALT) !== -1);

    var a = await lauf();
    check('Probelauf: Endpunkt 200', a.status === 200);
    check('Probelauf: nichts geloescht, Firma bleibt offen', (await scopes()).indexOf(ALT) !== -1 && (await offen()).indexOf(ALT) !== -1);

    process.env.ALT_SYNC_LOESCHUNG = 'aktiv';
    var b = await lauf();
    var danach = await scopes();
    check('Scharf: Endpunkt 200', b.status === 200);
    check('Scharf: umgezogene Firma geloescht und erledigt', danach.indexOf(ALT) === -1 && (await offen()).indexOf(ALT) === -1);
    check('Scharf: zweite Firma und Kontoliste bleiben', danach.indexOf(NEU) !== -1 && !!(await store.get(U, '__account')));

    console.log('\n' + ok + '/' + alle + ' bestanden. Danach Branch loeschen.');
    if (ok === alle && process.argv.indexOf('--zwischenablage') !== -1)
        require('child_process').execSync('powershell -NoProfile -Command "Set-Clipboard -Value $null"');
    process.exitCode = ok === alle ? 0 : 1;
})().catch(function (e) { console.log('✗ Abbruch: ' + e.message); process.exitCode = 1; });
