// Stackr — Verkaufsimport: Verbindungs-Codes in den Einstellungen (Plan Task 5).
// =============================================================================
// Erzeugen und Widerrufen gegen POST /api/verkauf-verbindung und
// POST /api/verkauf-verbindung-widerruf. Der Klartext-Code erscheint genau einmal nach dem
// Erzeugen; danach zeigt die Oberfläche nur Quelle und Datum. Reine Funktionen unten sind
// per test/test-verkauf-verbindung-ui.js ohne DOM geprüft.
//
//   VerkaufVerbindung.html(zustand)           -> HTML-Text (Code nur, solange zustand.klartext gesetzt ist)
//   VerkaufVerbindung.nachAnzeige(zustand)    -> Zustand ohne Klartext (nach dem Rendern aufrufen)
//   VerkaufVerbindung.erzeugen({quelle, fetchFn, token}) -> { ok, antwort? }
//   VerkaufVerbindung.widerrufen({eintrag, bestaetigen, fetchFn, token}) -> { status }
//   VerkaufVerbindung.oeffne(container)       -> Einstellungsblock einhängen (noch nicht eingebunden)
// =============================================================================
const VerkaufVerbindung = (function () {
    'use strict';

    const QUELL_NAMEN = { extension: 'Chrome-Extension', crosso: 'Crosso' };

    // Escaping für jede Ausgabe in HTML. Nie Rohtext aus dem Server ungeprüft einsetzen.
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // ISO-Zeitstempel -> TT.MM.JJJJ über den Datumsteil (keine Zeitzonen-Umrechnung)
    function datumAnzeige(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
        return m ? m[3] + '.' + m[2] + '.' + m[1] : '-';
    }

    function quelleAnzeige(quelle) {
        return Object.prototype.hasOwnProperty.call(QUELL_NAMEN, quelle) ? QUELL_NAMEN[quelle] : 'Unbekannte Quelle';
    }

    // Zustand: klartext nur direkt nach dem Erzeugen gesetzt; eintrag = { id, quelle, angelegt_am } oder null
    function zustandNeu() {
        return { klartext: null, eintrag: null };
    }

    function nachErzeugen(zustand, antwort) {
        return {
            klartext: antwort.code,
            eintrag: { id: antwort.id, quelle: antwort.quelle, angelegt_am: antwort.angelegt_am }
        };
    }

    // Nach dem Rendern: Klartext ist nicht mehr im Zustand, also auch nicht mehr abrufbar
    function nachAnzeige(zustand) {
        return { klartext: null, eintrag: zustand.eintrag };
    }

    function eintragZeile(eintrag) {
        return esc(quelleAnzeige(eintrag.quelle)) + ' · angelegt am ' + esc(datumAnzeige(eintrag.angelegt_am));
    }

    function widerrufText(eintrag) {
        return 'Verbindung „' + quelleAnzeige(eintrag.quelle) + '“ widerrufen? Die Quelle kann danach keine Daten mehr senden.';
    }

    function html(zustand) {
        let out = '<div class="vv-block">';
        if (zustand.klartext) {
            out += '<p class="vv-hinweis">Dein Verbindungs-Code. Kopiere ihn jetzt, er wird nicht noch einmal angezeigt.</p>' +
                '<code class="vv-code">' + esc(zustand.klartext) + '</code> ' +
                '<button type="button" class="btn" data-vv="kopieren">Kopieren</button>';
        }
        if (zustand.eintrag) {
            out += '<p class="vv-eintrag">' + eintragZeile(zustand.eintrag) + ' ' +
                '<button type="button" class="btn" data-vv="widerrufen">Widerrufen</button></p>';
        }
        return out + '</div>';
    }

    async function holeToken(token) {
        const t = typeof token === 'function' ? await token() : token;
        return t || '';
    }

    async function erzeugen(opt) {
        if (!Object.prototype.hasOwnProperty.call(QUELL_NAMEN, opt.quelle)) return { ok: false };
        const t = await holeToken(opt.token);
        const r = await opt.fetchFn('/api/verkauf-verbindung', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + t },
            body: JSON.stringify({ quelle: opt.quelle })
        });
        if (!r.ok) return { ok: false };
        return { ok: true, antwort: await r.json() };
    }

    async function widerrufen(opt) {
        if (!opt.bestaetigen(widerrufText(opt.eintrag))) return { status: 'abgebrochen' };
        const t = await holeToken(opt.token);
        const r = await opt.fetchFn('/api/verkauf-verbindung-widerruf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + t },
            body: JSON.stringify({ id: opt.eintrag.id })
        });
        return { status: r.ok ? 'widerrufen' : 'fehler' };
    }

    // Anmeldung wie js/export-nachlauf.js: Whop-Token aus AuthUI, sonst aus dem Speicher
    function standardToken() {
        const auth = (typeof AuthUI !== 'undefined') ? AuthUI : null;
        if (auth && auth.validToken) return auth.validToken();
        return localStorage.getItem('whop_access_token') || '';
    }

    // Einstellungsblock: rendert in container, hält den Zustand nur im Speicher der Seite
    function oeffne(container) {
        let zustand = zustandNeu();
        let quelle = 'extension';
        let hinweis = '';

        function zeichne() {
            const klar = zustand.klartext; // vor dem Leeren merken, nur für den Kopier-Knopf
            container.innerHTML = '<div class="vv-auswahl">' +
                '<select class="form-input" data-vv="quelle">' +
                '<option value="extension"' + (quelle === 'extension' ? ' selected' : '') + '>Chrome-Extension</option>' +
                '<option value="crosso"' + (quelle === 'crosso' ? ' selected' : '') + '>Crosso</option>' +
                '</select> <button type="button" class="btn" data-vv="erzeugen">Code erzeugen</button></div>' +
                (hinweis ? '<p class="vv-hinweis" role="status">' + esc(hinweis) + '</p>' : '') +
                html(zustand);
            const kopieren = container.querySelector('[data-vv="kopieren"]');
            if (kopieren) kopieren.addEventListener('click', function () {
                if (navigator.clipboard && klar) navigator.clipboard.writeText(klar);
            });
            const wid = container.querySelector('[data-vv="widerrufen"]');
            if (wid) wid.addEventListener('click', async function () {
                const r = await widerrufen({ eintrag: zustand.eintrag, bestaetigen: function (t) { return window.confirm(t); }, fetchFn: fetch.bind(window), token: standardToken });
                if (r.status === 'widerrufen') zustand = zustandNeu();
                zeichne();
            });
            // Code wurde gerendert: aus dem Zustand entfernen, damit er nicht erneut erscheint
            zustand = nachAnzeige(zustand);
        }

        container.addEventListener('change', function (e) {
            if (e.target && e.target.getAttribute('data-vv') === 'quelle') quelle = e.target.value;
        });
        container.addEventListener('click', async function (e) {
            if (!e.target || e.target.getAttribute('data-vv') !== 'erzeugen') return;
            const r = await erzeugen({ quelle: quelle, fetchFn: fetch.bind(window), token: standardToken });
            if (r.ok) {
                zustand = nachErzeugen(zustand, r.antwort);
                hinweis = '';
            } else {
                hinweis = 'Diese Funktion ist noch nicht freigeschaltet. Bitte später erneut versuchen.';
            }
            zeichne();
        });
        zeichne();
    }

    return {
        esc: esc,
        datumAnzeige: datumAnzeige,
        quelleAnzeige: quelleAnzeige,
        zustandNeu: zustandNeu,
        nachErzeugen: nachErzeugen,
        nachAnzeige: nachAnzeige,
        html: html,
        erzeugen: erzeugen,
        widerrufen: widerrufen,
        oeffne: oeffne
    };
})();
if (typeof window !== 'undefined') window.VerkaufVerbindung = VerkaufVerbindung;

// Einhängung: app.js setzt nur <div id="vv-einstellungen">. Sobald dieser Block im DOM erscheint,
// wird er einmal befüllt (der Einstellungsdialog wird dynamisch gerendert).
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
    const vvEinhaengen = function () {
        const el = document.getElementById('vv-einstellungen');
        if (el && !el.hasAttribute('data-vv-init')) {
            el.setAttribute('data-vv-init', '1');
            VerkaufVerbindung.oeffne(el);
        }
    };
    new MutationObserver(vvEinhaengen).observe(document.body || document.documentElement, { childList: true, subtree: true });
}
