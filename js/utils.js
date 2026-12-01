// ============================================
// Utils - Formatting & Helper Functions
// ============================================
// Basis-URL des js/-Ordners, ermittelt aus dem eigenen <script src>. Noetig, weil dieselbe
// Datei von app.html (js/...) und aus den Sub-Apps (../js/...) geladen wird.
const _UTILS_JS_BASE = (function () {
    try {
        var self = document.currentScript && document.currentScript.src;
        if (self) return self.slice(0, self.lastIndexOf('/') + 1);
    } catch (e) { /* currentScript fehlt bei defer nicht, aber sicher ist sicher */ }
    return 'js/';
})();

let _xlsxPromise = null;

// ── AGB-Zustimmung mit Versionsstand (Fund L2, Compliance-Audit 2026-08-12) ──────────────────
// Vorher wurde unter `agb_accepted` nur ein Zeitstempel abgelegt und ausschliesslich auf
// Vorhandensein geprueft. Folge: eine Aenderung der AGB erreichte KEINEN Bestandsnutzer mehr —
// das Flag war gesetzt und blieb es. §9 der agb.html sieht Aenderungen ausdruecklich vor, ein
// Verfahren dafuer existierte im Code nicht (§308 Nr. 5 BGB).
//
// AGB_STAND muss zum "Stand:"-Datum in agb.html passen. **Bei jeder Textaenderung dort auch hier
// hochsetzen** — sonst bleibt die neue Fassung wieder unbemerkt. Genau das ist der Fund.
const AGB_STAND = '2026-11';

