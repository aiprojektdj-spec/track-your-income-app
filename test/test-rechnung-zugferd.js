// RechZugferd: ZUGFeRD/Factur-X (EN 16931) = PDF/A-3b mit eingebetteter CII-XML
//   node test/test-rechnung-zugferd.js
// Prueft die Struktur, die ohne Validator pruefbar ist. Die PDF/A-Konformitaet selbst
// (veraPDF) und die Factur-X-Schematron-Pruefung sind NICHT Teil dieses Tests.
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const { ladeModule } = require('./_lade-module');

const root = path.join(__dirname, '..');
const lies = p => fs.readFileSync(path.join(root, p));

// pdf-lib im SELBEN Kontext wie die Module (wie im Browser ein Realm, sonst scheitert pdf-libs
// instanceof-Date-Pruefung bei attach())
const ctx = ladeModule(['js/rechnung-summen.js', 'js/rechnung-hinweise.js', 'rechnungen/js/rechnung-layout.js',
    'rechnungen/js/xrechnung.js', 'rechnungen/js/rechnung-pdf.js', 'rechnungen/js/rech-zugferd.js'],
    { TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, crypto: globalThis.crypto, atob, Buffer });
ctx.self = ctx; ctx.globalThis = ctx;
vm.runInContext(lies('js/vendor/pdf-lib.min.js').toString('utf8'), ctx);
vm.runInContext(lies('js/vendor/fontkit.umd.min.js').toString('utf8'), ctx);
const libs = {
    PDFLib: ctx.PDFLib, fontkit: ctx.fontkit,
    fonts: { regular: lies('js/vendor/fonts/Inter-Regular.ttf'), semibold: lies('js/vendor/fonts/Inter-SemiBold.ttf') },
    icc: lies('js/vendor/sRGB-v2-micro.icc')
};
const { RechLayout, XRechnung, RechZugferd } = ctx;

// Import-Modul: extractFromPdf ist intern, fuer den Rundlauf herausgereicht (Datei bleibt unveraendert)
// IMPORT_DATEI: anderer Stand des Import-Moduls (RED-Nachweis gegen git show HEAD~1:...)
const ictx = vm.createContext({ console, Uint8Array, String, DecompressionStream, Response, Blob, TextDecoder });
vm.runInContext((process.env.IMPORT_DATEI ? fs.readFileSync(process.env.IMPORT_DATEI) : lies('rechnungen/js/erechnung-import.js')).toString('utf8')
    .replace('return { render: render, init: init };', 'return { render: render, init: init, _extractFromPdf: extractFromPdf };'), ictx);
assert.strictEqual(typeof ictx.ERechnungImport._extractFromPdf, 'function', 'Import-Hook greift nicht');

const firma = { firmenname: 'Müller & Söhne', name: 'Max Müller', adresse: 'Weg 1', plz: '10115', ort: 'Berlin', iban: 'DE02120300000000202051', bic: 'BYLADEM1001', steuernummer: '12/345/67890', ustId: 'DE123456789', email: 'a@b.de', telefon: '4915112345', ustMode: 'regel' };
const kunde = { firma: 'Kunde <AG>', strasse: 'Str 2', plz: '80331', ort: 'München', land: 'DE' };
const posten = [{ beschreibung: 'Beratung äöü', menge: 2, einzelpreis: 100, einheit: 'Std.', mwstSatz: 19 }, { beschreibung: 'Buch', menge: 1, einzelpreis: 20, einheit: 'Stk', mwstSatz: 7 }];
const inv = { typ: 'rechnung', nummer: 'RE-1', datum: '2026-12-01', faelligkeit: '2026-12-15', zahlungsbedingungen: 'Zahlbar in 14 Tagen', positionen: posten };

