// RechTeilen.erzeuge: ZUGFeRD ist freigegeben; Format entscheidet RechErechnung.formatFuer
//   node test/test-rechnung-zugferd-freigabe.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ladeModule } = require('./_lade-module');

const root = path.join(__dirname, '..');
const lies = p => fs.readFileSync(path.join(root, p));

const firma = { firmenname: 'Musterbetrieb', name: 'Max Muster', adresse: 'Weg 1', plz: '10115', ort: 'Berlin', land: 'DE',
    steuernummer: '11/222/33333', ustId: 'DE123456789', email: 'a@b.de', telefon: '4930123', iban: 'DE02120300000000202051', bic: 'BELADEBEXXX', ustMode: 'regel' };
const kunden = [
    { id: 'k1', firma: 'Kunde GmbH', strasse: 'Str 2', plz: '80331', ort: 'München', land: 'DE' },
    { id: 'k2', firma: '', name: 'Privat Person', strasse: 'Str 3', plz: '80331', ort: 'München', land: 'DE' }
];
let settings = firma;
const toasts = [], fragen = [];
let antwort = false;
const globals = {
    TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, crypto: globalThis.crypto, atob, Buffer,
    Blob,
    Store: { getRechCustomers: () => kunden, getSettings: () => settings.nurModus ? { ustMode: 'regel' } : settings, getRechUnternehmen: () => settings.nurModus ? settings.ud : {} },
    Utils: { showToast: (t, a) => toasts.push([t, a]) },
    RechFormularUi: { gewaehlteVorlage: () => 'modern', firmaDaten: () => settings },
    confirm: t => { fragen.push(t); return antwort; }
};
const ctx = ladeModule(['js/rechnung-summen.js', 'js/rechnung-hinweise.js', 'rechnungen/js/rechnung-layout.js',
    'rechnungen/js/xrechnung.js', 'rechnungen/js/rechnung-pdf.js', 'rechnungen/js/rech-zugferd.js',
    'rechnungen/js/rech-erechnung.js', 'rechnungen/js/rechnung-teilen.js'], globals);
ctx.self = ctx; ctx.globalThis = ctx;
vm.runInContext(lies('js/vendor/pdf-lib.min.js').toString('utf8'), ctx);
vm.runInContext(lies('js/vendor/fontkit.umd.min.js').toString('utf8'), ctx);
// Browser-Lader durch Dateien ersetzen
ctx.RechPdfLader = {
    laden: async () => ({ PDFLib: ctx.PDFLib, fontkit: ctx.fontkit,
        fonts: { regular: lies('js/vendor/fonts/Inter-Regular.ttf'), semibold: lies('js/vendor/fonts/Inter-SemiBold.ttf') } }),
    farbprofil: async () => lies('js/vendor/sRGB-v2-micro.icc')
};
const { RechTeilen, RechErechnung } = ctx;

const inv = (extra) => Object.assign({ typ: 'rechnung', nummer: 'RE-1', datum: '2026-12-01', faelligkeit: '2026-12-15', kundeId: 'k1',
    positionen: [{ beschreibung: 'Beratung', menge: 5, einzelpreis: 100, einheit: 'Std.', mwstSatz: 19 }] }, extra || {});
const text = b => Buffer.from(b).toString('latin1');
const bytesVon = async p => Buffer.from(await p.blob.arrayBuffer());

let n = 0;
const ok = (name, c) => { assert(c, 'FAIL: ' + name); n++; console.log('✓ ' + name); };

(async () => {
    ok('Freigabe-Flag ist an', RechErechnung.zugferdFreigegeben === true);

    let p = await RechTeilen.erzeuge(inv());
    let b = await bytesVon(p);
    ok('B2B Inland: ZUGFeRD, PDF mit factur-x.xml', p.zugferd === true && text(b).startsWith('%PDF') && text(b).includes('factur-x.xml'));
    ok('Dateiname bleibt .pdf', p.name === 'RE-1.pdf');

    p = await RechTeilen.erzeuge(inv({ kundeId: 'k2' }));
    ok('Privatkunde: normales PDF', p.zugferd === false && !text(await bytesVon(p)).includes('factur-x.xml'));

    settings = Object.assign({}, firma, { ustMode: 'klein' });
    p = await RechTeilen.erzeuge(inv());
    ok('Kleinunternehmer: normales PDF', p.zugferd === false && !text(await bytesVon(p)).includes('factur-x.xml'));
    settings = firma;

    p = await RechTeilen.erzeuge(inv({ leitwegId: '04011000-1234512345-35' }));
    ok('Leitweg-ID: PDF-Knopf bleibt normales PDF', p.zugferd === false && !text(await bytesVon(p)).includes('factur-x.xml'));

    // Pflichtangabe fehlt (Steuernummer und USt-IdNr.): keine stille Ersatzdatei
    settings = Object.assign({}, firma, { steuernummer: '', ustId: '' });
    antwort = false; fragen.length = 0;
    p = await RechTeilen.erzeuge(inv());
    ok('Pflichtfeld fehlt, Nutzer lehnt ab: keine Datei', p === null);
    ok('Meldung nennt die fehlenden Angaben', fragen.length === 1 && /^Für eine E-Rechnung fehlen: .*(Steuernummer|USt)/i.test(fragen[0]));
    antwort = true;
    p = await RechTeilen.erzeuge(inv());
    ok('Nutzer waehlt normales PDF ausdruecklich', p && p.zugferd === false && text(await bytesVon(p)).startsWith('%PDF'));

    // Ausstellerdaten NUR in getRechUnternehmen (wie im echten Store): Datei entsteht
    settings = { nurModus: true, ud: Object.assign({}, firma) };
    p = await RechTeilen.erzeuge(inv());
    ok('Aussteller nur in getRechUnternehmen: ZUGFeRD', p.zugferd === true && text(await bytesVon(p)).includes('factur-x.xml'));
    settings = { nurModus: true, ud: Object.assign({}, firma, { steuernummer: '', ustId: '' }) };
    antwort = false;
    ok('Daten fehlen wirklich: weiter Ablehnung', (await RechTeilen.erzeuge(inv())) === null);
    antwort = true;
    settings = firma;

    // herunterladen: Abbruch = kein Download; Erfolg = Hinweis
    settings = firma;
    ctx.URL = { createObjectURL: () => 'blob:x', revokeObjectURL() {} };
    let geladen = 0;
    ctx.document = { createElement: () => ({ click() { geladen++; }, remove() {} }), body: { appendChild() {} } };
    toasts.length = 0;
    await RechTeilen.herunterladen(inv());
    ok('Download: Hinweis "Als E-Rechnung (ZUGFeRD) gespeichert"', geladen === 1 && toasts.some(t => /E-Rechnung \(ZUGFeRD\) gespeichert/.test(t[0])));
    console.log(n + ' Pruefungen ok');
})().catch(e => { console.error(e); process.exit(1); });
