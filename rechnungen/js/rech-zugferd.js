// ============================================
// RechZugferd — ZUGFeRD / Factur-X, Profil EN 16931: PDF/A-3b mit eingebetteter CII-XML
//
// erzeuge(layout, vorlage, daten, libs) -> Promise<Uint8Array>
//     layout/vorlage wie RechPdf.erzeuge; daten = { inv, settings, kunde } (das, was
//     XRechnung.generate braucht); libs = { PDFLib, fontkit, fonts, icc } oder leer (Browser:
//     RechPdfLader.laden() + RechPdfLader.farbprofil()).
//     Fehlen Pflichtangaben (XRechnung.validatePflichtfelder) oder verletzt die XML eine der
//     geprueften Regeln (XRechnung.pruefeRegeln), wird mit Error.fehlend = [..] abgelehnt, ohne Datei.
//
// PDF/A-3b wird von Hand auf pdf-libs Objektgraph gesetzt: OutputIntent (sRGB), XMP mit pdfaid und
// Factur-X-Erweiterungsschema, Anhang factur-x.xml (/AFRelationship /Alternative, /AF im Katalog),
// Trailer-/ID, Info-Dictionary deckungsgleich mit XMP. Transparenz vermeidet RechPdf.dokument({pdfa}).
// Gespeichert ohne Objektstreams, mit klassischer Xref-Tabelle. PDF/A-3 erlaubt zwar auch Objekt- und
// Xref-Streams (verboten sind sie nur in PDF/A-1), ohne sie ist die Datei aber fuer einfache Leser
// und den eigenen Import (erechnung-import.js) am robustesten, und alle Dictionaries bleiben im
// Klartext pruefbar (Transparenz-Scan unten, Tests).
// Nicht ohne Validator pruefbar: veraPDF (PDF/A-3b) und Factur-X-Schematron -> spaeterer Task.
// ============================================
var RechZugferd = (function () {
    var DATEINAME = 'factur-x.xml';
    var PRODUCER = 'Stackr (pdf-lib 1.17.1)';
    var CREATOR = 'Stackr';
    var FX_NS = 'urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#';

    function x(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // Datum auf volle Sekunden, damit Info (D:..Z) und XMP (ISO) exakt gleich sind
    function isoSekunde(d) { return d.toISOString().replace(/\.\d{3}Z$/, 'Z'); }

    function fxEigenschaft(name, beschreibung) {
        return '<rdf:li rdf:parseType="Resource">'
            + '<pdfaProperty:name>' + name + '</pdfaProperty:name>'
            + '<pdfaProperty:valueType>Text</pdfaProperty:valueType>'
            + '<pdfaProperty:category>external</pdfaProperty:category>'
            + '<pdfaProperty:description>' + beschreibung + '</pdfaProperty:description>'
            + '</rdf:li>';
    }

    function xmp(m) {
        return '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
            + '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
            + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
            + '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">'
            + '<pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>\n'
            + '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">'
            + '<dc:format>application/pdf</dc:format>'
            + '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">' + x(m.titel) + '</rdf:li></rdf:Alt></dc:title>'
            + (m.autor ? '<dc:creator><rdf:Seq><rdf:li>' + x(m.autor) + '</rdf:li></rdf:Seq></dc:creator>' : '')
            + '</rdf:Description>\n'
            + '<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">'
            + '<pdf:Producer>' + x(PRODUCER) + '</pdf:Producer></rdf:Description>\n'
            + '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">'
            + '<xmp:CreatorTool>' + x(CREATOR) + '</xmp:CreatorTool>'
            + '<xmp:CreateDate>' + m.datum + '</xmp:CreateDate>'
            + '<xmp:ModifyDate>' + m.datum + '</xmp:ModifyDate>'
            + '<xmp:MetadataDate>' + m.datum + '</xmp:MetadataDate></rdf:Description>\n'
            + '<rdf:Description rdf:about="" xmlns:fx="' + FX_NS + '">'
            + '<fx:DocumentType>INVOICE</fx:DocumentType>'
            + '<fx:DocumentFileName>' + DATEINAME + '</fx:DocumentFileName>'
            + '<fx:Version>1.0</fx:Version>'
            + '<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel></rdf:Description>\n'
            // PDF/A verlangt fuer jedes nicht vordefinierte Schema (hier fx) eine Beschreibung
            + '<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/"'
            + ' xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">'
            + '<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource">'
            + '<pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>'
            + '<pdfaSchema:namespaceURI>' + FX_NS + '</pdfaSchema:namespaceURI>'
            + '<pdfaSchema:prefix>fx</pdfaSchema:prefix>'
            + '<pdfaSchema:property><rdf:Seq>'
            + fxEigenschaft('DocumentFileName', 'The name of the embedded XML document')
            + fxEigenschaft('DocumentType', 'The type of the hybrid document in capital letters, e.g. INVOICE or ORDER')
            + fxEigenschaft('Version', 'The actual version of the standard applying to the embedded XML document')
            + fxEigenschaft('ConformanceLevel', 'The conformance level of the embedded XML document')
            + '</rdf:Seq></pdfaSchema:property>'
            + '</rdf:li></rdf:Bag></pdfaExtension:schemas></rdf:Description>\n'
            + '</rdf:RDF>\n'
            + '</x:xmpmeta>\n'
            + '<?xpacket end="w"?>';
    }

    function ablehnen(liste) {
        var e = new Error('ZUGFeRD nicht erzeugt, es fehlt bzw. verletzt: ' + liste.join(', '));
        e.fehlend = liste;
        return e;
    }

    async function dokumentId(text) {
        var h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
        return Array.from(h.slice(0, 16)).map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('').toUpperCase();
    }

    async function erzeuge(layout, vorlage, daten, libs) {
        daten = daten || {};
        var inv = daten.inv || {}, settings = daten.settings || {}, kunde = daten.kunde || null;
        var opt = { profil: 'en16931' };

        // Erst pruefen, dann bauen: bei Fehlern entsteht keine Datei
        var fehlend = XRechnung.validatePflichtfelder(inv, settings, kunde, opt);
        if (fehlend.length) throw ablehnen(fehlend);
        var xml = XRechnung.generate(inv, settings, kunde, opt);
        var regeln = XRechnung.pruefeRegeln(xml);
        if (regeln.length) throw ablehnen(regeln);

        if (!libs) {
            libs = Object.assign({}, await RechPdfLader.laden());
            libs.icc = await RechPdfLader.farbprofil();
        }
        var L = libs.PDFLib;
        var doc = await RechPdf.dokument(layout, vorlage, libs, { pdfa: true });
        var c = doc.context, kat = doc.catalog;

        var jetzt = new Date(Math.floor(Date.now() / 1000) * 1000);
        var titel = ((layout && layout.kopf && layout.kopf.typLabel) || 'Rechnung') + ' ' + (inv.nummer || '');
        // Autor = Aussteller; leer bleibt er weg (kein leerer Eintrag in Info und XMP)
        var autor = String(settings.firmenname || settings.name || (layout && layout.kopf && layout.kopf.firmenname) || '').trim();

        // Info-Dictionary (Werte identisch im XMP)
        doc.setTitle(titel);
        if (autor) doc.setAuthor(autor);
        doc.setCreator(CREATOR);
        doc.setProducer(PRODUCER);
        doc.setCreationDate(jetzt);
        doc.setModificationDate(jetzt);

        // (1) OutputIntent mit sRGB-Profil
        var icc = c.register(c.flateStream(new Uint8Array(libs.icc), { N: 3 }));
        var oi = c.obj({
            Type: 'OutputIntent', S: 'GTS_PDFA1',
            OutputConditionIdentifier: L.PDFString.of('sRGB IEC61966-2.1'),
            Info: L.PDFString.of('sRGB IEC61966-2.1'),
            RegistryName: L.PDFString.of('http://www.color.org'),
            DestOutputProfile: icc
        });
        kat.set(L.PDFName.of('OutputIntents'), c.obj([c.register(oi)]));

        // (2) XMP, ungefiltert
        var meta = c.stream(new TextEncoder().encode(xmp({ titel: titel, autor: autor, datum: isoSekunde(jetzt) })), { Type: 'Metadata', Subtype: 'XML' });
        kat.set(L.PDFName.of('Metadata'), c.register(meta));

        // (3) Anhang: pdf-lib traegt ihn beim Speichern in Names/EmbeddedFiles und Katalog-/AF ein
        await doc.attach(new TextEncoder().encode(xml), DATEINAME, {
            mimeType: 'text/xml',
            description: 'Rechnungsdaten (Factur-X/ZUGFeRD, EN 16931)',
            creationDate: jetzt,
            modificationDate: jetzt,
            afRelationship: L.AFRelationship.Alternative
        });

        // (4) Trailer-/ID (beide Teile gleich: Erstfassung)
        var id = await dokumentId(xml + '|' + isoSekunde(jetzt) + '|' + titel);
        c.trailerInfo.ID = c.obj([L.PDFHexString.of(id), L.PDFHexString.of(id)]);

        var bytes = await doc.save({ useObjectStreams: false });
        // Letzte Sicherung: ohne Objektstreams stehen alle Dictionaries im Klartext. Findet sich dort
        // Transparenz (etwa nach einem pdf-lib-Update), lieber keine Datei als eine falsche PDF/A.
        var roh = '';
        for (var i = 0; i < bytes.length; i += 0x8000) roh += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        // Stream-Inhalte (binaer, komprimiert) ausblenden, sonst Fehlalarm durch Zufallsbytes
        roh = roh.replace(/stream\r?\n[\s\S]*?endstream/g, '');
        if (/\/(SMask|CA|ca)[\s\/\[(<0-9.]/.test(roh)) throw new Error('PDF/A: Transparenz im Dokument gefunden, ZUGFeRD nicht erzeugt');
        return bytes;
    }

    return { erzeuge: erzeuge, DATEINAME: DATEINAME };
})();

if (typeof window !== 'undefined') window.RechZugferd = RechZugferd;
if (typeof module !== 'undefined' && module.exports) module.exports = RechZugferd;
