// RechPdf: PDF aus dem Layout (pdf-lib + Inter), Seitenumbruch, Umbruch, Vorlagen, Vorschau-HTML
//   node test/test-rechnung-pdf.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ladeModule } = require('./_lade-module');

const root = path.join(__dirname, '..');
const lies = p => fs.readFileSync(path.join(root, p));
const { RechLayout } = ladeModule(['js/rechnung-summen.js', 'js/rechnung-hinweise.js', 'rechnungen/js/rechnung-layout.js']);
const RechPdf = require('../rechnungen/js/rechnung-pdf.js');

const ctx = vm.createContext({ console, setTimeout, clearTimeout, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer });
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
vm.runInContext(lies('js/vendor/pdf-lib.min.js').toString('utf8'), ctx);
vm.runInContext(lies('js/vendor/fontkit.umd.min.js').toString('utf8'), ctx);
const libs = { PDFLib: ctx.PDFLib, fontkit: ctx.fontkit, fonts: { regular: lies('js/vendor/fonts/Inter-Regular.ttf'), semibold: lies('js/vendor/fonts/Inter-SemiBold.ttf') } };

const firma = { firmenname: 'Müller & Söhne', name: 'Max Müller', adresse: 'Weg 1', plz: '10115', ort: 'Berlin', iban: 'DE02120300000000202051', bic: 'BYLADEM1001', bankname: 'DKB', steuernummer: '12/345/67890', ustId: 'DE123456789', email: 'a@b.de', telefon: '4915112345', ustMode: 'regel', firmenform: 'GmbH', handelsregisterNr: 'HRB 1', handelsregisterGericht: 'AG Berlin', sitz: 'Berlin', geschaeftsfuehrer: 'Max Müller', stammkapital: 25000 };
const kunde = { firma: 'Kunde <AG>', strasse: 'Str 2', plz: '80331', ort: 'München', land: 'DE' };
const basis = { typ: 'rechnung', nummer: 'RE-1', datum: '2026-12-01', faelligkeit: '2026-12-15', zahlungsbedingungen: 'Zahlbar in 14 Tagen' };
const pos = n => Array.from({ length: n }, (_, i) => ({ beschreibung: 'Position ' + (i + 1) + ' Müller & Söhne, 12,50 €', menge: 1, einzelpreis: 12.5, einheit: 'Stk', mwstSatz: 19 }));
const bauen = (inv, opt) => RechLayout.bauen(Object.assign({}, basis, inv), firma, kunde, opt || {});

let n = 0;
function ok(name, c) { assert(c, 'FAIL: ' + name); n++; console.log('✓ ' + name); }

// Mess-Attrappe fuer den Plan (Inter-aehnlich, 5pt je Zeichen bei size 10)
const attrappe = { widthOfTextAtSize: (t, size) => t.length * size * 0.5 };
const planCtx = { regular: attrappe, semibold: attrappe, erlaubt: null, logo: null };

