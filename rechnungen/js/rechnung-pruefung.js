// ============================================
// RechPruefung — Fachpruefungen fuer Rechnung/Angebot/Gutschrift, rein datenbasiert (kein DOM, kein Store)
//
// Herausgeloest aus rechnung.js buildInvoiceObject (dort an Formularfelder gebunden), damit das alte
// Formular und das neue (RechFormular / RechFormularUi) dieselben Regeln benutzen.
// pruefe(dok, ctx) -> [{ text, feld, ort }]  (leer = in Ordnung; sonst die ERSTE fehlgeschlagene Pruefgruppe,
// wie im alten Formular). feld beschreibt die Stelle, auf die die Oberflaeche zeigt:
//   { art: 'kunde' } | { art: 'unternehmen' } | { art: 'position', zeile, spalte } | { art: 'steuerbefreiung' } | { art: 'nummer' }
// dok: typ, kundeId, positionen (optional p._zeile = Zeilennummer in der Ansicht, sonst Index + 1),
//      steuerbefreiung, nummer, id
// ctx: kunde, unternehmen (Store.getRechUnternehmen()), ustId (zusammengefuehrte Unternehmensdaten),
//      isKlein, euLaender, nummerPruefen (bool), belege ([{id, nummer}]),
//      streng (bool, nur neues Formular: Kunde muss existieren, Gesamtbetrag > 0)
// ============================================
var RechPruefung = (function () {
    var EU_FALLBACK = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];

    function eu(ctx) { return (ctx && ctx.euLaender) || EU_FALLBACK; }

    // EU-Unternehmer mit USt-IdNr. im Ausland: Reverse Charge (Paragraf 13b UStG)
    function istEuB2B(kunde, isKlein, euListe) {
        return !!(!isKlein && kunde && kunde.ustIdNr && kunde.land && kunde.land !== 'DE' && (euListe || EU_FALLBACK).indexOf(kunde.land) !== -1);
    }
    function istDrittland(kunde, isKlein, euListe) {
        return !!(!isKlein && kunde && kunde.land && kunde.land !== 'DE' && (euListe || EU_FALLBACK).indexOf(kunde.land) === -1);
    }

    function f(text, feld, ort) { return [{ text: text, feld: feld, ort: ort }]; }
    function pos(p, i) { return p._zeile || (i + 1); }
    function schlecht(v, max) { return !Number.isFinite(v) || v < 0 || v > max; }

    function pruefe(dok, ctx) {
        dok = dok || {};
        ctx = ctx || {};
        var typ = dok.typ;
        var positionen = dok.positionen || [];
        var kd = ctx.kunde || null;
        var isKlein = !!ctx.isKlein;
        var euListe = eu(ctx);
        var istBeleg = typ === 'rechnung' || typ === 'gutschrift';

        if (ctx.streng && !dok.kundeId) return f('Bitte einen Kunden auswählen.', { art: 'kunde' }, 'Zum Kunden');

        // Paragraf 14 UStG (14a fuer Gutschriften): Pflichtangaben blockieren das Fertigstellen
        if (istBeleg) {
            if (ctx.streng && !kd) return f('Kunde nicht gefunden.', { art: 'kunde' }, 'Zum Kunden');
            if (kd && (!kd.strasse || !kd.plz || !kd.ort)) {
                return f('Kundenadresse unvollständig (Straße, PLZ, Ort) — §14 UStG Pflichtangabe. Bitte in den Kundendaten ergänzen.', { art: 'kunde' }, 'Zum Kunden');
            }
            var u = ctx.unternehmen || {};
            if (!u.steuernummer && !u.ustId) {
                return f('Keine Steuernummer / USt-IdNr. hinterlegt — §14 UStG Pflichtangabe. Bitte in den Unternehmensdaten ergänzen.', { art: 'unternehmen' }, 'Zu den Unternehmensdaten');
            }
            if (!u.adresse || !u.plz || !u.ort) {
                return f('Deine Anschrift ist unvollständig (Straße, PLZ, Ort) — §14 UStG Pflichtangabe. Bitte in den Unternehmensdaten ergänzen.', { art: 'unternehmen' }, 'Zu den Unternehmensdaten');
            }
        }

        // Paragraf 14 Abs. 4 Nr. 5 UStG: Art der Leistung
        if (istBeleg) {
            var ohneText = positionen.map(function (p, i) { return { p: p, i: i }; }).filter(function (x) {
                return !String(x.p.beschreibung || '').trim() && (x.p.einzelpreis || 0) > 0;
            });
            if (ohneText.length) {
                return f('Jede Position mit Preis braucht eine Beschreibung der Leistung (§14 UStG Pflichtangabe).',
                    { art: 'position', zeile: pos(ohneText[0].p, ohneText[0].i), spalte: 'beschreibung' }, 'Zur Position');
            }
        }
        if (positionen.length === 0) {
            return f('Mindestens eine Position erforderlich.', { art: 'position', zeile: 1, spalte: 'beschreibung' }, 'Zur Position');
        }
        var unzulaessig = [];
        positionen.forEach(function (p, i) {
            var m = Number(p.menge), e = Number(p.einzelpreis);
            if (schlecht(m, 999999) || schlecht(e, 99999999)) {
                unzulaessig.push({
                    text: 'Position ' + pos(p, i) + ': Menge und Einzelpreis müssen gültige, nicht-negative Zahlen in einem plausiblen Bereich sein.',
                    feld: { art: 'position', zeile: pos(p, i), spalte: schlecht(m, 999999) ? 'menge' : 'einzelpreis' },
                    ort: 'Zu Position ' + pos(p, i)
                });
            }
        });
        if (unzulaessig.length) return unzulaessig;

        // Nur neues Formular: ein Beleg ueber 0 EUR ist nie gewollt
        if (ctx.streng) {
            var brutto = typeof RechnungSummen !== 'undefined'
                ? RechnungSummen.berechne(positionen, isKlein).brutto
                : positionen.reduce(function (s, p) { return s + (Number(p.menge) || 0) * (Number(p.einzelpreis) || 0); }, 0);
            if (!(brutto > 0)) return f('Der Gesamtbetrag ist 0 EUR. Bitte eine Position mit Preis erfassen.', { art: 'position', zeile: 1, spalte: 'einzelpreis' }, 'Zur Position');
        }

        // Paragraf 13b UStG EU-B2B: "Art des Umsatzes" je 0-%-Position (Kz. 41 vs. Kz. 21)
        var euB2B = istEuB2B(kd, isKlein, euListe);
        var drittland = istDrittland(kd, isKlein, euListe);
        if (euB2B) {
            var ohneArt = positionen.map(function (p, i) { return { p: p, i: i }; }).filter(function (x) {
                return !x.p.differenzbesteuert && x.p.mwstSatz === 0 && !x.p.igArt;
            });
            if (ohneArt.length) {
                return ohneArt.map(function (x) {
                    return { text: 'Position ' + pos(x.p, x.i) + ': „Art des Umsatzes“ (Ware/Leistung) wählen — entscheidet Kz. 41 vs. Kz. 21.',
                        feld: { art: 'position', zeile: pos(x.p, x.i), spalte: 'igart' }, ort: 'Zu Position ' + pos(x.p, x.i) };
                });
            }
        }
        // Paragraf 14 Abs. 4 Nr. 8 UStG: 0 % ohne bekannten Grund braucht einen Befreiungshinweis
        if (istBeleg && !isKlein && !euB2B && !drittland && !String(dok.steuerbefreiung || '').trim()
            && positionen.some(function (p) { return !p.differenzbesteuert && p.mwstSatz === 0 && (p.einzelpreis || 0) > 0; })) {
            return f('Position mit 0 % USt: Bitte den Grund der Steuerbefreiung angeben (z. B. „Steuerfrei nach § 4 Nr. 14 UStG“) — Pflichtangabe nach §14 Abs. 4 Nr. 8 UStG.', { art: 'steuerbefreiung' }, 'Zum Feld');
        }
        // Paragraf 14a UStG: an EU-Unternehmer gehoert die eigene USt-IdNr. auf die Rechnung
        if (euB2B && istBeleg && !ctx.ustId) {
            return f('Rechnung an ein Unternehmen im EU-Ausland: Deine USt-IdNr. ist Pflichtangabe (§14a UStG), die Steuernummer reicht nicht. Bitte in den Unternehmensdaten ergänzen.', { art: 'unternehmen' }, 'Zu den Unternehmensdaten');
        }
        // Reverse Charge: keine deutsche USt ausweisen (Paragraf 14c Abs. 1 UStG)
        if (euB2B) {
            var mitSteuer = positionen.map(function (p, i) { return { p: p, i: i }; }).filter(function (x) {
                return !x.p.differenzbesteuert && x.p.mwstSatz > 0;
            });
            if (mitSteuer.length) {
                return mitSteuer.map(function (x) {
                    return { text: 'Position ' + pos(x.p, x.i) + ': Reverse-Charge-Kunde (EU-Ausland mit USt-IdNr.) — keine deutsche USt ausweisen, MwSt-Satz auf 0 % setzen.',
                        feld: { art: 'position', zeile: pos(x.p, x.i), spalte: 'mwst' }, ort: 'Zu Position ' + pos(x.p, x.i) };
                });
            }
        }

        // Doppelte Nummer (nur wenn die Nummer vom Nutzer selbst eingetragen wurde)
        var nummer = String(dok.nummer || '').trim();
        if (ctx.nummerPruefen && nummer && (ctx.belege || []).some(function (d) { return d.nummer === nummer && d.id !== dok.id; })) {
            return f('Rechnungsnummer "' + nummer + '" ist bereits vergeben.', { art: 'nummer' }, 'Zur Nummer');
        }
        return [];
    }

    return { pruefe: pruefe, istEuB2B: istEuB2B, istDrittland: istDrittland, EU_LAENDER: EU_FALLBACK };
})();
if (typeof window !== 'undefined') window.RechPruefung = RechPruefung;
