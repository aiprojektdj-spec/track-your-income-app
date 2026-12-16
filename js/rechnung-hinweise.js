// ============================================
// RechnungHinweise — Pflichthinweise einer Rechnung als Klartext-Liste (ungeescaped)
// §19, §6a/§13b, Ausfuhr/§3a, Steuerbefreiung, §25a. Genutzt von Vorschau (rechnung.js)
// und Layout (rechnung-layout.js). Escaping macht der Aufrufer.
// ============================================
var RechnungHinweise = (function () {
    var DIFF_TEXT = {
        gebraucht: 'Gebrauchtgegenst\u00E4nde/Sonderregelung',
        kunst: 'Kunstgegenst\u00E4nde/Sonderregelung',
        sammlerstueck: 'Sammlungsst\u00FCcke und Antiquit\u00E4ten/Sonderregelung'
    };

    function fuer(inv, kunde, isKlein, euLaender) {
        var out = [];
        var pos = (inv && inv.positionen) || [];
        inv = inv || {};
        var eu = euLaender || [];
        if (isKlein) out.push('Gem\u00E4\u00DF \u00A719 UStG wird keine Umsatzsteuer berechnet.');

        var land = kunde && kunde.land;
        var istIg = !isKlein && kunde && kunde.ustIdNr && land && land !== 'DE' && eu.indexOf(land) !== -1;
        if (istIg) {
            var igPos = pos.filter(function (p) { return parseInt(p.mwstSatz) === 0; });
            if (igPos.some(function (p) { return (p.igArt || inv.igArt || 'ware') === 'ware'; })) {
                out.push('Steuerfreie innergemeinschaftliche Lieferung gem\u00E4\u00DF \u00A74 Nr. 1b i.V.m. \u00A76a UStG. USt-IdNr. Empf\u00E4nger: ' + kunde.ustIdNr);
            }
            if (igPos.some(function (p) { return (p.igArt || inv.igArt || 'ware') === 'leistung'; })) {
                out.push('Steuerschuldnerschaft des Leistungsempf\u00E4ngers gem\u00E4\u00DF \u00A713b UStG (Reverse Charge). USt-IdNr. Leistungsempf\u00E4nger: ' + kunde.ustIdNr);
            }
        }

        var istDrittland = !isKlein && kunde && land && land !== 'DE' && eu.indexOf(land) === -1;
        var nullPos = pos.filter(function (p) { return !p.differenzbesteuert && parseInt(p.mwstSatz) === 0; });
        if (istDrittland && nullPos.length) {
            if (nullPos.some(function (p) { return (p.igArt || inv.igArt || 'ware') === 'ware'; })) {
                out.push('Steuerfreie Ausfuhrlieferung gem\u00E4\u00DF \u00A74 Nr. 1a i.V.m. \u00A76 UStG.');
            }
            if (nullPos.some(function (p) { return (p.igArt || inv.igArt) === 'leistung'; })) {
                out.push('Nicht im Inland steuerbare Leistung (Leistungsort im Drittland, \u00A73a Abs. 2 UStG).');
            }
        } else if (!isKlein && !istIg && nullPos.length && inv.steuerbefreiung) {
            out.push(String(inv.steuerbefreiung));
        }

        var arten = [];
        pos.forEach(function (p) {
            if (p.differenzbesteuert) {
                var w = p.warenart || 'gebraucht';
                if (arten.indexOf(w) === -1) arten.push(w);
            }
        });
        arten.forEach(function (w) { out.push(DIFF_TEXT[w] || DIFF_TEXT.gebraucht); });
        return out;
    }
    return { fuer: fuer };
})();
if (typeof window !== 'undefined') window.RechnungHinweise = RechnungHinweise;
if (typeof module !== 'undefined' && module.exports) module.exports = RechnungHinweise;