const Utils = {
    AGB_STAND: AGB_STAND,

    /** true nur, wenn der Nutzer GENAU diesen Stand akzeptiert hat.
     *  Alt-Format (reiner ISO-Zeitstempel ohne Version) gilt bewusst als NICHT akzeptiert: diese
     *  Nutzer haben die frueheren In-App-Nutzungsbedingungen bestaetigt, die es so nicht mehr
     *  gibt (s. Fund L1). Sie sehen den Hinweis einmal erneut — das ist der Sinn der Versionierung,
     *  kein Fehler. */
    agbAccepted: function () {
        try {
            var raw = localStorage.getItem('agb_accepted');
            if (!raw) return false;
            if (raw.charAt(0) !== '{') return false;      // Alt-Format → erneut vorlegen
            var o = JSON.parse(raw);
            return !!(o && o.stand === AGB_STAND);
        } catch (e) { return false; }
    },

    /** Speichert Zustimmung MIT Stand. Eine fruehere Zustimmung wird als `prev` mitgefuehrt und
     *  nicht ueberschrieben — sie ist der Nachweis, dass und wann der Nutzer schon einmal
     *  zugestimmt hat, und den sollte ein Zustimmungsprotokoll nicht verlieren. */
    setAgbAccepted: function () {
        var rec = { stand: AGB_STAND, at: new Date().toISOString() };
        try {
            var prev = localStorage.getItem('agb_accepted');
            if (prev) rec.prev = prev.charAt(0) === '{' ? JSON.parse(prev) : { stand: 'vor-2026-06', at: prev };
        } catch (e) { /* kaputter Altwert → ohne prev weiter, Zustimmung ist wichtiger */ }
        try { localStorage.setItem('agb_accepted', JSON.stringify(rec)); } catch (e) {}
    },

    /** Laedt js/vendor/xlsx.full.min.js erst bei Bedarf nach (929 KB, groesste Datei des
     *  Projekts). Wurde vorher auf jedem App-Start eager geladen, obwohl die meisten Nutzer
     *  in einer Sitzung nie einen Excel-Im- oder Export ausloesen. Muster wie
     *  _ensureApexCharts() in js/dashboard.js. Mehrfachaufrufe teilen sich dasselbe Promise. */
    ensureXlsx() {
        if (typeof XLSX !== 'undefined') return Promise.resolve();
        if (_xlsxPromise) return _xlsxPromise;
        _xlsxPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = _UTILS_JS_BASE + 'vendor/xlsx.full.min.js';
            s.onload = () => resolve();
            s.onerror = () => { _xlsxPromise = null; reject(new Error('Excel-Bibliothek konnte nicht geladen werden')); };
            document.head.appendChild(s);
        });
        return _xlsxPromise;
    },

    /** Waehlt das Blatt einer Arbeitsmappe, das nach einer Datentabelle AUSSIEHT.
     *
     *  Drei Importpfade griffen vorher fest auf `wb.SheetNames[0]`. An einer echten Datei
     *  gemessen (Live-Test 1, 2026-09-03) war Blatt 0 die "ANLEITUNG", und der Lager-Import
     *  meldete gruen "17 Zeilen geladen aus ANLEITUNG" — ueber Fliesstext. Eine Auswahl gab
     *  es nicht, und die Kopfzeilensuche half nicht: die sucht die Zeile INNERHALB eines
     *  Blattes, nicht das richtige Blatt.
     *
     *  Kriterium bewusst grob und formatfrei: eine Datentabelle hat mehrere Zeilen, die
     *  mehrere gefuellte Zellen nebeneinander haben. Anleitungs-, Deckblatt- und Legenden-
     *  Blaetter sind einspaltig und fallen damit heraus, ohne dass man Spaltennamen kennen
     *  muss. Findet sich keines, bleibt es bei SheetNames[0] — nie schlechter als vorher.
     *
     *  @returns {string} Blattname. */
    waehleDatenblatt(wb) {
        const namen = (wb && wb.SheetNames) || [];
        if (namen.length <= 1) return namen[0];
        for (const name of namen) {
            const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
            const breiteZeilen = aoa.filter(r => (r || []).filter(c => String(c || '').trim() !== '').length >= 2);
            // Zwei solcher Zeilen heisst: Kopfzeile plus mindestens eine Datenzeile.
            if (breiteZeilen.length >= 2) return name;
        }
        return namen[0];
    },

    formatCurrency(amount) {
        const num = parseFloat(amount) || 0;
        return num.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '\u00a0\u20ac';
    },

    formatNumber(num) {
        // `|| 0` ausserhalb von parseFloat — sonst zeigt die App "NaN €" statt "0,00 €"
        return (parseFloat(num) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },

    // Parst 'YYYY-MM-DD' als lokale Mitternacht (00:00:00) statt UTC — verhindert
    // Off-by-One-Fehler bei Datumsvergleichen und in negativen UTC-Zeitzonen.
    parseLocalDate(val) {
        if (!val) return new Date(NaN);
        if (val instanceof Date) return val;
        const s = String(val).trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (m) {
            const y = +m[1], mo = +m[2] - 1, d = +m[3];
            const dt = new Date(2000, 0, 1);
            dt.setFullYear(y, mo, d);
            if (dt.getFullYear() !== y || dt.getMonth() !== mo || dt.getDate() !== d) return new Date(NaN);
            return dt;
        }
        return new Date(s);
    },

    formatDate(dateStr) {
        if (!dateStr) return '';
        const d = this.parseLocalDate(dateStr);
        if (isNaN(d)) return dateStr;
        return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
    },

    toISODate(date) {
        if (!date) return '';
        const d = date instanceof Date ? date : this.parseLocalDate(date);
        // Lokalzeit statt UTC: toISOString() lieferte vor 1/2 Uhr nachts das Vortagsdatum
        return d.toLocaleDateString('sv-SE');
    },

    todayISO() {
        return this.toISODate(new Date());
    },

    // ── Smarte Datumseingabe ─────────────────────────────────────────────────
    // Parst "19.04.2026", "19 04 2026", "19042026", "2026-04-19" → "2026-04-19".
    // Ungültig → '' (das Datumsfeld zeigt dann den roten Rahmen aus _finishDate):
    // zweistellige Jahre ("19.04.26", "190426"), Jahre vor 1900 ("0026") und Daten, die es
    // nicht gibt ("31.02.2026").
    parseDateInput(str) {
        if (!str) return '';
        str = str.trim();
        let y, m, d;
        const digits = str.replace(/\D/g, '');
        const parts = str.split(/[.\s\/\-]+/);
        if (parts.length !== 3 && digits.length === 8) {
            // Nur Ziffern: 8 Stellen → DDMMYYYY
            d = digits.slice(0, 2); m = digits.slice(2, 4); y = digits.slice(4, 8);
        } else if (parts.length === 3) {
            // Erstes Teil 4-stellig → ISO-ähnlich (YYYY-M-D), sonst TT.MM.JJJJ / TT MM JJJJ / TT/MM/JJJJ
            if (parts[0].length === 4) [y, m, d] = parts;
            else [d, m, y] = parts;
        } else {
            return '';
        }
        if (!/^\d{4}$/.test(y) || !/^\d{1,2}$/.test(m) || !/^\d{1,2}$/.test(d)) return '';
        // Untergrenze 1900 (Vorgabe, kein Gesetzeswert): fängt Tippfehler wie "0026" ab.
        if (+y < 1900) return '';
        // Plausibilität über ein lokales Date: 31.02. rollt in den März und fällt damit durch.
        // setFullYear statt Konstruktor, sonst würde ein Jahr < 100 als 19xx gelesen.
        const dt = new Date(2000, 0, 1);
        dt.setFullYear(+y, +m - 1, +d);
        if (dt.getFullYear() !== +y || dt.getMonth() !== +m - 1 || dt.getDate() !== +d) return '';
        return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    },

    // "2026-04-19" → "19.04.2026"
    isoToDisplay(iso) {
        if (!iso) return '';
        const [y, m, d] = iso.split('-');
        if (!y || !m || !d) return iso;
        return `${d}.${m}.${y}`;
    },

    // Erstellt HTML für ein smartes Datumsfeld (gibt ISO intern zurück)
    // Verwendung: Utils.dateInputHtml(id, isoValue, extraStyle)
    dateInputHtml(id, isoValue, extraStyle) {
        const display = this.isoToDisplay(isoValue || this.todayISO());
        return `<input type="text" class="form-input date-input-smart" id="${id}"
                    value="${display}"
                    placeholder="TT.MM.JJJJ"
                    maxlength="10"
                    autocomplete="off"
                    inputmode="numeric"
                    style="${extraStyle || ''}"
                    data-action-input="u-date-fmt"
                    data-action-blur="u-date-finish">`;
    },

    // Auto-Format während Tippen: fügt Punkte nach Tag und Monat ein
    _autoFormatDate(input) {
        let v = input.value.replace(/\D/g, ''); // nur Ziffern
        if (v.length > 8) v = v.slice(0, 8);
        let out = '';
        if (v.length <= 2)      out = v;
        else if (v.length <= 4) out = v.slice(0,2) + '.' + v.slice(2);
        else                    out = v.slice(0,2) + '.' + v.slice(2,4) + '.' + v.slice(4);
        // Cursor ans Ende
        const pos = out.length;
        input.value = out;
        try { input.setSelectionRange(pos, pos); } catch(e) {}
        // Trigger für Live-Vorschau (falls vorhanden)
        input.dispatchEvent(new Event('change', { bubbles: true }));
    },

    // Beim Verlassen: validieren + normalisieren
    _finishDate(input) {
        const iso = this.parseDateInput(input.value);
        if (iso) {
            input.value = this.isoToDisplay(iso);
            input.style.borderColor = '';
        } else if (input.value.trim()) {
            input.style.borderColor = 'var(--danger)';
        }
    },

    // Liest ISO-Wert aus einem Datumsfeld. type="date" liefert bereits YYYY-MM-DD; das
    // Text-Feld aus _convertDateInput (Ersatzweg ohne Flatpickr) trägt die ID und liefert
    // "TT.MM.JJJJ". Beides läuft durch parseDateInput: ungültig → '', damit die
    // Pflichtfeld-Prüfung des Aufrufers greift und nie der Anzeigetext gespeichert wird.
    getDateInputValue(id) {
        const el = document.getElementById(id);
        if (!el) return '';
        return this.parseDateInput(el.value || '');
    },

    // Nettoerlös eines Verkaufs: was nach Plattformgebühr und Porto beim Verkäufer bleibt.
    //
    // Der vom Käufer gezahlte Versand gehört auf die EINNAHMEN-Seite. Bis zum 2026-09-13 stand
    // hier `vk - plattformGebuehr - vkVerkaufer`: die Gebühr wurde auf `(vk + vkKaeufer)`
    // berechnet, der Käufer-Versand also als Kostenbasis anerkannt — als Einnahme aber nicht
    // gebucht. Das Ergebnis war um genau `versandkostenKaeufer` zu niedrig.
    //
    // Beispiel: 100 € Verkauf, 5 € Käufer-Versand, 10 % Gebühr, 4 € Porto. Der Käufer zahlt
    // 105 €, die Plattform behält 10,50 €, das Porto kostet 4 € — beim Verkäufer bleiben
    // 90,50 €. Die alte Formel sagte 85,50 €.
    //
    // Das ist Fund A3 aus plan/funde-vollaudit-2026-09-09.md an seiner Wurzel. Der Fix vom
    // 2026-09-09 traf nur Dashboard._getYearStats(); diese Hilfsfunktion blieb stehen und
    // speist weiterhin js/buchungen.js (Nettoerlös-Vorschau im Verkaufsformular),
    // js/dashboard.js und fünf Stellen in js/statistiken.js. js/euer.js zählt
    // `verkaufspreis + versandkostenKaeufer` seit jeher zur Einnahme — jetzt stimmen beide
    // überein.
    calculateNetRevenue(verkaufspreis, versandkostenKaeufer, plattformgebuehrProzent, versandkostenVerkaufer) {
        const vk = parseFloat(verkaufspreis) || 0;
        const vkKaeufer = parseFloat(versandkostenKaeufer) || 0;
        const gebProzent = parseFloat(plattformgebuehrProzent) || 0;
        const vkVerkaufer = parseFloat(versandkostenVerkaufer) || 0;
        const plattformGebuehr = (vk + vkKaeufer) * (gebProzent / 100);
        return vk + vkKaeufer - plattformGebuehr - vkVerkaufer;
    },

    // Verkaufsland eines Verkaufs (sale.land, ISO-3166-Code). Steuerlich ausgewertet in
    // js/oss.js (EU: §3c-Schwelle/OSS) und js/ustvoranmeldung.js (Nicht-EU: Ausfuhr Kz. 43,
    // nur mit sale.ausfuhrnachweis). Deutschland zuerst, dann EU, dann Nicht-EU.
    VERKAUFSLAENDER: ['DE', 'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'GR', 'HU', 'IE', 'IT',
        'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'CH', 'GB', 'NO', 'US'],

    landName(code) {
        if (!code) return 'Ohne Angabe';
        try { return new Intl.DisplayNames(['de'], { type: 'region' }).of(code) || code; }
        catch (e) { return code; }
    },

    landOptionsHtml(selected) {
        const eu = this.VERKAUFSLAENDER.slice(1, 27).sort((a, b) => this.landName(a).localeCompare(this.landName(b), 'de'));
        const opt = c => `<option value="${c}" ${c === selected ? 'selected' : ''}>${this.escapeHtml(this.landName(c))}</option>`;
        return `<option value="">— keine Angabe —</option>${opt('DE')}`
            + `<optgroup label="EU">${eu.map(opt).join('')}</optgroup>`
            + `<optgroup label="Nicht-EU">${this.VERKAUFSLAENDER.slice(27).map(opt).join('')}</optgroup>`;
    },

    // Drittland = weder Deutschland noch EU-Mitglied (Index 0..26 der Liste)
    istDrittland(code) {
        return !!code && this.VERKAUFSLAENDER.indexOf(code) >= 27;
    },

    // Land-Auswahl + "Ausfuhrnachweis"-Häkchen (nur bei Drittland sichtbar) für Verkaufsdialoge.
    // IDs: <prefix>_land, <prefix>_land_ausfuhr; lesen über readLandField(prefix).
    landFieldHtml(prefix, land, ausfuhrnachweis, selectStyle, disabled) {
        const id = prefix + '_land';
        const dis = disabled ? ' disabled' : '';
        return `<select class="form-select" id="${id}" data-action-change="u-land-change"${selectStyle ? ` style="${selectStyle}"` : ''}${dis}>${this.landOptionsHtml(land || '')}</select>
            <label id="${id}_ausfuhrWrap" style="${this.istDrittland(land) ? 'display:flex' : 'display:none'};gap:6px;align-items:flex-start;margin-top:6px;font-size:12px;font-weight:400;">
                <input type="checkbox" id="${id}_ausfuhr" ${ausfuhrnachweis ? 'checked' : ''}${dis} style="margin-top:2px;">
                <span>Ausfuhrnachweis liegt vor (z.&nbsp;B. Zoll-/Versandbeleg) — nur dann steuerfrei (§&nbsp;4 Nr.&nbsp;1a, §&nbsp;6 UStG)</span>
            </label>`;
    },

    readLandField(prefix) {
        const sel = document.getElementById(prefix + '_land');
        const cb = document.getElementById(prefix + '_land_ausfuhr');
        const land = sel ? sel.value : '';
        return { land, ausfuhrnachweis: this.istDrittland(land) && !!(cb && cb.checked) };
    },

    getMonthName(monthIndex) {
        const months = ['Januar', 'Februar', 'M\u00e4rz', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
        return months[monthIndex];
    },

    getMonthShort(monthIndex) {
        const months = ['Jan', 'Feb', 'M\u00e4r', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
        return months[monthIndex];
    },

    isInPeriod(dateStr, startDate, endDate) {
        const d = this.parseLocalDate(dateStr);
        // Ungültiges/leeres Datum: NaN-Vergleiche sind immer false → wäre sonst in JEDER Periode enthalten
        if (isNaN(d)) return false;
        if (startDate && d < this.parseLocalDate(startDate)) return false;
        if (endDate && d > this.parseLocalDate(endDate)) return false;
        return true;
    },

    isCurrentYear(dateStr) {
        const d = this.parseLocalDate(dateStr);
        return !isNaN(d) && d.getFullYear() === new Date().getFullYear();
    },

    escapeHtml(str) {
        if (!str) return '';
        // Escaped auch Quotes — sicher für Attribut-Kontexte (value="…", title="…")
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    safeImageDataUrl(url) {
        if (typeof url !== 'string') return '';
        const s = url.trim();
        if (!/^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/i.test(s)) return '';
        return s;
    },

    // Logo-Upload-Sanitizer: prüft Magic Bytes statt dem client-seitig spoofbaren
    // declared MIME-Type, und entschärft SVGs (Script/Event-Handler/javascript:-URIs
    // strippen), bevor sie als data:-URL im Logo-Feld landen.
    // Beleg-Fotos kommen als Handyaufnahmen mit 3000-4000 px Kantenlaenge herein. Als
    // Data-URL waechst so ein Bild um rund ein Drittel und landet dann im Datenbestand,
    // den der Cloud-Sync bei JEDER Aenderung komplett verschluesselt und hochlaedt
    // (kein Delta-Sync, siehe plan/02-ENTSCHEIDUNGEN.md). Zehn ungeschrumpfte Belege
    // vervielfachen die Uebertragung. Zum Lesen eines Bons reichen 1600 px bei weitem.
    //
    // Reine Rechnung, ohne DOM — deshalb in test/test-bild-verkleinern.js pruefbar.
    _bildZielMasse(breite, hoehe, maxKante) {
        const max = maxKante || this.BILD_MAX_KANTE;
        const groesste = Math.max(breite, hoehe);
        if (!(groesste > max) || !(breite > 0) || !(hoehe > 0)) return { breite, hoehe, verkleinert: false };
        const faktor = max / groesste;
        return {
            breite:      Math.max(1, Math.round(breite * faktor)),
            hoehe:       Math.max(1, Math.round(hoehe  * faktor)),
            verkleinert: true
        };
    },

    BILD_MAX_KANTE: 1600,
    BILD_JPEG_QUALITAET: 0.82,

    // Zeichnet das Bild auf ein verkleinertes Canvas. PNG bleibt PNG (Logos koennen
    // Transparenz tragen, JPEG wuerde sie schwarz fuellen), alles andere wird JPEG.
    _verkleinereBild(dataUrl, mimeTyp) {
        return new Promise((resolve, reject) => {
            if (typeof document === 'undefined' || typeof Image === 'undefined') { reject(new Error('kein DOM')); return; }
            const img = new Image();
            img.onerror = () => reject(new Error('Bild nicht lesbar'));
            img.onload = () => {
                try {
                    const ziel = this._bildZielMasse(img.naturalWidth, img.naturalHeight);
                    if (!ziel.verkleinert) { resolve(dataUrl); return; }
                    const cv = document.createElement('canvas');
                    cv.width  = ziel.breite;
                    cv.height = ziel.hoehe;
                    const ctx = cv.getContext('2d');
                    if (!ctx) { resolve(dataUrl); return; }
                    ctx.drawImage(img, 0, 0, ziel.breite, ziel.hoehe);
                    const istPng = mimeTyp === 'image/png';
                    const klein  = istPng ? cv.toDataURL('image/png')
                                          : cv.toDataURL('image/jpeg', this.BILD_JPEG_QUALITAET);
                    // Nur uebernehmen, wenn es wirklich kleiner ist — bei einem PNG-Screenshot
                    // kann die Neucodierung groesser ausfallen als das Original.
                    resolve(klein.length < dataUrl.length ? klein : dataUrl);
                } catch (e) { reject(e); }
            };
            img.src = dataUrl;
        });
    },

    sanitizeImageFile(file) {
        return new Promise((resolve, reject) => {
            const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '');
            if (isSvg) {
                const reader = new FileReader();
                reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
                reader.onload = () => {
                    let text = String(reader.result || '');
                    if (!/^\s*(<\?xml[^>]*>\s*)?(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(text)) {
                        reject(new Error('Keine gültige SVG-Datei.'));
                        return;
                    }
                    text = text
                        .replace(/<script[\s\S]*?<\/script>/gi, '')
                        .replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
                        .replace(/\son\w+\s*=\s*'[^']*'/gi, '')
                        .replace(/\son\w+\s*=\s*[^\s>]+/gi, '')
                        .replace(/(xlink:href|href)\s*=\s*["']\s*javascript:[^"']*["']/gi, '$1="#"')
                        .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
                    resolve('data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))));
                };
                reader.readAsText(file);
                return;
            }

            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
            reader.onload = () => {
                const bytes = new Uint8Array(reader.result);
                const hex = Array.from(bytes.slice(0, 4)).map(b => b.toString(16).padStart(2, '0')).join('');
                const isPng  = hex === '89504e47';
                const isJpeg = hex.startsWith('ffd8ff');
                const isGif  = hex.startsWith('47494638');
                if (!isPng && !isJpeg && !isGif) {
                    reject(new Error('Dateityp nicht erkannt — nur PNG, JPEG, GIF oder SVG erlaubt.'));
                    return;
                }
                const blob = new Blob([bytes], { type: file.type });
                const r2 = new FileReader();
                r2.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
                r2.onload = () => {
                    // GIF unveraendert durchreichen: ein Canvas-Umweg wuerde die Animation
                    // auf das erste Einzelbild reduzieren.
                    if (isGif) { resolve(r2.result); return; }
                    this._verkleinereBild(r2.result, file.type)
                        .then(resolve)
                        .catch(() => resolve(r2.result));   // im Zweifel das Original, nie ein Fehler
                };
                r2.readAsDataURL(blob);
            };
            reader.readAsArrayBuffer(file);
        });
    },

    downloadFile(content, filename, type = 'text/plain') {
        const blob = new Blob([content], { type });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    },

    // CSV als Zeichenkette — gebraucht ueberall dort, wo die Datei NICHT sofort in den
    // Download-Ordner soll, sondern in ein Archiv (Z3-Export, DATEV-Belegpaket).
    // downloadCSV() ruft dasselbe auf, damit Quotierung und BOM nur an einer Stelle stehen.
    buildCSV(rows) {
        const BOM = '\uFEFF';
        return BOM + rows.map(row => row.map(cell => {
            let str = String(cell == null ? '' : cell);
            // CSV-/Formel-Injection: Excel/Sheets interpretieren Zellen, die mit =, +, -
            // oder @ beginnen, als Formel (z.B. via importiertem SEPA-Verwendungszweck).
            // F\u00FChrendes Apostroph erzwingt Text-Interpretation.
            if (/^[=+\-@]/.test(str)) str = "'" + str;
            return str.includes(';') || str.includes(',') || str.includes('"') || str.includes('\n')
                ? '"' + str.replace(/"/g, '""') + '"'
                : str;
        }).join(';')).join('\n');
    },

    downloadCSV(rows, filename) {
        this.downloadFile(this.buildCSV(rows), filename, 'text/csv;charset=utf-8');
    },

    /** Uint8Array als Datei ausliefern — fuer die ZIP-Archive aus js/zip.js. */
    downloadBytes(bytes, filename, type = 'application/octet-stream') {
        const blob = new Blob([bytes], { type });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    },

    // CSV nach RFC 4180: Zeilenumbruch (LF oder CRLF) innerhalb von Anführungszeichen gehört
    // zum Feld, "" ist ein escaptes Anführungszeichen. Trenner ';' wenn die Kopfzeile eins
    // enthält, sonst ','. Felder werden getrimmt, leere Zeilen (auch nur Leerzeichen) fallen weg.
    // Jede Zeile trägt in .zeile ihre Startzeile in der Datei (1-basiert, mehrzeilige Felder
    // mitgezählt), damit Import-Fehlermeldungen auf die richtige Dateizeile zeigen.
    parseCSV(text) {
        const kopf = (text.split(/\r?\n/).find(l => l.trim()) || '');
        const sep = kopf.includes(';') ? ';' : ',';
        const rows = [];
        let row = [], current = '', inQuotes = false, hatInhalt = false, nr = 1, startNr = 1;
        const zeileEnde = () => {
            row.push(current.trim());
            row.zeile = startNr;
            if (hatInhalt) rows.push(row);
            row = []; current = ''; hatInhalt = false;
        };
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (inQuotes) {
                if (ch === '"' && text[i + 1] === '"') { current += '"'; i++; }
                else if (ch === '"') inQuotes = false;
                else {
                    current += ch;
                    if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) nr++;
                }
            } else if (ch === '"') { inQuotes = true; hatInhalt = true; }
            else if (ch === sep) { row.push(current.trim()); current = ''; hatInhalt = true; }
            else if (ch === '\n' || ch === '\r') {
                if (ch === '\r' && text[i + 1] === '\n') i++;
                zeileEnde();
                startNr = ++nr;
            } else {
                current += ch;
                if (ch.trim()) hatInhalt = true;
            }
        }
        zeileEnde();
        return rows;
    },

    // ── aria-live region for screen readers (WCAG 4.1.3) ───────────────────
    _ensureAriaLive() {
        if (this._ariaLive) return;
        const el = document.createElement('div');
        el.id = 'toast-aria-live';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        el.setAttribute('aria-atomic', 'true');
        el.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;';
        document.body.appendChild(el);
        this._ariaLive = el;
    },

    // Fehler → Satz für den Nutzer. Eigene `throw new Error('…')` sind deutsch und bleiben;
    // Browser-Fehler (DOMException, JSON-Parse, Netzwerk) bringen englischen Technik-Text mit
    // und werden übersetzt. Programmierfehler (TypeError u. ä.) zeigen nur den Ersatztext.
    errorText(err, fallback) {
        if (!err) return fallback;
        if (typeof err === 'string') return err;
        if (err.userMessage) return err.userMessage;
        const browser = {
            AbortError:         'Der Vorgang wurde abgebrochen.',
            NotAllowedError:    'Der Browser hat den Zugriff nicht erlaubt. Bitte die Berechtigung erteilen und erneut versuchen.',
            SecurityError:      'Der Browser hat den Zugriff aus Sicherheitsgründen blockiert. Bitte in einem normalen (nicht privaten) Fenster erneut versuchen.',
            QuotaExceededError: 'Der Speicher im Browser ist voll. Bitte ein Backup exportieren und unter Einstellungen alte Fotos entfernen.',
            NotFoundError:      'Die Datei oder der Ordner wurde nicht gefunden. Bitte erneut auswählen.',
            NotReadableError:   'Die Datei konnte nicht gelesen werden. Bitte erneut auswählen.',
            OperationError:     'Entschlüsseln fehlgeschlagen: Passwort falsch oder Datei beschädigt.',
            SyntaxError:        'Die Datei hat kein gültiges Format. Bitte eine von Stackr erstellte Datei wählen.'
        };
        if (browser[err.name]) return browser[err.name];
        if (err.name === 'TypeError' && /fetch|network|load failed/i.test(err.message || '')) {
            return 'Keine Verbindung zum Server. Bitte die Internetverbindung prüfen und erneut versuchen.';
        }
        if (err.name === 'Error' && err.message) return err.message;
        return fallback;
    },

    showToast(message, type = 'success') {
        // Emoji-Präfixe/-Suffixe strippen — der Toast-Typ (Farbe) trägt die Semantik bereits
        message = String(message)
            .replace(/^[\s️\p{Extended_Pictographic}]+/u, '')
            .replace(/[\s️\p{Extended_Pictographic}]+$/u, '');

        // Announce to screen readers
        this._ensureAriaLive();
        this._ariaLive.textContent = '';
        setTimeout(() => { this._ariaLive.textContent = message; }, 50);

        if (typeof Notyf !== 'undefined') {
            if (!this._notyf) {
                this._notyf = new Notyf({
                    duration: 3000,
                    position: { x: 'right', y: 'top' },
                    types: [
                        { type: 'success', background: '#10b981', dismissible: false },
                        { type: 'error',   background: '#ef4444', dismissible: true  },
                        { type: 'warning', background: '#f59e0b', dismissible: false },
                        { type: 'info',    background: '#3b82f6', dismissible: false }
                    ]
                });
            }
            if      (type === 'success') this._notyf.success(message);
            else if (type === 'error')   this._notyf.error(message);
            else                         this._notyf.open({ type: type, message });
            return;
        }
        // Fallback wenn Notyf nicht geladen
        let stack = document.getElementById('toast-stack');
        if (!stack) {
            stack = document.createElement('div');
            stack.id = 'toast-stack';
            document.body.appendChild(stack);
        }
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.textContent = message;
        stack.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('show'));
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    },

    // ── Globaler Date-Input-Konverter ──────────────────────────────────────
    // Konvertiert alle type="date" Inputs zu smarten Text-Inputs (TT.MM.JJJJ)
    // Das versteckte type="date" Input behält die ID → bestehender Save-Code unverändert
    _convertDateInput(input) {
        if (!input || input.type !== 'date' || input.dataset.smartConverted) return;
        input.dataset.smartConverted = '1';

        const origId    = input.id;
        const origValue = input.value; // ISO: YYYY-MM-DD

        // Flatpickr-Integration: Calendar-Popup mit deutscher Lokalisierung
        if (typeof flatpickr !== 'undefined') {
            flatpickr(input, {
                locale: (flatpickr.l10ns && flatpickr.l10ns.de) ? 'de' : 'default',
                dateFormat: 'Y-m-d',   // interner Wert bleibt ISO
                altInput: true,         // sichtbares Feld zeigt TT.MM.JJJJ
                altFormat: 'd.m.Y',
                defaultDate: origValue || null,
                allowInput: true,
                disableMobile: false
            });
            return;
        }
        const origStyle = input.getAttribute('style') || '';
        const origClass = input.className;
        const origRequired = input.required;

        // Verstecktes Input behält die original ID (damit bestehender Code .value liest)
        input.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;tabindex:-1;';
        input.removeAttribute('id'); // temporär ID entfernen

        // Sichtbares Text-Input
        const textEl = document.createElement('input');
        textEl.type        = 'text';
        textEl.className   = origClass + ' date-input-smart';
        textEl.id          = origId;          // Text-Input bekommt die sichtbare ID
        textEl.placeholder = 'TT.MM.JJJJ';
        textEl.maxLength   = 10;
        textEl.autocomplete = 'off';
        textEl.inputMode   = 'numeric';
        textEl.required    = origRequired;
        textEl.setAttribute('style', origStyle);
        textEl.value       = this.isoToDisplay(origValue);

        // Hilfsfunktionen: Text → ISO → hidden input aktualisieren
        const syncHidden = () => {
            const iso = this.parseDateInput(textEl.value);
            if (iso) input.value = iso;
        };

        textEl.addEventListener('input', () => {
            this._autoFormatDate(textEl);
            syncHidden();
        });
        textEl.addEventListener('blur', () => {
            this._finishDate(textEl);
            syncHidden();
        });

        // Text-Input direkt VOR dem hidden Input einfügen
        input.parentNode.insertBefore(textEl, input);

        // hidden input bekommt keine sichtbare ID mehr — Code soll textEl lesen
        // ABER: Für Kompatibilität mit altem Code der getElementById(origId) nutzt:
        // textEl hat jetzt die ID — Utils.getDateInputValue(id) liest textEl.value → parst
    },

    // Scannt einen Container und konvertiert alle date inputs darin
    initSmartDates(root) {
        (root || document).querySelectorAll('input[type="date"]:not([data-smart-converted])').forEach(el => {
            this._convertDateInput(el);
        });
    },

    // Startet den globalen MutationObserver (einmalig beim App-Start aufrufen)
    startDateObserver() {
        if (this._dateObserver) return; // bereits gestartet
        const convert = (node) => {
            if (node.nodeType !== 1) return;
            if (node.tagName === 'INPUT' && node.type === 'date') this._convertDateInput(node);
            if (node.querySelectorAll) node.querySelectorAll('input[type="date"]:not([data-smart-converted])').forEach(el => this._convertDateInput(el));
        };
        this._dateObserver = new MutationObserver(mutations => {
            mutations.forEach(m => m.addedNodes.forEach(convert));
        });
        this._dateObserver.observe(document.body, { childList: true, subtree: true });
        // Bestehende konvertieren
        this.initSmartDates(document);
    },

    // ── Sortierbare Tabellenköpfe ─────────────────────────────────────────────
    // Der Mechanismus war bis 2026-08-14 nur ad-hoc in js/buchungen.js gebaut; das CSS dazu
    // (th.sorted-asc ▲ / th.sorted-desc ▼) ist seit je global in css/style.css. Hier einmal
    // generisch, damit weitere Tabellen ihn benutzen statt ihn zu kopieren.
    // `state` ist ein einfaches { col, dir }-Objekt, das der Aufrufer selbst hält (und bei
    // Bedarf persistiert).

    // CSS-Klassensuffix für den <th> der angegebenen Spalte.
    sortIcon(state, col) {
        if (!state || state.col !== col) return '';
        return state.dir === 'asc' ? ' sorted-asc' : ' sorted-desc';
    },

    // Klick auf denselben Kopf dreht die Richtung, ein neuer Kopf startet aufsteigend.
    toggleSort(state, col) {
        if (state.col === col) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
        else { state.col = col; state.dir = 'asc'; }
        return state;
    },

    // Vergleicher: Zahlen numerisch, alles Übrige als String (locale-aware, Groß/Klein egal).
    // getValue(item, col) ist optional — ohne sie wird item[col] gelesen.
    sortComparator(state, getValue) {
        const get = getValue || ((item, col) => item[col]);
        return (a, b) => {
            let va = get(a, state.col), vb = get(b, state.col);
            if (typeof va === 'number' || typeof vb === 'number') {
                const na = Number(va) || 0, nb = Number(vb) || 0;
                return state.dir === 'asc' ? na - nb : nb - na;
            }
            va = String(va == null ? '' : va).toLowerCase();
            vb = String(vb == null ? '' : vb).toLowerCase();
            return state.dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
        };
    },

    // Verdrahtet alle th[data-sort] unterhalb von root; onChange rendert die Tabelle neu.
    bindSortableHeaders(root, state, onChange) {
        (root || document).querySelectorAll('th[data-sort]').forEach(th => {
            th.style.cursor = 'pointer';
            th.addEventListener('click', () => {
                Utils.toggleSort(state, th.dataset.sort);
                if (onChange) onChange(state);
            });
        });
    },

    // ── A11y: verwaiste Formular-Labels nachträglich verknüpfen (WCAG 1.3.1 / 4.1.2) ──
    // Die App rendert durchgehend `<label class="form-label">Text</label><input id="x">`
    // ohne `for=`. Ohne Verknüpfung liest ein Screenreader das Feld unbenannt vor und der
    // Klick aufs Label fokussiert nichts. Statt ~1000 Render-Stellen einzeln anzufassen
    // wird die Verknüpfung zur Laufzeit nachgezogen.
    // ponytail: nimmt das erste Formularelement, das dem Label im DOM folgt (max. 4
    // Geschwister weit, stoppt am nächsten Label). Verschachtelte Sonderfälle, in denen
    // Label und Feld in getrennten Wrappern liegen, bleiben ungelabelt — dort direkt ein
    // `aria-label` am Feld setzen.
    _a11ySeq: 0,
    linkOrphanLabels(root) {
        const FIELD = 'input:not([type="hidden"]),select,textarea';
        (root || document).querySelectorAll('label:not([for])').forEach(lab => {
            if (lab.querySelector(FIELD)) return; // Label umschließt das Feld bereits
            let node = lab.nextElementSibling, field = null, hops = 0;
            while (node && hops++ < 4) {
                if (node.tagName === 'LABEL') break;
                field = node.matches(FIELD) ? node : node.querySelector(FIELD);
                if (field) break;
                node = node.nextElementSibling;
            }
            if (!field || field.closest('label')) return;
            if (field.getAttribute('aria-label') || field.getAttribute('aria-labelledby')) return;
            if (field.labels && field.labels.length) return; // schon anderweitig verknüpft
            if (!field.id) field.id = 'a11y-f' + (++Utils._a11ySeq);
            lab.setAttribute('for', field.id);
        });
    },

    // Einmalig beim App-Start: bestehende Labels verknüpfen + neu gerenderte nachziehen.
    startLabelObserver() {
        if (this._labelObserver) return;
        this._labelObserver = new MutationObserver(() => {
            clearTimeout(this._labelTimer);
            this._labelTimer = setTimeout(() => this.linkOrphanLabels(document), 60);
        });
        this._labelObserver.observe(document.body, { childList: true, subtree: true });
        this.linkOrphanLabels(document);
    }
};

// A11y-Label-Verknüpfung automatisch starten (alle 4 App-Seiten laden utils.js).
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => Utils.startLabelObserver());
    } else {
        Utils.startLabelObserver();
    }
}

// ── data-action-Registrierung (CSP: keine Inline-Handler) ──
if (window.Actions) Actions.register({
    'u-date-fmt':    function (e, el) { Utils._autoFormatDate(el); },
    'u-date-finish': function (e, el) { Utils._finishDate(el); },
    'u-land-change': function (e, el) {
        const wrap = document.getElementById(el.id + '_ausfuhrWrap');
        if (wrap) wrap.style.display = Utils.istDrittland(el.value) ? 'flex' : 'none';
    }
});
