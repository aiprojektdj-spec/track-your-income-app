// ============================================================
// XRechnung-Generator (Standalone-XML)
// Standard: EN 16931 — UN/CEFACT CII D16B (XRechnung 3.0)
// B2B-Empfangspflicht seit 01.01.2025 (§14 UStG i.V.m. WCG)
//
// AUSDRUECKLICH KEIN ZUGFeRD: Der Kopf dieser Datei nannte bis 2026-08-12 auch
// ZUGFeRD, erzeugt wird aber eine reine XML-Datei. ZUGFeRD/Factur-X ist ein
// PDF/A-3-Dokument mit eingebetteter CII-XML — die XML-Syntax ist dieselbe, das
// Ausgabeformat nicht. Das PDF/A-3 schreibt seit 2026-12-15 rechnungen/js/rech-zugferd.js
// (pdf-lib) und bettet dafuer generate(.., {profil:'en16931'}) ein.
// Auf der EMPFANGSSEITE ist ZUGFeRD dagegen vollstaendig unterstuetzt, inklusive
// XML-Extraktion aus dem PDF (rechnungen/js/erechnung-import.js).
// Rahmen fuer eine moegliche Ausgabeseite: plan/erechnung-zugferd-2026-08-12.md
// ============================================================
var XRechnung = (function () {

    function esc(v) {
        if (v == null) return '';
        return String(v)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }

    // YYYY-MM-DD → YYYYMMDD
    function isoDate(d) { return d ? String(d).replace(/-/g, '') : ''; }

    // Numeric: always 2 decimal places
    // `|| 0` gehoert AUSSERHALB von parseFloat — sonst liefert ein nicht-numerischer Wert
    // die Zeichenkette "NaN" ins XML, und die Rechnung ist nach EN 16931 ungueltig.
    // amt() bekommt an Zeile 224 mit li.einzelpreis ein ROHES Feld, nicht nur gerechnete
    // Summen; der Fix an der Zeilensumme allein reichte deshalb nicht.
    function amt(n) { return (parseFloat(n) || 0).toFixed(2); }
    // BT-146 (Nettopreis) darf mehr als zwei Nachkommastellen haben — gerundet auf 2 Stellen war
    // 3 × 0,34 € ≠ 1,01 € nicht nachvollziehbar (Steuer-Audit 2026-10-18, B9). Bis 4 Stellen.
    function preis(n) { var v = (parseFloat(n) || 0).toFixed(4).replace(/0{1,2}$/, ''); return v; }

    // UN/ECE unit code mapping
    function unitCode(einheit) {
        var map = { 'Std.': 'HUR', 'pauschal': 'LS', 'Stück': 'C62', 'Stk': 'C62', 'kg': 'KGM', 'm': 'MTR' };
        return map[einheit] || 'C62';
    }

    // Betragssymmetrisch wie js/rechnung-summen.js — eine Stornorechnung ergibt so das Spiegelbild (L5)
    function round2(n) { return (typeof RechnungSummen !== 'undefined') ? RechnungSummen.r2(n) : Math.round((n + Number.EPSILON) * 100) / 100; }

    // EU-Mitgliedstaaten (ohne DE) — für ig. Lieferung/Leistung vs. Ausfuhr (Drittland) nötig.
    var EU_LAENDER = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'GR', 'HU', 'IE', 'IT',
        'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'ES'];

    // §25a UStG Differenzbesteuerung — Pflichtangabe nach §14a Abs. 6 UStG, je Warenart der
    // gesetzlich vorgeschriebene Wortlaut. Gleiche Texte wie im PDF-Ausdruck
    // (rechnungen/js/rechnung.js); sie sind der ExemptionReason der XML-Zeile, denn BT-120 ist
    // in EN 16931 der einzige Ort, an dem dieser Pflichttext transportiert werden kann.
    var DIFF25A_REASON = {
        gebraucht:     'Gebrauchtgegenstände/Sonderregelung',
        kunst:         'Kunstgegenstände/Sonderregelung',
        sammlerstueck: 'Sammlungsstücke und Antiquitäten/Sonderregelung'
    };
    function diff25aReason(pos) {
        return DIFF25A_REASON[pos && pos.warenart] || DIFF25A_REASON.gebraucht;
    }

    // EN 16931 Steuerkategorie + Befreiungsgrund je Position ermitteln. Unterscheidet Ware
    // (§6a UStG ig. Lieferung, steuerfrei) von Leistung (§13b UStG Reverse Charge) statt beide
    // pauschal auf einen Wert zu kollabieren — die Rechtsfolgen unterscheiden sich (Steuerschuldner!).
    function taxCategoryFor(rate, isKlein, pos, inv, kunde) {
        // VATEX-EU-O ist laut EU-Codeliste VATEX (v9) nur mit Kategorie O zulaessig; fuer § 19 UStG gibt es
        // keinen VATEX-Code. Kategorie E traegt den Befreiungsgrund daher allein als Text (BT-120).
        if (isKlein) return { code: 'E', reasonCode: null, reason: 'Kein Ausweis von Umsatzsteuer aufgrund Kleinunternehmerregelung nach §19 UStG' };
        if (rate > 0) return { code: 'S', reasonCode: null, reason: null };
        var istDiff25a = !!(pos && pos.differenzbesteuert);
        var kundeLand = kunde && kunde.land;
        var istEU = !!(kundeLand && kundeLand !== 'DE' && EU_LAENDER.indexOf(kundeLand) !== -1);
        var hatUstId = !!(kunde && kunde.ustIdNr);
        if (istEU && hatUstId) {
            var art = pos.igArt || inv.igArt || 'ware';
            if (art === 'leistung') {
                return { code: 'AE', reasonCode: 'VATEX-EU-AE', reason: 'Steuerschuldnerschaft des Leistungsempfängers gemäß §13b UStG' };
            }
            // §25a Abs. 5 Satz 2 UStG nimmt die ig. Lieferung von den fortgeltenden Befreiungen
            // AUSDRUECKLICH aus: „Die Steuerbefreiungen, ausgenommen die Steuerbefreiung für
            // innergemeinschaftliche Lieferungen (§ 4 Nr. 1 Buchstabe b, § 6a), bleiben unberührt."
            // Ein differenzbesteuerter Gegenstand an einen EU-Unternehmer ist also NICHT steuerfrei —
            // Kategorie K waere hier eine Unterzahlung. Faellt bewusst auf §25a durch.
            if (!istDiff25a) {
                return { code: 'K', reasonCode: 'VATEX-EU-IC', reason: 'Steuerfreie innergemeinschaftliche Lieferung gemäß §4 Nr. 1b i.V.m. §6a UStG' };
            }
        }
        var istDrittland = !!(kundeLand && kundeLand !== 'DE' && !istEU);
        // Die Ausfuhrbefreiung bleibt nach §25a Abs. 5 Satz 2 UStG unberührt — anders als die
        // ig. Lieferung oben. Ausfuhr geht deshalb auch bei Differenzbesteuerung vor.
        // Dienstleistung an einen Drittlandsunternehmer ist keine Ausfuhr, sondern nicht im Inland
        // steuerbar (§3a Abs. 2 UStG) — Steuer-Audit 2026-10-18, B3b. Kategorie E statt O, weil
        // EN 16931 BR-O-2 bei O jede USt-IdNr. auf der Rechnung verbietet; der Text nennt den Grund.
        if (istDrittland && (pos.igArt || inv.igArt) === 'leistung') return { code: 'E', reasonCode: null, reason: 'Nicht im Inland steuerbare Leistung (Leistungsort im Drittland, §3a Abs. 2 UStG)' };
        if (istDrittland) return { code: 'G', reasonCode: 'VATEX-EU-G', reason: 'Steuerfreie Ausfuhrlieferung gemäß §4 Nr. 1a i.V.m. §6 UStG' };
        // §25a: kein offener USt-Ausweis, aber der Umsatz ist NICHT steuerfrei — er ist auf die
        // Marge besteuert. Kategorie E ist dafuer die uebliche EN-16931-Zuordnung (BR-E-1..10);
        // als Begruendung darf hier aber nicht „Steuerfreier Umsatz" stehen, sondern der
        // §14a-Abs.-6-Pflichttext, der sonst nur im PDF steht und der XML ganz fehlte.
        if (istDiff25a) return { code: 'E', reasonCode: null, reason: diff25aReason(pos) };
        return { code: 'E', reasonCode: null, reason: (inv && inv.steuerbefreiung) || 'Steuerfreier Umsatz' };
    }

    /**
     * Build line-item & tax totals from invoice positionen.
     * Returns { lineItems, nettoGesamt, mwstMap, totalMwst, bruttoGesamt, catMap }
     */
    function calcTotals(positionen, isKlein, inv, kunde) {
        var lineItems = [];
        var nettoGesamt = 0;
        var mwstMap = {};   // rate -> gerundete USt-Summe (nur rate>0)
        var catMap  = {};   // Kategorie-Code (K/AE/G/E) -> { basis, reasonCode, reason } (nur rate===0)
        var basisMap = {};  // rate -> Bemessungsgrundlage (nur rate>0)

        (positionen || []).forEach(function (pos, idx) {
            // Menge explizit auf undefined/null/'' prüfen statt `|| 1` — eine bewusste Menge 0
            // (z.B. Korrekturzeile) darf nicht stillschweigend zu 1 werden (EN 16931 BR-Konsistenz).
            var mengeRaw = (pos.menge !== undefined && pos.menge !== null && pos.menge !== '') ? parseFloat(pos.menge) : 1;
            var menge   = isNaN(mengeRaw) ? 1 : mengeRaw;
            // `|| 0` gehoert AUSSERHALB von parseFloat: die Fassung
            // `parseFloat(pos.einzelpreis || 0)` faengt nur leer/null/undefined ab, ein
            // nicht-numerischer Wert wird NaN — und ein NaN-Zeilenbetrag macht das erzeugte
            // XML nach EN 16931 ungueltig, die Rechnung wird beim Empfaenger abgelehnt.
            // Die Menge darueber ist gegen genau das schon abgesichert, der Preis war es nicht.
            // Vierter Fund desselben Musters am 2026-09-15, s. test/test-parsefloat-klammer.js.
            var preis   = parseFloat(pos.einzelpreis) || 0;
            // BR-CO-10: Zeilenbeträge werden EINZELN gerundet, dann summiert — nicht die
            // ungerundete Summe separat runden (sonst Differenz zwischen Kopf- und Zeilensumme).
            var line    = round2(menge * preis);
            var rate    = isKlein ? 0 : (parseInt(pos.mwstSatz) || 0);
            nettoGesamt += line;
            var cat = taxCategoryFor(rate, isKlein, pos, inv || {}, kunde);
            if (rate > 0) {
                // Erst die Bemessungsgrundlage je Satz sammeln, die Steuer unten EINMAL runden
                // (BR-CO-17). Vorher wurde je Zeile gerundet und summiert: 10 × 0,03 € zu 19 %
                // ergab 0,10 € Steuer statt 0,06 € — XML 0,40 € gegen PDF/Buchung 0,36 € (L5).
                basisMap[rate] = round2((basisMap[rate] || 0) + line);
            } else {
                // Mehrere Gruende koennen auf DIESELBE Kategorie fallen — seit §25a real: zwei
                // Warenarten auf einer Rechnung ergeben beide Kategorie E mit verschiedenem
                // Pflichttext, ebenso §25a neben einem sonstigen steuerfreien Umsatz. Vorher
                // gewann still der erste und der Rest verschwand; bei der §14a-Abs.-6-Angabe waere
                // das der Verlust einer Pflichtangabe. EN 16931 laesst je Kategorie nur EINEN
                // BT-120 zu, deshalb werden die Texte gesammelt und zusammengefasst — die
                // Zeilenebene (BT-128) traegt den positionsgenauen Text ohnehin.
                var cm = catMap[cat.code] || { basis: 0, reasonCode: cat.reasonCode, reasons: [] };
                cm.basis = round2(cm.basis + line);
                if (cat.reason && cm.reasons.indexOf(cat.reason) === -1) cm.reasons.push(cat.reason);
                if (!cm.reasonCode && cat.reasonCode) cm.reasonCode = cat.reasonCode;
                cm.reason = cm.reasons.join('; ');
                catMap[cat.code] = cm;
            }
            lineItems.push({
                pos:         idx + 1,
                beschreibung: pos.beschreibung || '',
                menge:       menge,
                einheit:     pos.einheit || 'Stück',
                einzelpreis: preis,
                lineNetto:   line,
                mwstRate:    rate,
                catCode:     cat.code,
                exemptionReason: cat.reason,
                exemptionReasonCode: cat.reasonCode
            });
        });

        Object.keys(basisMap).forEach(function (k) { mwstMap[k] = round2(basisMap[k] * parseFloat(k) / 100); });
        var totalMwst = round2(Object.keys(mwstMap).reduce(function (s, k) { return s + mwstMap[k]; }, 0));
        nettoGesamt = round2(nettoGesamt);
        return {
            lineItems:    lineItems,
            nettoGesamt:  nettoGesamt,
            mwstMap:      mwstMap,
            catMap:       catMap,
            totalMwst:    totalMwst,
            bruttoGesamt: round2(nettoGesamt + totalMwst)
        };
    }

    /**
     * Generate XRechnung 3.0 XML string.
     * @param {Object} inv      – Invoice object from Store
     * @param {Object} settings – Merged company settings
     * @param {Object} kunde    – Customer object (may be null)
     * @param {Object} [opt]    – { profil: 'en16931' } = reine EN-16931-Kennung fuer ZUGFeRD/Factur-X
     *                            (rechnungen/js/rech-zugferd.js); ohne Option XRechnung 3.0 wie bisher
     * @returns {string} UTF-8 XML
     */
    function generate(inv, settings, kunde, opt) {
        var nurEn = !!(opt && opt.profil === 'en16931');
        // EN 16931/Factur-X kennt auf Positionsebene nur TypeCode, CategoryCode, RateApplicablePercent
        // (BT-151/152): ExemptionReason(Code) dort meldet der Factur-X-Schematron als FX-SCH-R-001750.
        // Der Befreiungsgrund steht im Kopf (BG-23, BT-120/121). XRechnung bleibt unveraendert.
        var posGrund = !nurEn;
        var kennung = nurEn ? 'urn:cen.eu:en16931:2017'
            : 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0';
        var isKlein = inv.isKlein !== undefined ? inv.isKlein : (settings.ustMode === 'klein');
        var t = calcTotals(inv.positionen, isKlein, inv, kunde);

        var xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
        xml += '<rsm:CrossIndustryInvoice\n'
             + '  xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"\n'
             + '  xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100"\n'
             + '  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"\n'
             + '  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"\n'
             + '  xmlns:xs="http://www.w3.org/2001/XMLSchema">\n';

        // ── ExchangedDocumentContext ──────────────────────────────────────
        xml += '  <rsm:ExchangedDocumentContext>\n'
             + '    <ram:BusinessProcessSpecifiedDocumentContextParameter>\n'
             + '      <ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID>\n'
             + '    </ram:BusinessProcessSpecifiedDocumentContextParameter>\n'
             + '    <ram:GuidelineSpecifiedDocumentContextParameter>\n'
             + '      <ram:ID>' + kennung + '</ram:ID>\n'
             + '    </ram:GuidelineSpecifiedDocumentContextParameter>\n'
             + '  </rsm:ExchangedDocumentContext>\n';

        // ── ExchangedDocument ────────────────────────────────────────────
        var typeCode = inv.typ === 'gutschrift' ? '381' : '380'; // 380 = Invoice, 381 = Credit note
        xml += '  <rsm:ExchangedDocument>\n'
             + '    <ram:ID>' + esc(inv.nummer) + '</ram:ID>\n'
             + '    <ram:TypeCode>' + typeCode + '</ram:TypeCode>\n'
             + '    <ram:IssueDateTime>\n'
             + '      <udt:DateTimeString format="102">' + isoDate(inv.datum) + '</udt:DateTimeString>\n'
             + '    </ram:IssueDateTime>\n';
        if (inv.notizen) {
            xml += '    <ram:IncludedNote>\n'
                 + '      <ram:Content>' + esc(inv.notizen) + '</ram:Content>\n'
                 + '    </ram:IncludedNote>\n';
        }
        xml += '  </rsm:ExchangedDocument>\n';

        // ── SupplyChainTradeTransaction ───────────────────────────────────
        xml += '  <rsm:SupplyChainTradeTransaction>\n';

        // ── Line items ────────────────────────────────────────────────────
        t.lineItems.forEach(function (li) {
            xml += '    <ram:IncludedSupplyChainTradeLineItem>\n'
                 + '      <ram:AssociatedDocumentLineDocument>\n'
                 + '        <ram:LineID>' + li.pos + '</ram:LineID>\n'
                 + '      </ram:AssociatedDocumentLineDocument>\n'
                 + '      <ram:SpecifiedTradeProduct>\n'
                 + '        <ram:Name>' + esc(li.beschreibung) + '</ram:Name>\n'
                 + '      </ram:SpecifiedTradeProduct>\n'
                 + '      <ram:SpecifiedLineTradeAgreement>\n'
                 + '        <ram:NetPriceProductTradePrice>\n'
                 + '          <ram:ChargeAmount>' + preis(li.einzelpreis) + '</ram:ChargeAmount>\n'
                 + '        </ram:NetPriceProductTradePrice>\n'
                 + '      </ram:SpecifiedLineTradeAgreement>\n'
                 + '      <ram:SpecifiedLineTradeDelivery>\n'
                 + '        <ram:BilledQuantity unitCode="' + unitCode(li.einheit) + '">' + li.menge.toFixed(4) + '</ram:BilledQuantity>\n'
                 + '      </ram:SpecifiedLineTradeDelivery>\n'
                 + '      <ram:SpecifiedLineTradeSettlement>\n'
                 + '        <ram:ApplicableTradeTax>\n'
                 + '          <ram:TypeCode>VAT</ram:TypeCode>\n';
            if (posGrund && li.exemptionReason) {
                xml += '          <ram:ExemptionReason>' + esc(li.exemptionReason) + '</ram:ExemptionReason>\n';
            }
            // Schema-Reihenfolge: ExemptionReason … CategoryCode, ExemptionReasonCode, RateApplicablePercent (B5)
            xml += '          <ram:CategoryCode>' + li.catCode + '</ram:CategoryCode>\n'
                 + (posGrund && li.exemptionReason && li.exemptionReasonCode ? '          <ram:ExemptionReasonCode>' + li.exemptionReasonCode + '</ram:ExemptionReasonCode>\n' : '')
                 + '          <ram:RateApplicablePercent>' + li.mwstRate.toFixed(2) + '</ram:RateApplicablePercent>\n'
                 + '        </ram:ApplicableTradeTax>\n'
                 + '        <ram:SpecifiedTradeSettlementLineMonetarySummation>\n'
                 + '          <ram:LineTotalAmount>' + amt(li.lineNetto) + '</ram:LineTotalAmount>\n'
                 + '        </ram:SpecifiedTradeSettlementLineMonetarySummation>\n'
                 + '      </ram:SpecifiedLineTradeSettlement>\n'
                 + '    </ram:IncludedSupplyChainTradeLineItem>\n';
        });

        // ── ApplicableHeaderTradeAgreement ────────────────────────────────
        xml += '    <ram:ApplicableHeaderTradeAgreement>\n';
        // BuyerReference steht im CII-Schema als ERSTES Kind von HeaderTradeAgreement, vor
        // SellerTradeParty — nach BuyerTradeParty war die Datei schemaungültig (Steuer-Audit
        // 2026-10-18, B5).
        if (inv.leitwegId) {
            xml += '      <ram:BuyerReference>' + esc(inv.leitwegId) + '</ram:BuyerReference>\n';
        }

        // Seller
        xml += '      <ram:SellerTradeParty>\n'
             + '        <ram:Name>' + esc(settings.firmenname || settings.name || '') + '</ram:Name>\n';
        // BG-6 SELLER CONTACT ist in der XRechnung Pflicht, mit Name, Telefon und E-Mail
        // (BR-DE-2, -5, -6, -7) — bis zum Steuer-Audit 2026-10-18 (B6) fehlte er, wenn Inhaber-
        // und Firmenname gleich waren, und trug nie Telefon oder E-Mail.
        xml += '        <ram:DefinedTradeContact>\n'
             + '          <ram:PersonName>' + esc(settings.name || settings.firmenname || '') + '</ram:PersonName>\n'
             + (settings.telefon ? '          <ram:TelephoneUniversalCommunication>\n'
                + '            <ram:CompleteNumber>' + esc(settings.telefon) + '</ram:CompleteNumber>\n'
                + '          </ram:TelephoneUniversalCommunication>\n' : '')
             + (settings.email ? '          <ram:EmailURIUniversalCommunication>\n'
                + '            <ram:URIID>' + esc(settings.email) + '</ram:URIID>\n'
                + '          </ram:EmailURIUniversalCommunication>\n' : '')
             + '        </ram:DefinedTradeContact>\n';
        xml += '        <ram:PostalTradeAddress>\n'
             + '          <ram:PostcodeCode>' + esc(settings.plz || '') + '</ram:PostcodeCode>\n'
             + '          <ram:LineOne>' + esc(settings.adresse || '') + '</ram:LineOne>\n'
             + '          <ram:CityName>' + esc(settings.ort || '') + '</ram:CityName>\n'
             + '          <ram:CountryID>' + esc(settings.land || 'DE') + '</ram:CountryID>\n'
             + '        </ram:PostalTradeAddress>\n';
        if (settings.email) {
            xml += '        <ram:URIUniversalCommunication>\n'
                 + '          <ram:URIID schemeID="EM">' + esc(settings.email) + '</ram:URIID>\n'
                 + '        </ram:URIUniversalCommunication>\n';
        }
        if (settings.steuernummer) {
            xml += '        <ram:SpecifiedTaxRegistration>\n'
                 + '          <ram:ID schemeID="FC">' + esc(settings.steuernummer) + '</ram:ID>\n'
                 + '        </ram:SpecifiedTaxRegistration>\n';
        }
        if (settings.ustId) {
            xml += '        <ram:SpecifiedTaxRegistration>\n'
                 + '          <ram:ID schemeID="VA">' + esc(settings.ustId) + '</ram:ID>\n'
                 + '        </ram:SpecifiedTaxRegistration>\n';
        }
        xml += '      </ram:SellerTradeParty>\n';

        // Buyer
        if (kunde) {
            xml += '      <ram:BuyerTradeParty>\n'
                 + '        <ram:Name>' + esc(kunde.firma || kunde.ansprechpartner || '') + '</ram:Name>\n';
            if (kunde.ansprechpartner && kunde.firma) {
                xml += '        <ram:DefinedTradeContact>\n'
                     + '          <ram:PersonName>' + esc(kunde.ansprechpartner) + '</ram:PersonName>\n'
                     + '        </ram:DefinedTradeContact>\n';
            }
            xml += '        <ram:PostalTradeAddress>\n'
                 + '          <ram:PostcodeCode>' + esc(kunde.plz || '') + '</ram:PostcodeCode>\n'
                 + '          <ram:LineOne>' + esc(kunde.strasse || '') + '</ram:LineOne>\n'
                 + '          <ram:CityName>' + esc(kunde.ort || '') + '</ram:CityName>\n'
                 + '          <ram:CountryID>' + esc(kunde.land || 'DE') + '</ram:CountryID>\n'
                 + '        </ram:PostalTradeAddress>\n';
            if (kunde.email) {
                xml += '        <ram:URIUniversalCommunication>\n'
                     + '          <ram:URIID schemeID="EM">' + esc(kunde.email) + '</ram:URIID>\n'
                     + '        </ram:URIUniversalCommunication>\n';
            }
            if (kunde.ustIdNr) {
                xml += '        <ram:SpecifiedTaxRegistration>\n'
                     + '          <ram:ID schemeID="VA">' + esc(kunde.ustIdNr) + '</ram:ID>\n'
                     + '        </ram:SpecifiedTaxRegistration>\n';
            }
            xml += '      </ram:BuyerTradeParty>\n';
        }

        // BuyerReference (BT-10) — nach BR-DE-15 Kardinalität 1..1, also in JEDER XRechnung
        // Pflicht und nicht nur im B2G-Fall. Der Kommentar hier nannte sie bis 2026-09-05
        // „optional but recommended for B2G", was zu XML-Dateien führte, die das Empfangssystem
        // mit genau dieser Regelnummer zurückweist. validatePflichtfelder() blockiert den Export
        // jetzt, wenn sie fehlt; die Bedingung bleibt trotzdem stehen, weil der Generator auch
        // aus anderen Pfaden (Wiederkehrende) aufgerufen wird und dann kein leeres Tag schreiben soll.
        xml += '    </ram:ApplicableHeaderTradeAgreement>\n';

        // ── ApplicableHeaderTradeDelivery ────────────────────────────────
        xml += '    <ram:ApplicableHeaderTradeDelivery>\n';
        // BR-IC-12: bei steuerfreier ig. Lieferung (Kategorie K) ist das Lieferland Pflicht (B6)
        if (t.catMap && t.catMap.K && kunde && kunde.land) {
            xml += '      <ram:ShipToTradeParty>\n'
                 + '        <ram:PostalTradeAddress>\n'
                 + '          <ram:CountryID>' + esc(kunde.land) + '</ram:CountryID>\n'
                 + '        </ram:PostalTradeAddress>\n'
                 + '      </ram:ShipToTradeParty>\n';
        }
        // §14 Abs.4 Nr.6 UStG: ohne eigenes Lieferdatum gilt das Rechnungsdatum als Leistungsdatum —
        // das PDF druckt dann "Leistungsdatum entspricht Rechnungsdatum", die XML braucht denselben
        // Wert (Steuer-Audit 2026-10-18, B1; vorher fehlte BT-72 bei der Standard-Datumsoption).
        var delivDate = inv.lieferdatum || inv.lieferVon || (inv.typ !== 'angebot' ? inv.datum : '');
        if (delivDate) {
            xml += '      <ram:ActualDeliverySupplyChainEvent>\n'
                 + '        <ram:OccurrenceDateTime>\n'
                 + '          <udt:DateTimeString format="102">' + isoDate(delivDate) + '</udt:DateTimeString>\n'
                 + '        </ram:OccurrenceDateTime>\n'
                 + '      </ram:ActualDeliverySupplyChainEvent>\n';
        }
        xml += '    </ram:ApplicableHeaderTradeDelivery>\n';

        // ── ApplicableHeaderTradeSettlement ──────────────────────────────
        // Schemareihenfolge (CII D16B): PaymentReference VOR InvoiceCurrencyCode — umgekehrt ist
        // die Datei XSD-ungültig (KoSIT-Validator 2.4.0 über e-rechnung-validator.de, 2026-10-23)
        xml += '    <ram:ApplicableHeaderTradeSettlement>\n'
             + '      <ram:PaymentReference>' + esc(inv.nummer) + '</ram:PaymentReference>\n'
             + '      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>\n';

        // Payment means (SEPA credit transfer)
        if (settings.iban) {
            xml += '      <ram:SpecifiedTradeSettlementPaymentMeans>\n'
                 + '        <ram:TypeCode>58</ram:TypeCode>\n'
                 + '        <ram:PayeePartyCreditorFinancialAccount>\n'
                 + '          <ram:IBANID>' + esc(settings.iban.replace(/\s/g, '')) + '</ram:IBANID>\n'
                 + '        </ram:PayeePartyCreditorFinancialAccount>\n';
            if (settings.bic) {
                xml += '        <ram:PayeeSpecifiedCreditorFinancialInstitution>\n'
                     + '          <ram:BICID>' + esc(settings.bic.replace(/\s/g, '')) + '</ram:BICID>\n'
                     + '        </ram:PayeeSpecifiedCreditorFinancialInstitution>\n';
            }
            xml += '      </ram:SpecifiedTradeSettlementPaymentMeans>\n';
        }

        // Tax breakdown per rate (Regelsatz-Positionen, Kategorie S)
        Object.keys(t.mwstMap).sort(function (a, b) { return a - b; }).forEach(function (rate) {
            var mwstAmt = t.mwstMap[rate];
            var taxBase = t.lineItems
                .filter(function (li) { return li.mwstRate == rate; })
                .reduce(function (s, li) { return s + li.lineNetto; }, 0);
            xml += '      <ram:ApplicableTradeTax>\n'
                 + '        <ram:CalculatedAmount>' + amt(mwstAmt) + '</ram:CalculatedAmount>\n'
                 + '        <ram:TypeCode>VAT</ram:TypeCode>\n'
                 + '        <ram:BasisAmount>' + amt(taxBase) + '</ram:BasisAmount>\n'
                 + '        <ram:CategoryCode>S</ram:CategoryCode>\n'
                 + '        <ram:RateApplicablePercent>' + parseFloat(rate).toFixed(2) + '</ram:RateApplicablePercent>\n'
                 + '      </ram:ApplicableTradeTax>\n';
        });

        // 0%-Kategorien getrennt nach tatsächlichem Steuertatbestand (Kleinunternehmer E, ig.
        // Lieferung K, Reverse Charge AE, Ausfuhr G, sonstige Befreiung E) — NICHT mehr pauschal
        // eine einzige "E"-Zeile für alles, was 0% ist (BR-E-10/BR-AE-10/BR-K-10/BR-G-10 verlangen
        // je Kategorie einen eigenen ExemptionReason).
        Object.keys(t.catMap).sort().forEach(function (code) {
            var cm = t.catMap[code];
            xml += '      <ram:ApplicableTradeTax>\n'
                 + '        <ram:CalculatedAmount>0.00</ram:CalculatedAmount>\n'
                 + '        <ram:TypeCode>VAT</ram:TypeCode>\n';
            if (cm.reason) {
                xml += '        <ram:ExemptionReason>' + esc(cm.reason) + '</ram:ExemptionReason>\n';
            }
            xml += '        <ram:BasisAmount>' + amt(cm.basis) + '</ram:BasisAmount>\n'
                 + '        <ram:CategoryCode>' + code + '</ram:CategoryCode>\n'
                 + (cm.reason && cm.reasonCode ? '        <ram:ExemptionReasonCode>' + cm.reasonCode + '</ram:ExemptionReasonCode>\n' : '')
                 + '        <ram:RateApplicablePercent>0.00</ram:RateApplicablePercent>\n'
                 + '      </ram:ApplicableTradeTax>\n';
        });

        // Billing period
        if (inv.lieferVon && inv.lieferBis) {
            xml += '      <ram:BillingSpecifiedPeriod>\n'
                 + '        <ram:StartDateTime>\n'
                 + '          <udt:DateTimeString format="102">' + isoDate(inv.lieferVon) + '</udt:DateTimeString>\n'
                 + '        </ram:StartDateTime>\n'
                 + '        <ram:EndDateTime>\n'
                 + '          <udt:DateTimeString format="102">' + isoDate(inv.lieferBis) + '</udt:DateTimeString>\n'
                 + '        </ram:EndDateTime>\n'
                 + '      </ram:BillingSpecifiedPeriod>\n';
        }

        // Payment terms
        xml += '      <ram:SpecifiedTradePaymentTerms>\n'
             + '        <ram:Description>' + esc(inv.zahlungsbedingungen || 'Zahlbar innerhalb von 14 Tagen nach Rechnungserhalt.') + '</ram:Description>\n';
        if (inv.faelligkeit) {
            xml += '        <ram:DueDateDateTime>\n'
                 + '          <udt:DateTimeString format="102">' + isoDate(inv.faelligkeit) + '</udt:DateTimeString>\n'
                 + '        </ram:DueDateDateTime>\n';
        }
        xml += '      </ram:SpecifiedTradePaymentTerms>\n';

        // Monetary summation
        xml += '      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>\n'
             + '        <ram:LineTotalAmount>'       + amt(t.nettoGesamt)    + '</ram:LineTotalAmount>\n'
             + '        <ram:TaxBasisTotalAmount>'   + amt(t.nettoGesamt)    + '</ram:TaxBasisTotalAmount>\n'
             + '        <ram:TaxTotalAmount currencyID="EUR">' + amt(t.totalMwst) + '</ram:TaxTotalAmount>\n'
             + '        <ram:GrandTotalAmount>'      + amt(t.bruttoGesamt)   + '</ram:GrandTotalAmount>\n'
             + '        <ram:DuePayableAmount>'      + amt(t.bruttoGesamt)   + '</ram:DuePayableAmount>\n'
             + '      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>\n';

        xml += '    </ram:ApplicableHeaderTradeSettlement>\n';
        xml += '  </rsm:SupplyChainTradeTransaction>\n';
        xml += '</rsm:CrossIndustryInvoice>\n';

        return xml;
    }

    /** Resolve settings (rechnungen-tab overrides global) */
    function mergeSettings() {
        var base = Store.getSettings ? Store.getSettings() : {};
        var ud   = Store.getRechUnternehmen ? Store.getRechUnternehmen() : {};
        var merged = Object.assign({}, base);
        Object.keys(ud).forEach(function (k) {
            if (ud[k] !== '' && ud[k] !== null && ud[k] !== undefined) merged[k] = ud[k];
        });
        if (ud.inhaber) merged.name = ud.inhaber;
        merged.ustMode = base.ustMode;
        return merged;
    }

    // Pflichtfeld-Check vor dem Export (§14 Abs.4/§14a UStG) — der XML-Generator selbst würde
    // fehlende Felder klaglos als leere Tags ausgeben statt zu warnen. Prüft nur, was für die
    // Rechtsgültigkeit zwingend ist; ersetzt keine vollständige KoSIT-/Schematron-Validierung.
    function istEuB2B(inv, settings, kunde) {
        var eu = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];
        var klein = inv && inv.isKlein !== undefined ? inv.isKlein : (settings && settings.ustMode === 'klein');
        return !klein && !!(kunde && kunde.ustIdNr && kunde.land && kunde.land !== 'DE' && eu.indexOf(kunde.land) !== -1);
    }

    // opt.profil === 'en16931' (ZUGFeRD/Factur-X): ohne die BR-DE-Regeln, die nur die XRechnung-CIUS
    // verlangt (Telefon, E-Mail, IBAN, Kaeuferreferenz). Eine Rechnung mit Leitweg-ID wird ohnehin nie
    // ZUGFeRD (RechErechnung.formatFuer), BR-DE-15 wuerde dort jede Datei blockieren.
    function validatePflichtfelder(inv, settings, kunde, opt) {
        var nurEn = !!(opt && opt.profil === 'en16931');
        var missing = [];
        if (!inv.nummer) missing.push('Rechnungsnummer');
        if (!inv.datum) missing.push('Rechnungsdatum');
        if (!(settings.firmenname || settings.name)) missing.push('Ausstellername');
        if (!settings.adresse) missing.push('Ausstelleradresse');
        if (!settings.steuernummer && !settings.ustId) missing.push('Steuernummer oder USt-IdNr. des Ausstellers');
        // §14a Abs. 1 und 3 UStG: Reverse Charge / ig. Lieferung an EU-Unternehmer verlangen die
        // USt-IdNr. BEIDER Seiten, die Steuernummer genügt nicht (Steuer-Audit 2026-10-18, B2).
        if (istEuB2B(inv, settings, kunde) && !settings.ustId) missing.push('USt-IdNr. des Ausstellers (§14a UStG, EU-Unternehmenskunde)');
        if (!kunde) missing.push('Empfänger (Kunde)');
        else {
            if (!(kunde.firma || kunde.ansprechpartner)) missing.push('Empfängername');
            if (!kunde.strasse && !kunde.plz) missing.push('Empfängeradresse');
        }
        if (!(inv.positionen && inv.positionen.length)) missing.push('mindestens eine Rechnungsposition');
        // XRechnung-Pflichtangaben (Steuer-Audit 2026-10-18, B4/B6)
        if ((inv.positionen || []).some(function (p) { return !String(p.beschreibung || '').trim(); })) missing.push('Beschreibung jeder Position (BT-153)');
        if (nurEn) return missing;
        if (!settings.telefon) missing.push('Telefonnummer des Ausstellers (BR-DE-6)');
        if (!settings.email) missing.push('E-Mail-Adresse des Ausstellers (BR-DE-7)');
        if (!settings.iban) missing.push('IBAN für die Zahlungsanweisung (BR-DE-1)');
        // BR-DE-15: BT-10 (Käuferreferenz) hat in der XRechnung die Kardinalität 1..1 — sie ist in
        // JEDER XRechnung Pflicht, nicht nur bei Rechnungen an Behörden. Fehlt sie, weist das
        // Empfangssystem die Rechnung mit genau dieser Regelnummer zurück. Im B2G-Fall ist der
        // Inhalt die Leitweg-ID; im B2B-Fall darf der Rechnungssteller eine eigene Käuferreferenz
        // vergeben. Bis 2026-09-05 gab der Generator BuyerReference nur aus, WENN das Feld gefüllt
        // war, und der Kommentar dort nannte es „optional" — die erzeugte Datei war damit
        // regelmäßig eine, die der Empfänger ablehnt.
        if (!inv.leitwegId) missing.push('Käuferreferenz/Leitweg-ID (BT-10, Pflicht nach BR-DE-15)');
        return missing;
    }

    // Regelprüfungen auf dem ERZEUGTEN XML. Anders als validatePflichtfelder(), das die Eingaben
    // ansieht, rechnet das hier gegen das Ergebnis — Fehler, die erst beim Zusammenbauen entstehen,
    // fallen sonst niemandem auf.
    //
    // AUSDRÜCKLICH KEIN ERSATZ für den KoSIT-Validator: der ist eine Java-Anwendung mit dem
    // vollständigen Schematron-Regelsatz und käme als neue Abhängigkeit ins Repo, das heute genau
    // eine produktive hat. Geprüft wird hier eine Teilmenge, die ohne jede Abhängigkeit auskommt —
    // die arithmetischen Konsistenzregeln und die Befreiungsgründe je Kategorie.
    function pruefeRegeln(xml) {
        var funde = [];
        var num = function (tag, quelle) {
            var re = new RegExp('<ram:' + tag + '>([-0-9.]+)</ram:' + tag + '>', 'g');
            var out = [], m;
            while ((m = re.exec(quelle)) !== null) out.push(parseFloat(m[1]));
            return out;
        };
        var rund = function (n) { return Math.round((n + Number.EPSILON) * 100) / 100; };

        // BR-CO-10: Summe der Zeilenbeträge muss der Zeilensumme des Belegs entsprechen.
        var zeilen = num('LineTotalAmount', xml);
        var summeZeilen = zeilen.slice(0, -1).reduce(function (s, n) { return s + n; }, 0);
        var kopfZeilensumme = zeilen.length ? zeilen[zeilen.length - 1] : 0;
        if (zeilen.length > 1 && rund(summeZeilen) !== rund(kopfZeilensumme)) {
            funde.push('BR-CO-10: Summe der Zeilenbeträge (' + rund(summeZeilen) +
                       ') weicht von der Zeilensumme im Beleg (' + rund(kopfZeilensumme) + ') ab');
        }

        // BR-CO-15: Gesamtbetrag mit USt = Gesamtbetrag ohne USt + USt-Gesamtbetrag.
        var ohne  = num('TaxBasisTotalAmount', xml)[0];
        var mit   = num('GrandTotalAmount', xml)[0];
        var steuer = (xml.match(/<ram:TaxTotalAmount[^>]*>([-0-9.]+)</) || [])[1];
        if (ohne != null && mit != null && steuer != null &&
            rund(ohne + parseFloat(steuer)) !== rund(mit)) {
            funde.push('BR-CO-15: Gesamtbetrag mit USt (' + mit + ') entspricht nicht ' +
                       'Netto (' + ohne + ') + USt (' + steuer + ')');
        }

        // BR-E-10/BR-K-10/BR-AE-10/BR-G-10: jede Steueraufschlüsselung mit einer Kategorie ohne
        // USt braucht einen Befreiungsgrund. Ohne ihn ist die Rechnung formal unvollständig — und
        // bei §25a ginge genau die Pflichtangabe nach §14a Abs. 6 UStG verloren.
        // Die Regeln gelten der Steueraufschlüsselung im Kopf (BG-23). Positionen tragen im Profil
        // EN 16931 (ZUGFeRD) keinen Befreiungsgrund, deshalb nur ab ApplicableHeaderTradeSettlement
        // prüfen; ein Fragment ohne diesen Abschnitt wird ganz geprüft.
        var kopfAb = xml.indexOf('<ram:ApplicableHeaderTradeSettlement>');
        var bloecke = (kopfAb >= 0 ? xml.slice(kopfAb) : xml).split('<ram:ApplicableTradeTax>').slice(1);
        bloecke.forEach(function (b) {
            var cat = (b.match(/<ram:CategoryCode>([A-Z]+)</) || [])[1];
            var satz = parseFloat((b.match(/<ram:RateApplicablePercent>([-0-9.]+)</) || [])[1]);
            if (!cat || cat === 'S' || satz > 0) return;
            if (!/<ram:ExemptionReason>[^<]+</.test(b)) {
                funde.push('BR-' + cat + '-10: Steueraufschlüsselung der Kategorie ' + cat +
                           ' ohne Befreiungsgrund');
            }
        });
        return funde;
    }

    /** Download XRechnung XML for the given invoice */
    function download(inv) {
        if (!inv) { Utils.showToast('Keine Rechnung ausgewählt', 'warning'); return; }
        var settings = mergeSettings();
        var customers = Store.getRechCustomers ? Store.getRechCustomers() : [];
        var kunde = customers.find(function (c) { return c.id === inv.kundeId; }) || null;

        var missing = validatePflichtfelder(inv, settings, kunde);
        if (missing.length) {
            Utils.showToast('XRechnung unvollständig — es fehlen: ' + missing.join(', '), 'error', 8000);
            return;
        }

        var xml = generate(inv, settings, kunde);

        // Regelverstöße im erzeugten XML melden, aber den Export NICHT blockieren: anders als bei
        // fehlenden Pflichtfeldern ist die Datei hier vorhanden und der Nutzer kann sie brauchen,
        // etwa um sie selbst durch den KoSIT-Validator zu schicken. Ein stiller Fehlschlag wäre
        // schlimmer als eine Warnung.
        var verstoesse = pruefeRegeln(xml);

        var safeNr = (inv.nummer || inv.id).replace(/[^a-zA-Z0-9_\-]/g, '_');
        var filename = 'XRechnung_' + safeNr + '.xml';
        Utils.downloadFile(xml, filename, 'application/xml; charset=utf-8');
        if (verstoesse.length) {
            Utils.showToast('XRechnung exportiert, aber mit ' + verstoesse.length + ' Regelverstoß' +
                (verstoesse.length === 1 ? '' : 'en') + ': ' + verstoesse.join(' · ') +
                ' — bitte vor dem Versand klären.', 'warning', 12000);
            return;
        }
        Utils.showToast('XRechnung exportiert: ' + filename + ' — Pflichtfelder und ein Teil der EN-16931-Regeln geprüft (Beträge, Befreiungsgründe, BR-DE-15). Das ersetzt KEINE vollständige KoSIT-/Schematron-Validierung: vor dem ersten produktiven Versand einmal mit dem offiziellen KoSIT-Validator gegenprüfen.', 'success', 9000);
    }

    return { generate: generate, download: download, mergeSettings: mergeSettings, validatePflichtfelder: validatePflichtfelder, pruefeRegeln: pruefeRegeln };
})();