// PNG 2x1 RGBA mit halbtransparentem Pixel (wuerde in pdf-lib eine /SMask erzeugen)
function pngMitAlpha() {
    const chunk = (typ, daten) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(daten.length);
        const td = Buffer.concat([Buffer.from(typ, 'latin1'), daten]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
        return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
    const roh = Buffer.from([0, 255, 0, 0, 255, 0, 0, 255, 128]);
    return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(roh)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

let n = 0;
function ok(name, c) { assert(c, 'FAIL: ' + name); n++; console.log('✓ ' + name); }

(async () => {
    const { PDFDocument, PDFName, PDFArray, PDFDict, PDFRawStream } = ctx.PDFLib;

    // 1) XRechnung ohne Option unveraendert (Hash vom Stand vor Task 6), Profilschalter en16931
    const xmlStd = XRechnung.generate(Object.assign({ leitwegId: 'K-1' }, inv), firma, kunde);
    ok('XRechnung ohne Option byte-gleich zum Stand vor Task 6',
        crypto.createHash('sha256').update(xmlStd, 'utf8').digest('hex') === 'b98dd5b1f44a7accd7ebb17cac1be1a731fab774c0d8ac172ff62fb038fb9355');
    const xmlEn = XRechnung.generate(Object.assign({ leitwegId: 'K-1' }, inv), firma, kunde, { profil: 'en16931' });
    ok('Profil en16931: Kennung urn:cen.eu:en16931:2017', xmlEn.includes('<ram:ID>urn:cen.eu:en16931:2017</ram:ID>') && !xmlEn.includes('xrechnung'));
    ok('Profil en16931: sonst identisch', xmlEn.replace('urn:cen.eu:en16931:2017<', 'X<') === xmlStd.replace('urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0<', 'X<'));
    // FX-SCH-R-001750 (Mustang): im Profil EN 16931 kein ExemptionReason(Code) auf Positionsebene
    const diffInv = Object.assign({}, inv, { leitwegId: 'K-1', positionen: [{ beschreibung: 'Gebrauchte Jacke', menge: 1, einzelpreis: 50, mwstSatz: 0, differenzbesteuert: true, warenart: 'gebraucht' }] });
    const diffStd = XRechnung.generate(diffInv, firma, kunde);
    const diffEn = XRechnung.generate(diffInv, firma, kunde, { profil: 'en16931' });
    const posTeil = t => t.split('<ram:IncludedSupplyChainTradeLineItem>').slice(1).map(b => b.split('</ram:IncludedSupplyChainTradeLineItem>')[0]).join('');
    const kopfTeil = t => t.split('<ram:ApplicableHeaderTradeSettlement>')[1];
    ok('en16931: kein ExemptionReason/-Code in Positionen', !/ExemptionReason/.test(posTeil(diffEn)));
    ok('en16931: ExemptionReason im Kopf vorhanden', /<ram:ExemptionReason>Gebrauchtgegenstände\/Sonderregelung<\/ram:ExemptionReason>/.test(kopfTeil(diffEn)));
    ok('en16931: Kopf-Steueraufschluesselung unveraendert', kopfTeil(diffEn) === kopfTeil(diffStd));
    ok('en16931: pruefeRegeln meldet nichts (BR-E-10 gilt der Kopf-Aufschluesselung BG-23)', XRechnung.pruefeRegeln(diffEn).length === 0);
    ok('Standard (XRechnung): ExemptionReason in Positionen bleibt', /<ram:ExemptionReason>/.test(posTeil(diffStd)));
    const igInv = Object.assign({}, diffInv, { positionen: [{ beschreibung: 'Ware', menge: 1, einzelpreis: 50, mwstSatz: 0, igArt: 'ware' }] });
    const igKunde = Object.assign({}, kunde, { land: 'AT', ustIdNr: 'ATU12345678' });
    ok('en16931: auch kein ExemptionReasonCode in Positionen (ig. Lieferung)', !/ExemptionReason/.test(posTeil(XRechnung.generate(igInv, firma, igKunde, { profil: 'en16931' })))
        && /VATEX-EU-IC/.test(posTeil(XRechnung.generate(igInv, firma, igKunde))));
    ok('Pflichtfelder ohne Option unveraendert (BR-DE-15 bleibt)', XRechnung.validatePflichtfelder(inv, firma, kunde).some(x => /BR-DE-15/.test(x)));
    ok('Pflichtfelder en16931 ohne XRechnung-Sonderregeln BR-DE', XRechnung.validatePflichtfelder(inv, {}, kunde, { profil: 'en16931' }).every(x => !/BR-DE/.test(x)));

    // 2) Erzeugen (stornierte Rechnung mit Wasserzeichen + halbtransparentem Logo: beides darf keine Transparenz ergeben)
    const sto = Object.assign({}, inv, { status: 'storniert' }); // stornierte Rechnung = Wasserzeichen STORNIERT
    const layout = RechLayout.bauen(sto, firma, kunde, { logo: pngMitAlpha() });
    ok('Layout hat Wasserzeichen', !!layout.wasserzeichen);
    const bytes = await RechZugferd.erzeuge(layout, 'modern', { inv: sto, settings: firma, kunde }, libs);
    ok('Ergebnis ist Uint8Array mit %PDF-', bytes instanceof Uint8Array && Buffer.from(bytes.slice(0, 5)).toString('latin1') === '%PDF-');
    const roh = Buffer.from(bytes).toString('latin1');
    const xmlErw = XRechnung.generate(sto, firma, kunde, { profil: 'en16931' });

    // 3) Anhang
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const kat = doc.catalog;
    const namen = kat.lookup(PDFName.of('Names'), PDFDict).lookup(PDFName.of('EmbeddedFiles'), PDFDict).lookup(PDFName.of('Names'), PDFArray);
    ok('genau ein Anhang', namen.size() === 2);
    const fs1 = namen.lookup(1, PDFDict);
    ok('Anhang heisst factur-x.xml', namen.lookup(0).decodeText() === 'factur-x.xml' && fs1.lookup(PDFName.of('F')).decodeText() === 'factur-x.xml' && fs1.lookup(PDFName.of('UF')).decodeText() === 'factur-x.xml');
    ok('AFRelationship /Alternative', fs1.lookup(PDFName.of('AFRelationship')) === PDFName.of('Alternative'));
    const strom = fs1.lookup(PDFName.of('EF'), PDFDict).lookup(PDFName.of('F'));
    ok('Subtype text/xml (als /text#2Fxml)', strom.dict.lookup(PDFName.of('Subtype')) === PDFName.of('text/xml') && roh.includes('/Subtype /text#2Fxml'));
    ok('Params mit ModDate', !!strom.dict.lookup(PDFName.of('Params'), PDFDict).lookup(PDFName.of('ModDate')));
    const inhalt = strom.dict.lookup(PDFName.of('Filter')) === PDFName.of('FlateDecode') ? zlib.inflateSync(Buffer.from(strom.contents)) : Buffer.from(strom.contents);
    ok('Anhang ist die CII-XML (Profil en16931)', inhalt.toString('utf8') === xmlErw);
    const af = kat.lookup(PDFName.of('AF'), PDFArray);
    ok('Katalog /AF zeigt auf die Dateispezifikation', af.size() === 1 && af.get(0) === namen.get(1));

    // 4) OutputIntent mit sRGB-Profil
    const oi = kat.lookup(PDFName.of('OutputIntents'), PDFArray).lookup(0, PDFDict);
    ok('OutputIntent /GTS_PDFA1', oi.lookup(PDFName.of('S')) === PDFName.of('GTS_PDFA1') && oi.lookup(PDFName.of('Type')) === PDFName.of('OutputIntent'));
    ok('OutputConditionIdentifier gesetzt', /sRGB/.test(oi.lookup(PDFName.of('OutputConditionIdentifier')).decodeText()));
    const icc = oi.lookup(PDFName.of('DestOutputProfile'));
    ok('DestOutputProfile N 3', icc.dict.lookup(PDFName.of('N')).asNumber() === 3);
    const iccInhalt = icc.dict.lookup(PDFName.of('Filter')) ? zlib.inflateSync(Buffer.from(icc.contents)) : Buffer.from(icc.contents);
    ok('ICC-Profil eingebettet wie geliefert', iccInhalt.equals(Buffer.from(libs.icc)));

    // 5) XMP
    const meta = kat.lookup(PDFName.of('Metadata'));
    ok('Metadata-Stream Type/Subtype', meta.dict.lookup(PDFName.of('Type')) === PDFName.of('Metadata') && meta.dict.lookup(PDFName.of('Subtype')) === PDFName.of('XML'));
    ok('Metadata ungefiltert', !meta.dict.has(PDFName.of('Filter')));
    const xmp = Buffer.from(meta.contents).toString('utf8');
    ok('XMP xpacket-Rahmen', /^<\?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"\?>/.test(xmp) && /<\?xpacket end="w"\?>$/.test(xmp));
    ok('pdfaid:part 3', /<pdfaid:part>3<\/pdfaid:part>/.test(xmp));
    ok('pdfaid:conformance B', /<pdfaid:conformance>B<\/pdfaid:conformance>/.test(xmp));
    ok('fx:DocumentType INVOICE', /<fx:DocumentType>INVOICE<\/fx:DocumentType>/.test(xmp));
    ok('fx:DocumentFileName factur-x.xml', /<fx:DocumentFileName>factur-x.xml<\/fx:DocumentFileName>/.test(xmp));
    ok('fx:Version 1.0', /<fx:Version>1.0<\/fx:Version>/.test(xmp));
    ok('fx:ConformanceLevel EN 16931', /<fx:ConformanceLevel>EN 16931<\/fx:ConformanceLevel>/.test(xmp));
    ok('fx-Namespace', xmp.includes('xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#"'));
    ok('Extension-Schema-Beschreibung', xmp.includes('<pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>')
        && xmp.includes('<pdfaSchema:prefix>fx</pdfaSchema:prefix>')
        && ['DocumentFileName', 'DocumentType', 'Version', 'ConformanceLevel'].every(p => xmp.includes('<pdfaProperty:name>' + p + '</pdfaProperty:name>')));
    ok('XMP escaped (& im Firmennamen)', xmp.includes('Müller &amp; Söhne') && !xmp.includes('Müller & Söhne'));

    // 6) Info-Dictionary == XMP
    const info = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
    const dInfo = name => info.lookup(PDFName.of(name));
    const pdfDatum = s => s.replace(/^D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
    const xmpWert = tag => (xmp.match(new RegExp('<' + tag + '>([^<]*)</' + tag + '>')) || [])[1];
    ok('CreationDate == xmp:CreateDate', pdfDatum(dInfo('CreationDate').asString()) === xmpWert('xmp:CreateDate'));
    ok('ModDate == xmp:ModifyDate', pdfDatum(dInfo('ModDate').asString()) === xmpWert('xmp:ModifyDate'));
    ok('Producer == pdf:Producer', dInfo('Producer').decodeText() === xmpWert('pdf:Producer'));
    ok('Creator == xmp:CreatorTool', dInfo('Creator').decodeText() === xmpWert('xmp:CreatorTool'));
    ok('Title == dc:title', xmp.includes('<rdf:li xml:lang="x-default">' + dInfo('Title').decodeText() + '</rdf:li>'));
    ok('Author == dc:creator', xmp.includes('<dc:creator><rdf:Seq><rdf:li>' + dInfo('Author').decodeText().replace(/&/g, '&amp;') + '</rdf:li></rdf:Seq></dc:creator>'));

    // 7) Trailer-ID, keine Transparenz, kein JS, keine Verschluesselung, keine Objektstreams
    const id = doc.context.trailerInfo.ID;
    ok('Trailer /ID mit zwei Eintraegen', id && doc.context.lookup(id, PDFArray).size() === 2 && /\/ID \[/.test(roh));
    ok('keine /SMask, /CA, /ca in den Dictionaries', !/\/(SMask|CA|ca)[\s\/\[(<0-9.]/.test(roh.replace(/stream\r?\n[\s\S]*?endstream/g, '')));
    ok('kein JavaScript, keine Verschluesselung', !/\/(JavaScript|JS|Encrypt)[\s\/\[(<]/.test(roh));
    ok('keine Objektstreams', !/\/Type \/ObjStm/.test(roh) && !/\/Type \/XRef/.test(roh));
    ok('Logo trotzdem drin (ohne Alpha, auf Weiss)', /\/Subtype \/Image/.test(roh));
    ok('PDF-1.7 Kopf mit Binaerkommentar', /^%PDF-1\.7\n%[\x80-\xff]{4}/.test(roh));
    // Wasserzeichen unter dem Inhalt: erster Zeichenbefehl der Seite ist das STORNIERT
    const seite = doc.getPage(0).node;
    const cs = seite.lookup(PDFName.of('Contents'));
    const ersteStroeme = cs instanceof PDFArray ? cs.lookup(0) : cs;
    const csText = zlib.inflateSync(Buffer.from(ersteStroeme.contents)).toString('latin1');
    ok('Wasserzeichen deckend hellgrau, vor dem Inhalt gezeichnet', /^[\s\S]*?0\.9\d* 0\.9\d* 0\.9\d* rg/.test(csText.slice(0, 400)));

    // 8) Rundlauf ueber den eigenen Import
    const gelesen = await ictx.ERechnungImport._extractFromPdf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    ok('erechnung-import findet die XML im PDF', gelesen === xmlErw.trimEnd()); // Flate-Stream, per DecompressionStream als UTF-8 gelesen
    ok('Import sieht das EN-16931-Profil', gelesen.includes('urn:cen.eu:en16931:2017'));

    // 9) Pflichtfeld fehlt => Ablehnung mit Liste, keine Datei
    let fehler = null, erg = null;
    try { erg = await RechZugferd.erzeuge(layout, 'modern', { inv: sto, settings: Object.assign({}, firma, { adresse: '' }), kunde }, libs); }
    catch (e) { fehler = e; }
    ok('Pflichtfeld fehlt = keine Datei', erg === null && fehler !== null);
    ok('Ablehnung nennt die fehlenden Angaben als Liste', Array.isArray(fehler.fehlend) && fehler.fehlend.includes('Ausstelleradresse'));
    fehler = null;
    try { await RechZugferd.erzeuge(layout, 'modern', { inv: sto, settings: firma, kunde: null }, libs); } catch (e) { fehler = e; }
    ok('ohne Kunde abgelehnt', fehler && fehler.fehlend.some(x => /Empfänger/.test(x)));

    // 10) Import robust: letztes Datenbyte 0x0A ohne EOL davor, Zip-Bombe begrenzt
    const pdfMit = stroeme => Buffer.concat([Buffer.from('%PDF-1.7\n', 'latin1')].concat(stroeme.map((d, i) =>
        Buffer.concat([Buffer.from((i + 1) + ' 0 obj\n<< /Length ' + d.length + ' /Filter /FlateDecode >>\nstream\n', 'latin1'), d,
            Buffer.from('endstream\nendobj\n', 'latin1')]))));
    const alsAB = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.length); // Buffer-Pool nicht mitgeben
    const ciiMit = k => '<?xml version="1.0"?><rsm:CrossIndustryInvoice xmlns:rsm="x"><k>' + k + '</k></rsm:CrossIndustryInvoice>';
    let k = 0, lf;
    while (true) { lf = zlib.deflateSync(Buffer.from(ciiMit(k))); if (lf[lf.length - 1] === 0x0A) break; k++; }
    ok('Stream, dessen letztes Byte 0x0A ist (ohne EOL vor endstream), wird gelesen',
        await ictx.ERechnungImport._extractFromPdf(alsAB(pdfMit([lf]))) === ciiMit(k));
    let cr; k = 0;
    while (true) { cr = zlib.deflateSync(Buffer.from(ciiMit(k))); if (cr[cr.length - 1] === 0x0D) break; k++; }
    ok('... ebenso mit letztem Byte 0x0D', await ictx.ERechnungImport._extractFromPdf(alsAB(pdfMit([cr]))) === ciiMit(k));
    const bombe = zlib.deflateSync(Buffer.concat([Buffer.alloc(11 * 1024 * 1024, 0x20), Buffer.from(ciiMit('bombe'))]));
    const klein = zlib.deflateSync(Buffer.from(ciiMit('klein')));
    ok('Zip-Bombe (> 10 MB entpackt) wird ignoriert, naechster Stream gelesen',
        await ictx.ERechnungImport._extractFromPdf(alsAB(pdfMit([bombe, klein]))) === ciiMit('klein'));
    ok('nur Zip-Bombe -> keine XML', await ictx.ERechnungImport._extractFromPdf(alsAB(pdfMit([bombe]))) === null);

    // 11) Transparenz-Sicherungen: pdf-lib-Interna fehlen bzw. Transparenz im fertigen Dokument
    let wurf = null;
    try { ctx.RechPdf._alphaAufWeiss({ embedder: {} }); } catch (e) { wurf = e; }
    ok('alphaAufWeiss wirft, wenn pdf-libs PNG-Interna fehlen', wurf && wurf.pdfa === true);
    ctx.RechPdf._alphaAufWeiss({ embedder: { image: { rgbChannel: new Uint8Array(3) } } });
    ok('alphaAufWeiss ohne Alpha: kein Wurf', true);
    const kaputtLib = Object.assign({}, ctx.PDFLib, { PDFDocument: { create: async o => {
        const d = await ctx.PDFLib.PDFDocument.create(o), orig = d.embedPng.bind(d);
        d.embedPng = async b => { const bild = await orig(b); bild.embedder = {}; return bild; };
        return d;
    } } });
    wurf = null;
    try { await RechZugferd.erzeuge(layout, 'modern', { inv: sto, settings: firma, kunde }, Object.assign({}, libs, { PDFLib: kaputtLib })); } catch (e) { wurf = e; }
    ok('ZUGFeRD mit Alpha-Logo und unbekannten Interna: keine Datei', wurf && /PDF\/A/.test(wurf.message));
    const origDok = ctx.RechPdf.dokument;
    ctx.RechPdf.dokument = async function () {
        const d = await origDok.apply(this, arguments);
        d.getPage(0).drawRectangle({ x: 0, y: 0, width: 10, height: 10, opacity: 0.5 });
        return d;
    };
    wurf = null;
    try { await RechZugferd.erzeuge(layout, 'modern', { inv: sto, settings: firma, kunde }, libs); } catch (e) { wurf = e; }
    ctx.RechPdf.dokument = origDok;
    ok('Transparenz im fertigen Dokument: keine Datei', wurf && /Transparenz/.test(wurf.message));

    // 12) Autor: Rueckfall auf den Inhabernamen, kein leerer Eintrag
    const ohneFirma = Object.assign({}, firma, { firmenname: '' });
    const bA = await RechZugferd.erzeuge(RechLayout.bauen(inv, ohneFirma, kunde, {}), 'schlicht', { inv, settings: ohneFirma, kunde }, libs);
    const dA = await PDFDocument.load(bA, { updateMetadata: false });
    const xmpA = Buffer.from(dA.catalog.lookup(PDFName.of('Metadata')).contents).toString('utf8');
    ok('Author faellt auf Inhabername zurueck (Info und dc:creator)', dA.getAuthor() === 'Max Müller' && xmpA.includes('<dc:creator><rdf:Seq><rdf:li>Max Müller</rdf:li></rdf:Seq></dc:creator>'));
    ok('kein leerer dc:creator', !/<rdf:li><\/rdf:li>/.test(xmpA));

    console.log('\n' + n + ' Pruefungen bestanden');
})().catch(e => { console.error('FEHLER', e); process.exit(1); });
