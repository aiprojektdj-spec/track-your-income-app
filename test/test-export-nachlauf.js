// Nur-Lese-Export für Gekündigte:  node test/test-export-nachlauf.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

global.localStorage = { getItem: () => 'tok' };
const E = require('../js/export-nachlauf.js');
const Zip = require('../js/zip.js');
// Der echte CSV-Helfer aus js/utils.js (die Datei selbst braucht einen Browser)
const quelle = read('js/utils.js').replace(/\r\n/g, '\n').match(/\n    buildCSV\(rows\) \{[\s\S]*?\n    \},/)[0];
const buildCSV = new Function('return ({' + quelle + '}).buildCSV')();

let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };

(async () => {
    const bild = 'data:image/png;base64,' + Buffer.from('PNGDATEN').toString('base64');
    const zeilen = [
        { t: 'r', art: 'sales', id: 's1', data: { id: 's1', titel: '=HYPERLINK("x")', preis: 12.5, notiz: '\t=1+1', meta: { a: 1 } }, geloescht: false },
        { t: 'r', art: 'sales', id: 's2', data: { id: 's2', titel: 'weg' }, geloescht: true },
        { t: 'r', art: 'eb_belege', id: 'EB-1', data: { id: 'EB-1', foto: bild, alt: { __blobref__: true, url: 'x' } }, geloescht: false },
        { t: 's', key: 'settings', data: { logo: bild } }
    ];
    const erg = E.dateien({ id: 'co_1', name: 'Firma' }, zeilen, { buildCSV, ausDataUrl: Zip.ausDataUrl });
    const datei = (n) => erg.dateien.find((d) => d.name === n);
    const json = JSON.parse(datei('daten.json').data);
    assert.strictEqual(json.datensaetze.length, 3);
    assert.strictEqual(json.einstellungen.length, 1);
    assert.strictEqual(json.datensaetze[2].data.foto, bild);
    ok('JSON enthält alle Datensätze und Einstellungen unverändert');

    const csv = datei('csv/sales.csv').data;
    assert.ok(csv.includes('\'=HYPERLINK') && !/(^|;)"?=/m.test(csv), 'Formel entschärft');
    assert.ok(csv.includes('\'\t=1+1'), 'auch mit führendem Tab');
    assert.ok(csv.includes('12,5') && !csv.includes('weg'), 'Dezimalkomma, Gelöschte nicht in CSV');
    ok('CSV je Datenart, gegen Formel-Injektion abgesichert');

    assert.strictEqual(erg.belege, 2);
    assert.strictEqual(erg.fehlend, 1);
    const beleg = erg.dateien.find((d) => d.name.startsWith('belege/eb_belege_EB-1') && d.name.endsWith('.png'));
    assert.strictEqual(Buffer.from(beleg.data).toString(), 'PNGDATEN');
    assert.ok(datei('csv/eb_belege.csv').data.includes(beleg.name));
    assert.ok(Zip.build(erg.dateien).length > 100);
    ok('Belege als Dateien, in der CSV verwiesen, fehlende gemeldet');

    // Abruf: blättert, verkleinert bei zu großer Antwort, nur 'pull'
    const rufe = [];
    const holen = async (url, o) => {
        const b = JSON.parse(o.body);
        rufe.push(b);
        if (b.limit > 20) return { ok: false, status: 500 };
        return { ok: true, status: 200, json: async () => b.seq === 0
            ? { rows: [{ n: 1 }], mehr: true, bis: 7 } : { rows: [{ n: 2 }], mehr: false, bis: 9 } };
    };
    assert.deepStrictEqual(await E.ladeZeilen('co_1', holen), [{ n: 1 }, { n: 2 }]);
    assert.ok(rufe.every((r) => r.action === 'pull'));
    await assert.rejects(E.ladeZeilen('co_1', async () => ({ ok: false, status: 403 })), /403/);
    ok('Abruf blättert, nur lesend, 403 bricht ab');

    const src = read('js/export-nachlauf.js');
    assert.ok(!/setItem|removeItem|action: '(?!pull)/.test(src), 'kein Schreiben');
    assert.ok(/ExportNachlauf\.anbieten/.test(read('js/whop-auth.js')));
    for (const seite of ['app.html', 'eigenbelege/index.html', 'lager/index.html', 'rechnungen/index.html'])
        assert.ok(read(seite).includes('js/export-nachlauf.js'), seite);
    ok('kein Schreibzugriff, im Kaufbildschirm auf allen Gate-Seiten eingehängt');

    console.log('\n' + pass + '/5 bestanden');
})().catch((e) => { console.error(e); process.exit(1); });
