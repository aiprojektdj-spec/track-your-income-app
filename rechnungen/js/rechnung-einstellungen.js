// ============================================
// RechEinstellungen — dritter Reiter: alles ausser Liste und Kunden.
// Nur Verweise; die Klicks laufen ueber den delegierten Handler data-action="rech-navigate" (app.js).
// ============================================
var RechEinstellungen = (function () {
    var EINTRAEGE = [
        ['unternehmensdaten', 'ti-building', 'Unternehmensdaten', 'Absender, Bankverbindung, Nummernformat'],
        ['produkte', 'ti-package', 'Produkte', 'Positionsvorlagen für Rechnungen'],
        ['wiederkehrend', 'ti-repeat', 'Wiederkehrend', 'Automatisch wiederholte Rechnungen'],
        ['mahnungen', 'ti-alert-triangle', 'Mahnungen', 'Zahlungen prüfen und mahnen'],
        ['rech-dashboard', 'ti-layout-dashboard', 'Dashboard', 'Kennzahlen zu Rechnungen und Angeboten'],
        ['protokoll', 'ti-notebook', 'Protokoll', 'Änderungen an Rechnungsdaten'],
        ['testrechnung', 'ti-flask', 'Testrechnung', 'Aussehen ohne echte Daten prüfen']
    ];

    function render() {
        var nurLesen = !!(Store._isReadonlyCompany && Store._isReadonlyCompany());
        return '<div class="rl"><div class="page-header rl-kopf"><h2>Einstellungen</h2></div><ul class="rl-einstellungen">' +
            EINTRAEGE.filter(function (e) { return !(nurLesen && e[0] === 'testrechnung'); }).map(function (e) {
                return '<li><button type="button" class="rl-karte" data-action="rech-navigate" data-rech-page="' + e[0] + '">' +
                    '<i class="ti ' + e[1] + '" aria-hidden="true"></i><span><strong>' + e[2] + '</strong><small>' + e[3] + '</small></span></button></li>';
            }).join('') + '</ul></div>';
    }

    return { render: render, init: function () {} };
})();
if (typeof window !== 'undefined') window.RechEinstellungen = RechEinstellungen;
