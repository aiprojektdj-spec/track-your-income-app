// Formatwahl je Rechnung: 'pdf' | 'zugferd' | 'xrechnung'. Reine Logik, kein DOM.
// Rechtsstand (geprueft 2026-12-14): E-Rechnungspflicht nur B2B im Inland. Ausnahmen:
// Kleinunternehmer (§19 UStG, §34a UStDV), Rechnungen bis 250 EUR brutto (§33 UStDV; nicht bei
// den Faellen §3c, §6a, §13b UStG), Privatkunden, steuerfreie Umsaetze nach §4 Nr. 8-29 UStG.
//
// Annahmen:
// - Firma = Feld `firma` des Kunden ausgefuellt (Leerzeichen zaehlen nicht).
// - Land leer = DE; Vergleich ohne Gross-/Kleinschreibung. Land nicht DE -> 'pdf'.
// - Kleinunternehmer: inv.isKlein, sonst Store.getSettings().ustMode === 'klein'.
// - Reverse Charge / §3c / §6a: inv.reverseCharge === true oder Befreiungstext (inv.steuerbefreiung)
//   nennt §13b, §6a oder §3c. Dann gilt die 250-EUR-Grenze nicht.
// - Steuerfrei §4 Nr. 8-29: Befreiungstext enthaelt „§ 4 Nr. <8..29>“ (Zahl, ggf. mit Buchstaben).
// - Betrag zaehlt als Betrag (Stornorechnungen sind negativ); ungueltiger Betrag -> 'pdf'.
// - Gutschrift/Storno folgen dem Kunden des Originals: der Aufrufer reicht diesen Kunden herein.
// - Angebot und alle uebrigen Typen -> 'pdf'. Leitweg-ID (Behoerde) -> 'xrechnung', vor allem anderen.
var RechErechnung = (function () {
    var GRENZE_BRUTTO = 250;

    function istKlein(inv) {
        if (inv && inv.isKlein !== undefined) return !!inv.isKlein;
        var s = (typeof Store !== 'undefined' && Store.getSettings) ? Store.getSettings() : null;
        return !!(s && s.ustMode === 'klein');
    }

    function sonderfall(inv) {
        // §13b / §6a / §3c: 250-EUR-Ausnahme greift nicht
        return inv.reverseCharge === true || /(§\s*(13b|6a|3c)\b)/i.test(String(inv.steuerbefreiung || ''));
    }

    function steuerfreiNr8bis29(inv) {
        var re = /§\s*4\s*Nr\.?\s*(\d+)/gi, t = String(inv.steuerbefreiung || ''), m;
        while ((m = re.exec(t))) { var n = parseInt(m[1], 10); if (n >= 8 && n <= 29) return true; }
        return false;
    }

    function formatFuer(inv, kunde, brutto) {
        inv = inv || {};
        if (String(inv.leitwegId || '').trim()) return 'xrechnung';
        if (inv.typ !== 'rechnung' && inv.typ !== 'gutschrift' && inv.typ !== 'stornorechnung') return 'pdf';
        if (!kunde || !String(kunde.firma || '').trim()) return 'pdf';
        if (String(kunde.land || 'DE').trim().toUpperCase() !== 'DE') return 'pdf';
        if (istKlein(inv)) return 'pdf';
        if (steuerfreiNr8bis29(inv)) return 'pdf';
        var betrag = Math.abs(Number(brutto));
        if (!Number.isFinite(betrag)) return 'pdf';
        if (betrag <= GRENZE_BRUTTO && !sonderfall(inv)) return 'pdf';
        return RechErechnung.zugferdFreigegeben ? 'zugferd' : 'pdf';
    }

    return { formatFuer: formatFuer, zugferdFreigegeben: false };
})();

if (typeof window !== 'undefined') window.RechErechnung = RechErechnung;
if (typeof module !== 'undefined' && module.exports) module.exports = RechErechnung;
