// ============================================
// RechLayout — Rechnung -> neutrale Layout-Bloecke (reines Datenobjekt, keine Darstellung)
//
// Basis fuer PDF und Vorschau. Rechenkern ist RechnungSummen (js/rechnung-summen.js),
// die Hinweistexte (§19, §13b, §6a, Ausfuhr, §25a) entsprechen wortgleich
// generatePreviewHtml in rechnungen/js/rechnung.js.
// Betraege bleiben Zahlen (Euro, auf Cent gerundet) PLUS fertiger Text (*Text).
// Keine Teilzahlungslogik: die gibt es in rechnung.js (noch) nicht.
// ============================================
var RechLayout = (function () {
    var EU_LAENDER = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];

    function euLaender() {
        return (typeof Vorsteuer !== 'undefined' && Vorsteuer.EU_LAENDER) ? Vorsteuer.EU_LAENDER : EU_LAENDER;
    }

    function s(v) { return v === undefined || v === null ? '' : String(v); }

    function r2(v) {
        if (typeof RechnungSummen !== 'undefined') return RechnungSummen.r2(v);
        var n = Number(v) || 0;
        return (n < 0 ? -1 : 1) * Math.round(Math.abs(n) * 100 + 1e-7) / 100;
    }

    function euro(v) {
        return r2(v).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    }

    function zahl(v) {
        return (parseFloat(v) || 0).toLocaleString('de-DE', { maximumFractionDigits: 4 });
    }

    function datum(iso) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(iso));
        return m ? m[3] + '.' + m[2] + '.' + m[1] : s(iso);
    }

    // Einzelpreis mit allen eingegebenen Stellen (bis 4), wie in der Vorschau
    function preisText(p) {
        var ep = parseFloat(p) || 0;
        return Math.round(ep * 100) === ep * 100 ? euro(ep)
            : ep.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + ' €';
    }

    var TYP_LABEL = { stornorechnung: 'STORNORECHNUNG', rechnung: 'RECHNUNG', angebot: 'ANGEBOT' };
    var DIFF_TEXT = {
        gebraucht: 'Gebrauchtgegenstände/Sonderregelung',
        kunst: 'Kunstgegenstände/Sonderregelung',
        sammlerstueck: 'Sammlungsstücke und Antiquitäten/Sonderregelung'
    };

    function hinweise(inv, kunde, isKlein) {
        var out = [];
        var pos = inv.positionen || [];
        if (isKlein) out.push('Gemäß §19 UStG wird keine Umsatzsteuer berechnet.');

        var land = kunde && kunde.land;
        var eu = euLaender();
        var istIg = !isKlein && kunde && kunde.ustIdNr && land && land !== 'DE' && eu.indexOf(land) !== -1;
        if (istIg) {
            var nullPos = pos.filter(function (p) { return parseInt(p.mwstSatz) === 0; });
            if (nullPos.some(function (p) { return (p.igArt || inv.igArt || 'ware') === 'ware'; })) {
                out.push('Steuerfreie innergemeinschaftliche Lieferung gemäß §4 Nr. 1b i.V.m. §6a UStG. USt-IdNr. Empfänger: ' + kunde.ustIdNr);
            }
            if (nullPos.some(function (p) { return (p.igArt || inv.igArt || 'ware') === 'leistung'; })) {
                out.push('Steuerschuldnerschaft des Leistungsempfängers gemäß §13b UStG (Reverse Charge). USt-IdNr. Leistungsempfänger: ' + kunde.ustIdNr);
            }
        }

        var istDrittland = !isKlein && kunde && land && land !== 'DE' && eu.indexOf(land) === -1;
        var nullOhneDiff = pos.filter(function (p) { return !p.differenzbesteuert && parseInt(p.mwstSatz) === 0; });
        if (istDrittland && nullOhneDiff.length) {
            if (nullOhneDiff.some(function (p) { return (p.igArt || inv.igArt || 'ware') === 'ware'; })) {
                out.push('Steuerfreie Ausfuhrlieferung gemäß §4 Nr. 1a i.V.m. §6 UStG.');
            }
            if (nullOhneDiff.some(function (p) { return (p.igArt || inv.igArt) === 'leistung'; })) {
                out.push('Nicht im Inland steuerbare Leistung (Leistungsort im Drittland, §3a Abs. 2 UStG).');
            }
        } else if (!isKlein && !istIg && nullOhneDiff.length && inv.steuerbefreiung) {
            out.push(s(inv.steuerbefreiung));
        }

        var warenarten = [];
        pos.forEach(function (p) {
            if (p.differenzbesteuert) {
                var w = p.warenart || 'gebraucht';
                if (warenarten.indexOf(w) === -1) warenarten.push(w);
            }
        });
        warenarten.forEach(function (w) { out.push(DIFF_TEXT[w] || DIFF_TEXT.gebraucht); });
        return out;
    }

    function bauen(inv, firma, kunde, optionen) {
        inv = inv || {};
        firma = firma || {};
        optionen = optionen || {};
        var typ = inv.typ || 'rechnung';
        var isKlein = inv.isKlein !== undefined ? !!inv.isKlein : firma.ustMode === 'klein';
        var summen = RechnungSummen.berechne(inv.positionen, isKlein);

        var kopf = {
            typLabel: TYP_LABEL[typ] || 'GUTSCHRIFT',
            typ: typ,
            vorlage: optionen.vorlage || 'schlicht',
            farbe: optionen.farbe || (typ === 'stornorechnung' ? '#dc2626' : '#4f46e5'),
            logo: optionen.logo || '',
            firmenname: s(firma.firmenname)
        };

        var absenderZeilen = [];
        if (firma.name) absenderZeilen.push(s(firma.name));
        if (firma.adresse) absenderZeilen.push(s(firma.adresse));
        var plzOrt = (s(firma.plz) + ' ' + s(firma.ort)).trim();
        if (plzOrt) absenderZeilen.push(plzOrt);
        var absender = {
            firmenname: s(firma.firmenname),
            zeilen: absenderZeilen,
            einzeiler: [s(firma.firmenname), s(firma.adresse), plzOrt].filter(Boolean).join(' · '),
            steuernummer: s(firma.steuernummer),
            ustId: s(firma.ustId)
        };

        var empfZeilen = [];
        if (kunde) {
            if (kunde.ansprechpartner) empfZeilen.push(s(kunde.ansprechpartner));
            if (kunde.strasse) empfZeilen.push(s(kunde.strasse));
            var kPlzOrt = (s(kunde.plz) + ' ' + s(kunde.ort)).trim();
            if (kPlzOrt) empfZeilen.push(kPlzOrt);
        }
        var empfaenger = { name: kunde ? s(kunde.firma || kunde.name) : '', zeilen: empfZeilen };

        var meta = [
            { label: 'Nummer', wert: s(inv.nummer) },
            { label: 'Datum', wert: datum(inv.datum) }
        ];
        if (typ !== 'angebot') {
            var dOpt = inv.datumsOption || 'faelligkeit';
            var gleich = { label: 'Leistungsdatum', wert: 'entspricht Rechnungsdatum' };
            if (dOpt === 'faelligkeit') {
                meta.push({ label: 'Fällig am', wert: datum(inv.faelligkeit) });
                meta.push(gleich);
            } else if (dOpt === 'lieferdatum' && inv.lieferdatum) {
                meta.push({ label: 'Lieferdatum', wert: datum(inv.lieferdatum) });
            } else if (dOpt === 'lieferzeitraum' && (inv.lieferVon || inv.lieferBis)) {
                meta.push({ label: 'Lieferzeitraum', wert: datum(inv.lieferVon) + ' – ' + datum(inv.lieferBis) });
            } else {
                meta.push(gleich);
            }
        }

        var positionen = (inv.positionen || []).map(function (p, i) {
            var z = summen.zeilen[i];
            return {
                nr: i + 1,
                beschreibung: s(p.beschreibung),
                menge: zahl(p.menge),
                einheit: s(p.einheit),
                einzelpreisText: preisText(p.einzelpreis),
                steuerText: isKlein ? '' : (p.differenzbesteuert ? 'Diff. §25a' : (z.satz + '%')),
                netto: z.netto,
                nettoText: euro(z.netto)
            };
        });

        var steuerzeilen = [];
        if (!isKlein) {
            Object.keys(summen.gruppen).map(Number).filter(function (x) { return x > 0; })
                .sort(function (a, b) { return a - b; }).forEach(function (satz) {
                    var g = summen.gruppen[satz];
                    steuerzeilen.push({ satz: satz, basis: g.basis, betrag: g.steuer, label: 'MwSt. ' + satz + '%', betragText: euro(g.steuer) });
                });
        }
        var gesamt = isKlein ? summen.netto : summen.brutto;
        var sum = {
            netto: summen.netto, nettoText: euro(summen.netto),
            steuerzeilen: steuerzeilen,
            gesamt: gesamt, gesamtText: euro(gesamt),
            zeigeSteuer: !isKlein
        };

        var zahlung = {
            bedingungen: s(inv.zahlungsbedingungen),
            notizen: s(inv.notizen),
            bankname: s(firma.bankname), iban: s(firma.iban), bic: s(firma.bic),
            verwendungszweck: s(inv.nummer),
            link: (firma.zahlungslink && s(firma.zahlungslink).toLowerCase().indexOf('https://') === 0) ? s(firma.zahlungslink) : ''
        };

        var fussTeile = [];
        if (firma.firmenname) fussTeile.push(s(firma.firmenname));
        if (firma.adresse) fussTeile.push(s(firma.adresse) + ', ' + plzOrt);
        if (firma.telefon) fussTeile.push('Tel: ' + (s(firma.telefon).charAt(0) !== '+' ? '+' : '') + s(firma.telefon));
        if (firma.email) fussTeile.push(s(firma.email));

        return {
            kopf: kopf, absender: absender, empfaenger: empfaenger, meta: meta,
            positionen: positionen, summen: sum, zahlung: zahlung,
            hinweise: hinweise(inv, kunde, isKlein),
            fuss: { teile: fussTeile }
        };
    }

    return { bauen: bauen };
})();

if (typeof window !== 'undefined') window.RechLayout = RechLayout;
if (typeof module !== 'undefined' && module.exports) module.exports = RechLayout;
