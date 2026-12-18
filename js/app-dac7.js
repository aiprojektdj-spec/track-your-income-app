// DAC7-Zähler: Verkäufe und Umsatz je Plattform und Kalenderjahr gegen die Meldeschwellen
// nach PStTG (Umsetzung der DAC7-Richtlinie (EU) 2021/514).
//
// Rechenlogik ohne DOM, damit sie in test/test-dac7-zaehler.js ohne Browser läuft.
// Die Schwellen stehen in _getDac7Schwellen(year) — Regel 7 der CLAUDE.md: Gesetzeswerte
// gehören in eine Jahresfunktion, nicht in eine jahresfeste Konstante.
//
// Hinweis: "Gemeldet" heißt nicht automatisch steuerpflichtig. Die Plattform meldet die Verkäufe
// ans BZSt; ob daraus Einkünfte entstehen, entscheidet die Steuererklärung (EÜR bzw. USt).
//
// Annahmen (siehe Commit-Text):
//  - Zählt werden Verkäufe mit Datum im Jahr, deren Plattform (verkaufsplattform) gesetzt ist.
//    Ohne Plattform melde keine Plattform; sie werden separat ausgewiesen, nicht gezählt.
//  - Gegenbuchungte/stornierte Verkäufe zählen nicht. Retouren ändern die Zählung nicht
//    (der Verkauf bleibt als Zufluss stehen, s. js/retouren.js).
//  - Umsatz = Verkaufspreis + Versandkosten des Käufers (Gegenleistung vor Plattformgebühren).
//  - Je Plattform getrennt: jede Plattform zählt nur ihre eigenen Verkäufe.
//  - Rechnungen (js/rechnung-*.js) fließen nicht ein; sie haben keine Plattform.
// Die Einordnung ist keine Rechtsberatung. Paragraphen-Nr. ggf. vom legal-reviewer prüfen lassen.
const Dac7 = {
    /** Meldeschwellen je Kalenderjahr. Gemeldet wird eine Plattform-Seite, sobald MINDESTENS
     *  eine Schwelle erreicht ist (30 Verkäufe ODER 2.000 € Gegenleistung, jeweils im Kalenderjahr).
     *  Quelle: PStTG (Umsetzung DAC7). Stand 2026-12-18 per Websuche gegen Behörden- und Plattform-
     *  Hinweise geprüft, nicht gegen den Gesetzestext im Volltext; Paragraph noch zu verifizieren.
     *  Meldefrist der Plattform: 31. Januar des Folgejahres.
     *  Naht-Schwelle: ab 80 % einer Schwelle warnt der Zähler vorab.
     */
    _getDac7Schwellen(year) {
        void year;  // aktuell ein Zweig; eine Änderung des Gesetzes bekommt `if (year >= …)`
        return { verkaeufe: 30, umsatz: 2000, nahAnteil: 0.8 };
    },

    /** Ist ein Verkauf für den Zähler gültig? */
    _verkaufZaehlt(s) {
        return !!s && !s.storniert && !s.gegengebucht && !s._gegenbuchungZu;
    },

    /** Status je Plattform: 'erreicht' | 'nah' | 'ok' (rein aus Anzahl und Umsatz). */
    status(anzahl, umsatz, schwellen) {
        if (anzahl >= schwellen.verkaeufe || umsatz >= schwellen.umsatz) return 'erreicht';
        if (anzahl >= schwellen.verkaeufe * schwellen.nahAnteil || umsatz >= schwellen.umsatz * schwellen.nahAnteil) return 'nah';
        return 'ok';
    },

    /** Zählt je Plattform für das Jahr. Gibt { jahr, schwellen, plattformen, ohnePlattform }. */
    zaehle(sales, year) {
        const jahr = parseInt(year, 10);
        const schwellen = this._getDac7Schwellen(jahr);
        const gruppen = new Map();
        let ohne = { anzahl: 0, umsatz: 0 };
        (sales || []).forEach(s => {
            if (!this._verkaufZaehlt(s)) return;
            if (!String(s.datum || '').startsWith(String(jahr) + '-')) return;
            const betrag = (+s.verkaufspreis || 0) + (+s.versandkostenKaeufer || 0);
            const name = String(s.verkaufsplattform || '').trim();
            if (!name) { ohne.anzahl += 1; ohne.umsatz += betrag; return; }
            const key = name.toLowerCase();
            if (!gruppen.has(key)) gruppen.set(key, { name, anzahl: 0, umsatz: 0 });
            const g = gruppen.get(key);
            g.anzahl += 1;
            g.umsatz += betrag;
        });
        const plattformen = Array.from(gruppen.values())
            .map(g => ({
                name: g.name,
                anzahl: g.anzahl,
                umsatz: Math.round(g.umsatz * 100) / 100,
                status: this.status(g.anzahl, g.umsatz, schwellen),
                restVerkaeufe: Math.max(0, schwellen.verkaeufe - g.anzahl),
                restUmsatz: Math.max(0, Math.round((schwellen.umsatz - g.umsatz) * 100) / 100)
            }))
            .sort((a, b) => b.umsatz - a.umsatz);
        ohne.umsatz = Math.round(ohne.umsatz * 100) / 100;
        return { jahr, schwellen, plattformen, ohnePlattform: ohne };
    },

    _statusText: { erreicht: 'Plattform meldet', nah: 'Warnung: nah an Schwelle', ok: 'unter Schwelle' },

    /** Zeichnet den Zähler in #dac7Section (Statistik). Leer, wenn es keine Verkäufe gibt. */
    renderSection(sales, year) {
        const el = document.getElementById('dac7Section');
        if (!el) return;
        const z = this.zaehle(sales, year);
        if (!z.plattformen.length && !z.ohnePlattform.anzahl) { el.innerHTML = ''; return; }
        const esc = s => Utils.escapeHtml(String(s));
        const eur = v => v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
        const zeilen = z.plattformen.map(p => `
            <tr>
                <td>${esc(p.name)}</td>
                <td class="dac7-num">${p.anzahl} / ${z.schwellen.verkaeufe}</td>
                <td class="dac7-num">${eur(p.umsatz)} / ${eur(z.schwellen.umsatz)}</td>
                <td><span class="dac7-status dac7-status-${p.status}">${this._statusText[p.status]}</span></td>
            </tr>`).join('');
        const ohne = z.ohnePlattform.anzahl
            ? `<p class="dac7-note">Ohne Plattform erfasst: ${z.ohnePlattform.anzahl} Verkäufe (${eur(z.ohnePlattform.umsatz)}). Sie zählen nicht mit, bis eine Plattform eingetragen ist.</p>`
            : '';
        el.innerHTML = `
            <div class="card dac7-card">
                <h3 class="dac7-title">DAC7-Zähler ${z.jahr}</h3>
                <table class="dac7-table">
                    <thead><tr><th>Plattform</th><th class="dac7-num">Verkäufe</th><th class="dac7-num">Umsatz</th><th>Status</th></tr></thead>
                    <tbody>${zeilen}</tbody>
                </table>
                <p class="dac7-hinweis"><strong>Gemeldet heißt nicht automatisch steuerpflichtig.</strong> Die Plattform meldet ihre Verkäufe an das BZSt; ob daraus Einkünfte entstehen, klärt deine Steuererklärung.</p>
                ${ohne}
                <p class="dac7-note">Meldeschwellen: 30 Verkäufe oder 2.000 € je Plattform und Kalenderjahr. Meldefrist der Plattform: 31. Januar des Folgejahres. Rechtsgrundlage (PStTG-Paragraph): noch zu verifizieren.</p>
            </div>`;
    },
};
