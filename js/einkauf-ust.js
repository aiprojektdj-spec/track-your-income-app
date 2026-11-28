// ============================================
// USt-Satz von Einkäufen (Wareneinkauf) — eine Quelle für Rechnung, Formulare und Importe.
//
// Entscheidung User 2026-11-28: Ein Einkauf ohne USt-Satz gilt wie eine Betriebsausgabe ohne
// Satz als „unklar“ — kein Vorsteuerabzug (§15 UStG verlangt eine Rechnung mit ausgewiesenem
// Satz), Hinweis zum Nachtragen auf der Vorsteuer-Seite. Bis dahin fiel er still auf 19 %.
// Gespeicherte Daten werden NICHT verändert (keine Migration). Die Anlege-Pfade (Lager-
// Neuanlage, Buchungen-Erfassung, Lager-CSV-Import) fragen den Satz als Pflichtfeld ab.
//
// Nutzer: js/vorsteuer.js, js/steuer-berechnung.js (EÜR, Bilanz), js/ustvoranmeldung.js,
// js/datev.js, js/gbr.js, js/buchungen.js, lager/page.js, js/import-lager.js, js/store.js.
// ============================================
const EinkaufUst = {

    // Auswahl im Formular. Bewusst ohne Vorauswahl: ein vorausgewählter Wert wäre kein Pflichtfeld.
    OPTIONEN: [
        { wert: 19, label: '19 % (Regelsatz)' },
        { wert: 7,  label: '7 % (ermäßigt)' },
        { wert: 0,  label: '0 % / ohne Vorsteuer (z. B. Privatkauf)' }
    ],

    // Gespeicherter Satz eines Einkaufs: Zahl (0 gültig) oder 'unklar' (fehlt, leer, kaputt).
    // Kaputte Werte wie bei Vorsteuer._expenseUstRaw konservativ als unklar, nie raten.
    // Sammel-Einkäufe aus dem Lager (lager/page.js, Bulk) tragen den gewählten Satz als
    // `mwst_satz` — der zählt, wenn `ustSatz` fehlt (Annahme 2026-11-28: er ist die Angabe des
    // Nutzers zu genau diesem Einkauf, keine Schätzung).
    satz(p) {
        if (!p) return 'unklar';
        let r = p.ustSatz;
        if (r === undefined || r === null || r === '') r = p.mwst_satz;
        if (r === undefined || r === null || r === '') return 'unklar';
        const n = parseFloat(r);
        return isNaN(n) ? 'unklar' : n;
    },

    // Eingabe aus Formular oder CSV → 19 | 7 | 0 oder null (leer/ungültig).
    // Akzeptiert '19', '19%', '19 %', '7,0', 19.
    norm(v) {
        if (v === undefined || v === null) return null;
        const s = String(v).trim().replace(/\s*%$/, '').replace(',', '.');
        if (s === '') return null;
        const n = Number(s);
        return (n === 19 || n === 7 || n === 0) ? n : null;
    },

    // Pflichtfeld nur bei Regelbesteuerung am Datum. Kleinunternehmer (§19 UStG) haben keinen
    // Vorsteuerabzug, für sie bleibt das Feld weg (Annahme 2026-11-28, vom User zu bestätigen).
    pflicht(datum, settings) {
        const s = settings || (typeof Store !== 'undefined' && Store.getSettings ? Store.getSettings() : {});
        if (typeof SteuerStatus !== 'undefined') return SteuerStatus.istRegel({ datum: datum || '' }, s);
        return s.ustMode === 'regel';
    },

    // <select> ohne Vorauswahl. wert: vorhandener Satz (Bearbeiten) oder leer.
    selectHtml(id, wert) {
        const w = this.norm(wert);
        return '<select class="form-select" id="' + id + '" required aria-required="true">' +
            '<option value=""' + (w === null ? ' selected' : '') + ' disabled>Bitte wählen</option>' +
            this.OPTIONEN.map(o => '<option value="' + o.wert + '"' + (w === o.wert ? ' selected' : '') + '>' + o.label + '</option>').join('') +
            '</select>';
    },

    // Formular-Feld mit Label; leer, wenn kein Pflichtfeld (Kleinunternehmer).
    feldHtml(id, wert, datum, settings) {
        if (!this.pflicht(datum, settings)) return '';
        return '<div class="form-group"><label class="form-label" for="' + id + '">USt-Satz der Rechnung *</label>' +
            this.selectHtml(id, wert) + '</div>';
    },

    // Wert aus dem Formular: Zahl, null (Pflicht, aber nicht gewählt) oder undefined (kein Feld).
    ausFeld(id) {
        const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
        if (!el) return undefined;
        return this.norm(el.value);
    },

    // Alter Sammel-Einkauf (lager/page.js, Bulk) mit Satz unter 19 %: trägt nur `mwst_satz`, kein
    // `ustSatz`-Feld. Bis 28.11.2026 bekam er still 19 % Vorsteuer, jetzt gilt der gespeicherte Satz
    // — also weniger. Neue Sammel-Einkäufe schreiben `ustSatz` mit (Zahl oder null), damit ist alt/neu
    // ohne Migration und ohne Datumsvergleich erkennbar. Wer den Satz im Bearbeiten-Dialog bestätigt,
    // setzt `ustSatz` und fällt damit aus der Liste. Entscheidung User 2026-11-28.
    altSammel(p) {
        if (!p || p.ustSatz !== undefined) return false;
        if (p.mwst_satz === undefined || p.mwst_satz === null || p.mwst_satz === '') return false;
        const n = parseFloat(p.mwst_satz);
        return !isNaN(n) && n < 19;
    },

    // Hinweisliste der Vorsteuer-Seite: Einkäufe, die zu ihrem Datum regelbesteuert waren und nicht
    // storniert sind, und denen gegenüber dem alten 19 %-Fallback Vorsteuer fehlt:
    //   art 'unklar' = kein Satz, keine Vorsteuer
    //   art 'sammel' = alter Sammel-Einkauf, Satz aus der Sammelerfassung (s. altSammel), bitte prüfen
    // Kleinunternehmer-Zeiträume fallen über SteuerStatus heraus; nach einem Wechsel in die
    // Regelbesteuerung erscheinen die Einkäufe ab dem Wechseldatum. Optional auf einen Zeitraum
    // begrenzt. istGesperrt(datum) markiert festgeschriebene Zeiträume (Korrektur nur per
    // berichtigter UVA). Ergebnis nach Datum sortiert.
    ohneSatz(purchases, settings, opt) {
        const o = opt || {};
        return (purchases || [])
            .filter(p => p && !p.storniert && !p.gegengebucht && p.status !== 'gegenbuchung' && !p.eigenbeleg_id)
            .filter(p => !o.von || (p.datum || '') >= o.von)
            .filter(p => !o.bis || (p.datum || '') <= o.bis)
            .filter(p => typeof SteuerStatus === 'undefined' || SteuerStatus.istRegel(p, settings || {}))
            .filter(p => this.satz(p) === 'unklar' || this.altSammel(p))
            .map(p => ({
                id: p.id,
                art: this.satz(p) === 'unklar' ? 'unklar' : 'sammel',
                satz: this.satz(p),
                datum: p.datum || '',
                artikel: [p.artikelNr, p.marke, p.beschreibung || p.artikeltyp].filter(Boolean).join(' · ') || '—',
                betrag: (parseFloat(p.einkaufspreis) || 0) * (parseInt(p.anzahl) || 1),
                gesperrt: !!(o.istGesperrt && o.istGesperrt(p.datum))
            }))
            .sort((a, b) => a.datum.localeCompare(b.datum));
    }
};
if (typeof window !== 'undefined') window.EinkaufUst = EinkaufUst;