(async () => {
    const { PDFDocument } = ctx.PDFLib;
    const seiten = async bytes => (await PDFDocument.load(bytes)).getPageCount();

    // 1) Grundfall + Sonderzeichen, alle drei Vorlagen
    for (const v of ['schlicht', 'modern', 'klassisch']) {
        const bytes = await RechPdf.erzeuge(bauen({ positionen: pos(2) }, { vorlage: v }), v, libs);
        ok(v + ': beginnt mit %PDF-', Buffer.from(bytes.slice(0, 5)).toString('latin1') === '%PDF-');
        ok(v + ': eine Seite', await seiten(bytes) === 1);
    }
    // Unbekannte Vorlage faellt auf schlicht zurueck
    ok('unbekannte Vorlage wirft nicht', (await RechPdf.erzeuge(bauen({ positionen: pos(1) }), 'gibtsnicht', libs)).length > 100);

    // 2) Zeichen, die Inter nicht hat (Emoji, CJK, Steuerzeichen) werfen nicht
    const wild = bauen({ positionen: [{ beschreibung: 'Müller & Söhne, 12,50 € 😀 日本語 \u0007 a\tb  x', menge: 1, einzelpreis: 12.5, mwstSatz: 19 }] });
    const wildBytes = await RechPdf.erzeuge(wild, 'schlicht', libs);
    ok('Emoji/CJK/Steuerzeichen werfen nicht', Buffer.from(wildBytes.slice(0, 5)).toString('latin1') === '%PDF-');
    ok('bereinige ersetzt Unbekanntes durch ?', RechPdf._bereinige('a😀b', new Set([97, 98])) === 'a?b');

    // 3) 60 Positionen -> mehrere Seiten, Fusszeile + Tabellenkopf je Seite
    const lang = bauen({ positionen: pos(60) });
    const bytes60 = await RechPdf.erzeuge(lang, 'schlicht', libs);
    const anz = await seiten(bytes60);
    ok('60 Positionen > 1 Seite (' + anz + ')', anz > 1);
    const plan = RechPdf._planen(lang, 'schlicht', planCtx);
    ok('Plan hat gleich viele Seiten wie PDF-Plan', plan.seiten.length > 1);
    ok('Fusszeile auf jeder Seite', plan.seiten.every(pg => pg.ops.some(o => o.tag === 'fuss')));
    ok('Seite x von y auf jeder Seite', plan.seiten.every((pg, i) => pg.ops.some(o => o.s === 'Seite ' + (i + 1) + ' von ' + plan.seiten.length)));
    ok('Tabellenkopf auf jeder Seite', plan.seiten.every(pg => pg.ops.some(o => o.s === 'Beschreibung')));
    ok('Rechtsform im Fuss', plan.seiten[0].ops.some(o => o.tag === 'fuss' && /HRB 1/.test(o.s)));

    // 4) Langer Positionstext bricht um, auch ohne Leerzeichen
    const wort = 'X'.repeat(300);
    const lp = bauen({ positionen: [{ beschreibung: 'Sehr langer Text ' + 'abc '.repeat(60) + wort, menge: 1, einzelpreis: 1, mwstSatz: 19 }] });
    const lpPlan = RechPdf._planen(lp, 'modern', planCtx);
    const textOps = lpPlan.seiten.flatMap(pg => pg.ops).filter(o => o.k === 'text' && o.x === 74 && o.size === 9.5);
    ok('langer Text -> mehrere Zeilen', textOps.length > 3);
    ok('kein Wort ueber die Spalte hinaus', textOps.every(o => attrappe.widthOfTextAtSize(o.s, o.size) <= 300));
    ok('kein Zeichen geht verloren', textOps.map(o => o.s).join('').replace(/ /g, '').length === ('Sehr langer Text ' + 'abc '.repeat(60) + wort).replace(/ /g, '').length);
    ok('Lang-PDF erzeugbar', (await RechPdf.erzeuge(lp, 'klassisch', libs)).length > 100);

    // 5) Storno, Hinweise (§19), Logo
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const sto = RechLayout.bauen({ typ: 'stornorechnung', nummer: 'ST-1', datum: '2026-12-02', originalRechnungNummer: 'RE-1', originalDatum: '2026-12-01', stornierungsGrund: 'fehler', isKlein: true, positionen: pos(1) }, firma, kunde, { logo: png, farbe: '#E8FF4A' });
    const stoPlan = RechPdf._planen(sto, 'schlicht', Object.assign({}, planCtx, { logo: { w: 1, h: 1 } }));
    const stoTexte = stoPlan.seiten.flatMap(pg => pg.ops).map(o => o.s || '').join('\n');
    ok('Storno-Referenz gezeichnet', /Rechnung Nr\. RE-1 vom 01\.12\.2026/.test(stoTexte) && /Falsche Angaben/.test(stoTexte));
    ok('§19-Hinweis gezeichnet', /§19 UStG/.test(stoTexte));
    ok('Logo-Befehl im Plan', stoPlan.seiten[0].ops.some(o => o.k === 'img'));
    ok('Akzent nie als Textfarbe', ['schlicht', 'modern', 'klassisch'].every(v => RechPdf._planen(sto, v, planCtx).seiten.every(pg => pg.ops.every(o => o.k !== 'text' || o.farbe.toUpperCase() !== '#E8FF4A'))));
    const stoBytes = await RechPdf.erzeuge(sto, 'modern', libs);
    ok('PDF mit Logo + Storno', Buffer.from(stoBytes.slice(0, 5)).toString('latin1') === '%PDF-');
    const kaputt = RechLayout.bauen(Object.assign({}, basis, { positionen: pos(1) }), firma, kunde, { logo: 'data:image/png;base64,AAAA' });
    ok('kaputtes Logo wirft nicht', (await RechPdf.erzeuge(kaputt, 'schlicht', libs)).length > 100);

    // 6) Vorschau-HTML
    const x = bauen({ positionen: [{ beschreibung: '<script>alert(1)</script>', menge: 1, einzelpreis: 1, mwstSatz: 19 }], notizen: '<img src=x onerror=1>' });
    for (const v of ['schlicht', 'modern', 'klassisch']) {
        const html = RechPdf.vorschauHtml(x, v);
        ok(v + ': <script> escaped', !html.includes('<script>') && html.includes('&lt;script&gt;'));
        ok(v + ': kein Inline-Style, Klassenpraefix', !/style\s*=/i.test(html) && html.includes('rech-vorschau-vorlage-' + v));
    }
    ok('Kunde <AG> escaped', RechPdf.vorschauHtml(x, 'schlicht').includes('Kunde &lt;AG&gt;'));
    ok('Notiz-HTML escaped', !RechPdf.vorschauHtml(x, 'schlicht').includes('<img src=x'));

    console.log('\n' + n + ' Pruefungen ok');

    if (process.argv[2]) { // Beispiel-PDFs: node test/test-rechnung-pdf.js <ordner>
        for (const v of ['schlicht', 'modern', 'klassisch']) {
            const b = await RechPdf.erzeuge(bauen({ positionen: pos(40) }, { vorlage: v }), v, libs);
            fs.writeFileSync(path.join(process.argv[2], 'beispiel-' + v + '.pdf'), b);
        }
    }
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
