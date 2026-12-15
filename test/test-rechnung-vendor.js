// Vendor-Test PDF-Erzeugung:  node test/test-rechnung-vendor.js
// 1) SHA-256 der Dateien == Eintrag in js/vendor/VERSIONS.md
// 2) pdf-lib + fontkit laden im Node-vm, PDF mit eingebetteter Inter-Schrift beginnt mit %PDF-
// 3) RechPdfLader lädt Skripte/Schriften und cached das Promise
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const lies = p => fs.readFileSync(path.join(root, p));
const md = lies('js/vendor/VERSIONS.md').toString('utf8');
const dateien = ['js/vendor/pdf-lib.min.js', 'js/vendor/fontkit.umd.min.js',
    'js/vendor/fonts/Inter-Regular.ttf', 'js/vendor/fonts/Inter-SemiBold.ttf', 'js/vendor/fonts/OFL.txt',
    'js/vendor/sRGB-v2-micro.icc'];

for (const d of dateien) {
    const hash = crypto.createHash('sha256').update(lies(d)).digest('hex');
    const zeile = md.split('\n').find(l => l.includes('`' + d + '`'));
    assert.ok(zeile, d + ' fehlt in VERSIONS.md');
    assert.ok(zeile.includes(hash), d + ': SHA-256 stimmt nicht mit VERSIONS.md überein');
}
console.log('ok SHA-256 aller ' + dateien.length + ' Dateien stimmt mit VERSIONS.md');

const ctx = vm.createContext({ console, setTimeout, clearTimeout, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer });
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
vm.runInContext(lies('js/vendor/pdf-lib.min.js').toString('utf8'), ctx);
vm.runInContext(lies('js/vendor/fontkit.umd.min.js').toString('utf8'), ctx);
assert.strictEqual(typeof ctx.PDFLib.PDFDocument, 'function', 'PDFLib.PDFDocument fehlt');
assert.ok(ctx.fontkit, 'fontkit fehlt');
console.log('ok pdf-lib und fontkit im vm ladbar');

(async () => {
    const { PDFDocument } = ctx.PDFLib;
    const doc = await PDFDocument.create();
    doc.registerFontkit(ctx.fontkit);
    const font = await doc.embedFont(lies('js/vendor/fonts/Inter-Regular.ttf'));
    doc.addPage().drawText('Rechnung äöü €', { font, size: 12 });
    const bytes = await doc.save();
    assert.strictEqual(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-');
    console.log('ok PDF mit eingebetteter Inter erzeugt (' + bytes.length + ' B)');

    // Loader mit Browser-Attrappen
    const geladen = [];
    const doku = { head: { appendChild(s) { geladen.push(s.src); setTimeout(() => s.onload(), 0); } },
        createElement: () => ({}) };
    const lctx = vm.createContext({ console, setTimeout, Promise, Error,
        document: doku, fetch: async u => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(3) }) });
    lctx.window = { PDFLib: 'P', fontkit: 'F' };
    vm.runInContext(lies('rechnungen/js/pdf-lader.js').toString('utf8')
        .replace(/^const RechPdfLader/m, 'var RechPdfLader'), lctx);
    const a = await lctx.RechPdfLader.laden();
    const b = await lctx.RechPdfLader.laden();
    assert.strictEqual(a, b, 'laden() muss das Ergebnis cachen');
    assert.deepStrictEqual(geladen, ['../js/vendor/pdf-lib.min.js', '../js/vendor/fontkit.umd.min.js']);
    assert.strictEqual(a.fonts.regular.byteLength, 3);
    assert.strictEqual(a.PDFLib, 'P');
    console.log('ok RechPdfLader lädt einmal');

    // Farbprofil: eigener, ebenfalls gecachter Abruf (nicht Teil von laden(), normale PDFs brauchen es nicht)
    const p1 = await lctx.RechPdfLader.farbprofil();
    const p2 = await lctx.RechPdfLader.farbprofil();
    assert.strictEqual(p1, p2, 'farbprofil() muss cachen');
    assert.strictEqual(p1.byteLength, 3);
    assert.strictEqual(lctx.RechPdfLader.FARBPROFIL, '../js/vendor/sRGB-v2-micro.icc');
    console.log('ok RechPdfLader.farbprofil lädt einmal');
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
