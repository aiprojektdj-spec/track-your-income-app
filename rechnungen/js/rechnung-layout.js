// ============================================
// RechLayout — Rechnung -> neutrale Layout-Bloecke (reines Datenobjekt, keine Darstellung)
//
// Basis fuer PDF und Vorschau. Rechenkern ist RechnungSummen (js/rechnung-summen.js),
// die Hinweistexte kommen aus RechnungHinweise (js/rechnung-hinweise.js).
// Liest keinen Store. Erwartete firma-Felder: firmenname, name, adresse, plz, ort, steuernummer,
// ustId, bankname, iban, bic, zahlungslink, telefon, email, ustMode ('klein'|'regel') sowie
// Rechtsform (= gbr_einstellungen): firmenform, handelsregisterNr, handelsregisterGericht, sitz,
// geschaeftsfuehrer, stammkapital, eGbrRegisternummer, eGbrRegistergericht.
// inv: typ, nummer, datum, ..., originalRechnungNummer/originalDatum/stornierungsGrund(+Text).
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
    // Programm-Standardwerte der alten Farbfelder: zaehlen nicht als eigene Wahl des Nutzers
    var STANDARDFARBEN = ['#10b981', '#4f46e5'];
    function eigeneFarbe(f) {
        f = s(f).trim().toLowerCase();
        return /^#[0-9a-f]{6}$/.test(f) && STANDARDFARBEN.indexOf(f) === -1 ? f : '';
    }

    function bauen(inv, firma, kunde, optionen) {
        inv = inv || {};
        firma = firma || {};
        optionen = optionen || {};
        var typ = inv.typ || 'rechnung';
        var isKlein = inv.isKlein !== undefined ? !!inv.isKlein : firma.ustMode === 'klein';
        var summen = RechnungSummen.berechne(inv.positionen, isKlein);

        var firmenname = s(firma.firmenname);
        if (firma.firmenform === 'UG' && firmenname && firmenname.indexOf('haftungsbeschr') === -1) firmenname += ' UG (haftungsbeschr\u00E4nkt)';
        var kopf = {
            typLabel: TYP_LABEL[typ] || 'GUTSCHRIFT',
            typ: typ,
            vorlage: optionen.vorlage || 'schlicht',
            farbe: optionen.farbe || eigeneFarbe(firma.invoicePrimaryColor),
            logo: optionen.logo || '',
            firmenname: firmenname
        };

        var absenderZeilen = [];
        if (firma.name) absenderZeilen.push(s(firma.name));
        if (firma.adresse) absenderZeilen.push(s(firma.adresse));
        var plzOrt = (s(firma.plz) + ' ' + s(firma.ort)).trim();
        if (plzOrt) absenderZeilen.push(plzOrt);
        var absender = {
            firmenname: firmenname,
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

        var storno = null;
        if (typ === 'stornorechnung' && inv.originalRechnungNummer) {
            var gl = { fehler: 'Falsche Angaben / Tippfehler', doppelt: 'Doppelt ausgestellt', auftrag: 'Auftrag storniert', ware_zurueck: 'Ware zur\u00FCckgegeben', einigung: 'Einigung mit Kunde', sonstiges: 'Sonstiges' };
            storno = { nummer: s(inv.originalRechnungNummer), datum: inv.originalDatum ? datum(inv.originalDatum) : '' };
            if (inv.stornierungsGrund) {
                storno.grund = gl[inv.stornierungsGrund] || s(inv.stornierungsGrund);
                if (inv.stornierungsGrundText) storno.grund += ': ' + s(inv.stornierungsGrundText);
            }
        }
        var form = s(firma.firmenform), rf = [];
        if (['OHG','KG','GmbH','UG','GmbH & Co. KG'].indexOf(form) !== -1) {
            if (firma.handelsregisterNr) rf.push(s(firma.handelsregisterNr));
            if (firma.handelsregisterGericht) rf.push(s(firma.handelsregisterGericht));
            if (firma.sitz) rf.push('Sitz: ' + s(firma.sitz));
            if (firma.geschaeftsfuehrer) rf.push('GF: ' + s(firma.geschaeftsfuehrer));
            if ((form === 'GmbH' || form === 'UG') && firma.stammkapital) rf.push('Stammkapital: ' + euro(firma.stammkapital));
        } else if (form === 'eGbR') {
            if (firma.eGbrRegisternummer) rf.push(s(firma.eGbrRegisternummer));
            if (firma.eGbrRegistergericht) rf.push(s(firma.eGbrRegistergericht));
        }

        return {
            storno: storno,
            wasserzeichen: inv.status === 'storniert' ? 'STORNIERT' : '',
            kopf: kopf, absender: absender, empfaenger: empfaenger, meta: meta,
            positionen: positionen, summen: sum, zahlung: zahlung,
            hinweise: RechnungHinweise.fuer(inv, kunde, isKlein, euLaender()),
            fuss: { teile: fussTeile, rechtsform: rf }
        };
    }

    return { bauen: bauen };
})();

if (typeof window !== 'undefined') window.RechLayout = RechLayout;
if (typeof module !== 'undefined' && module.exports) module.exports = RechLayout;
