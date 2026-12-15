// ============================================
// RechEinstellungen — dritter Reiter: alles ausser Liste und Kunden.
// Verweise (delegierter Handler data-action="rech-navigate", app.js) und das Nummernformat (RechNummer).
// ============================================
var RechEinstellungen = (function () {
    var EINTRAEGE = [
        ['unternehmensdaten', 'ti-building', 'Unternehmensdaten', 'Absender, Bankverbindung, Steuernummer'],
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
            }).join('') + '</ul>' + autoHtml(nurLesen) + nummernHtml() + '</div>';
    }

    function autoHtml(nurLesen) {
        var an = !Store.getRechSettings || Store.getRechSettings().autoEntwurf !== false;
        return '<section class="rl-auto-einst"><label class="rl-auto-schalter" for="rlAutoEntwurf">' +
            '<input type="checkbox" id="rlAutoEntwurf"' + (an ? ' checked' : '') + (nurLesen ? ' disabled' : '') + '> ' +
            'Bei jedem Verkauf einen Rechnungsentwurf anlegen</label>' +
            '<p class="rl-zusatz">Der Entwurf hat keine Nummer und bucht nichts. Du stellst die Rechnung selbst fertig.</p></section>';
    }

    // Einschalten setzt den Stichtag neu: Verkaeufe aus der Zeit dazwischen erzeugen keinen Rueckstau
    function setzeAutoEntwurf(an) {
        var e = Store.getRechSettings();
        var neu = Object.assign({}, e, { autoEntwurf: !!an });
        if (an) neu.autoEntwurfSeit = new Date().toISOString();
        Store.saveRechSettings(neu);
    }

    function esc(v) { return Utils.escapeHtml(String(v === undefined || v === null ? '' : v)); }

    function nummernHtml() {
        if (typeof RechNummer === 'undefined') return '';
        var h = '<section class="rl-nummern" aria-labelledby="rlNrTitel"><h3 id="rlNrTitel">Nummernformat</h3>';
        var sperre = RechNummer.gesperrt();
        if (sperre) {
            var e = RechNummer.einstellungFuer('9999-12-31');
            h += '<p>' + esc(sperre) + '</p>';
            if (e.muster) h += '<p class="rl-zusatz">Muster ' + esc(e.muster) + ', gültig ab ' + esc(String(e.ab).split('-').reverse().join('.')) + '.</p>';
            return h + '</section>';
        }
        var heute = Utils.todayISO();
        h += '<p class="rl-zusatz">Nur einmal änderbar. Platzhalter: {TYP} (RE, AN, GU, SR), {JJJJ} (Jahr), {LFD:3} (laufende Nummer mit 3 Stellen).</p>'
            + '<div class="rl-weitere-felder">'
            + '<label class="rl-feld" for="rlNrMuster">Muster<input class="form-input" id="rlNrMuster" maxlength="40" value="{TYP}-{JJJJ}-{LFD:3}"></label>'
            + '<label class="rl-feld" for="rlNrAb">Gültig ab<input class="form-input" type="date" id="rlNrAb" min="' + esc(heute) + '" value="' + esc(heute) + '"></label>'
            + '<button type="button" class="btn btn-outline rl-knopf" id="rlNrSpeichern">Format ändern</button></div>'
            + '<p id="rlNrVorschau" role="status" aria-live="polite"></p>';
        return h + '</section>';
    }

    function vorschauText(muster, ab) {
        var v = RechNummer.vorschau(muster, ab);
        return v.ok ? 'Nächste Rechnungsnummer: ' + v.nummer : v.fehler;
    }

    // Rueckfrage, dann einmaliger Wechsel. -> true, wenn gespeichert
    function wechsle(muster, ab) {
        var v = RechNummer.vorschau(muster, ab);
        if (!v.ok) { Utils.showToast(v.fehler, 'error'); return false; }
        if (!confirm('Das Nummernformat lässt sich nur EINMAL ändern. Nächste Rechnungsnummer: ' + v.nummer + '. Jetzt ändern?')) return false;
        var r = RechNummer.wechseln(muster, ab);
        if (!r.ok) { Utils.showToast(r.fehler, 'error'); return false; }
        Utils.showToast('Nummernformat gespeichert.', 'success');
        return true;
    }

    function init() {
        var auto = typeof document !== 'undefined' ? document.getElementById('rlAutoEntwurf') : null;
        if (auto) auto.addEventListener('change', function () { setzeAutoEntwurf(auto.checked); });
        var muster = typeof document !== 'undefined' ? document.getElementById('rlNrMuster') : null;
        if (!muster) return;
        var ab = document.getElementById('rlNrAb');
        function zeige() { document.getElementById('rlNrVorschau').textContent = vorschauText(muster.value, ab.value); }
        muster.addEventListener('input', zeige);
        ab.addEventListener('input', zeige);
        ab.addEventListener('change', zeige);
        document.getElementById('rlNrSpeichern').addEventListener('click', function () {
            if (wechsle(muster.value, ab.value)) RechApp.navigate('einstellungen');
        });
        zeige();
    }

    return { render: render, init: init, setzeAutoEntwurf: setzeAutoEntwurf, wechsle: wechsle, vorschauText: vorschauText };
})();
if (typeof window !== 'undefined') window.RechEinstellungen = RechEinstellungen;
