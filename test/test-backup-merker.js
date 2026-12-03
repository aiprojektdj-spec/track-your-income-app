// Backup-Merker je Firma: ein Export von Firma A darf Firma B nicht als gesichert zeigen.
//   node test/test-backup-merker.js
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module');

function makeLS(init) {
    const m = new Map(Object.entries(init || {}));
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); },
        removeItem: k => { m.delete(k); }, key: i => Array.from(m.keys())[i] ?? null, get length() { return m.size; } };
}
const A = { id: 'co_a', name: 'Firma A' }, B = { id: 'co_b', name: 'Firma B' };
function welt(firmen, extra) {
    const ls = makeLS(Object.assign({ oyi_companies: JSON.stringify(firmen) }, extra));
    const toasts = [];
    const seiten = ('Dashboard Buchungen Lager Euer Ausgaben Statistiken Protokoll Retouren Fahrtenbuch Kassenbuch Steuertermine '
        + 'Materiallager Akademie GbrModul Afa Privatbuchungen UstVoranmeldung Ksk BankImport Steuerberater Vorsteuer OSS '
        + 'Koerperschaftsteuer Bilanz Rechtsform Lohnsteuer Gewerbesteuer Bestandscheck').split(' ');
    const c = ladeModule(['js/utils.js', 'js/store.js', 'js/backup-merker.js', 'js/app.js'], {
        ...Object.fromEntries(seiten.map(s => [s, {}])),
        localStorage: ls, sessionStorage: makeLS(), setTimeout: f => { f(); return 0; }, clearTimeout: () => {},
        navigator: {}, MutationObserver: class { observe() {} }, document: { body: {}, readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
        addEventListener() {}
    });
    c.Utils.showToast = t => toasts.push(t);
    c.Store._companyId = firmen[0].id;
    c.erinnerung = id => { toasts.length = 0; c.Store._companyId = id; c.App._checkBackupReminder(); return toasts.join(' '); };
    c.ls = ls;
    return c;
}
let n = 0; const ok = t => { n++; console.log('✓ ' + t); };

(async () => {
    let c = welt([A, B]);
    c.BackupMerker.exportiert();
    assert.strictEqual(c.erinnerung('co_a'), '');
    assert.match(c.erinnerung('co_b'), /Backup/);
    assert.match(c.erinnerung('co_b'), /Firma B/);
    ok('Export von A unterdrueckt die Erinnerung fuer B nicht');

    const alt = new Date().toISOString();
    c = welt([A, B], { last_backup_date: alt });
    assert.strictEqual(c.BackupMerker.lesen('last_backup_date', 'co_a'), null);
    assert.strictEqual(c.BackupMerker.lesen('last_backup_date', 'co_b'), null);
    ok('alter globaler Wert zaehlt bei mehreren Firmen nicht');

    c = welt([A], { last_backup_date: alt });
    assert.strictEqual(c.BackupMerker.lesen('last_backup_date', 'co_a'), alt);
    assert.strictEqual(c.ls.getItem('co_a__last_backup_date'), alt);
    assert.strictEqual(c.ls.getItem('last_backup_date'), null);
    ok('alter globaler Wert geht bei genau einer Firma an diese ueber');

    c = welt([A, B]);
    c.BackupMerker.alleExportiert();
    assert.strictEqual(c.erinnerung('co_a'), '');
    assert.strictEqual(c.erinnerung('co_b'), '');
    ok('Komplett-Backup gilt fuer alle Firmen');

    // Datei-Backup: Firmenwechsel waehrend des Schreibens darf den Merker nicht umbiegen
    c = welt([A, B]);
    c.Store._fsDirHandle = { getFileHandle: async () => ({ createWritable: async () => ({ write: async () => {}, close: async () => {} }) }) };
    c.Store._createZip = async () => { c.Store._companyId = 'co_b'; return { buffer: new ArrayBuffer(0) }; };
    c.Store._pruneFileSystemBackups = async () => {};
    assert.ok(await c.Store.writeFileSystemBackup());
    assert.ok(c.BackupMerker.lesen('_fs_backup_last', 'co_a'));
    assert.ok(c.BackupMerker.lesen('_fs_backup_last_file', 'co_a'));
    assert.strictEqual(c.BackupMerker.lesen('_fs_backup_last', 'co_b'), null);
    ok('Datei-Backup merkt sich die exportierte Firma');

    console.log(n + ' Tests bestanden');
})().catch(e => { console.error(e); process.exit(1); });
