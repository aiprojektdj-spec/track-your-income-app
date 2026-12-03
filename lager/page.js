// Lager-Seiten-Logik (ehem. Inline-Script in lager/index.html — CSP script-src-elem 'self')

// ── Minimaler App-Shim ────────────────────────────────────────────────────
const App = {
    currentPage: 'lager',
    _modalTrigger: null,

    navigate(page) {
        // 'lager' = an Ort und Stelle neu zeichnen (ServerStore nach Änderungen eines anderen Geräts)
        if (page === 'lager') {
            renderPage();
            if (LagerPage._currentTab === 'buchungen') LagerPage.renderBuchungen();
            return;
        }
        window.location.href = '../app.html?page=' + encodeURIComponent(page);
    },

    _modalFocusables(modal) {
        return Array.from(modal.querySelectorAll('button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'))
            .filter(el => el.offsetParent !== null || el === document.activeElement);
    },

    showModal(title, bodyHtml, footerHtml) {
        if (!document.getElementById('modalOverlay').classList.contains('active')) {
            this._modalTrigger = document.activeElement;
        }
        const modal = document.getElementById('modal');
        modal.innerHTML = `
            <div class="modal-header">
                <h3 id="modalTitle">${title}</h3>
                <button class="modal-close" data-action="close-modal" aria-label="Schließen">&times;</button>
            </div>
            <div class="modal-body">${bodyHtml}</div>
            ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
        `;
        document.getElementById('modalOverlay').classList.add('active');
        const focusables = this._modalFocusables(modal);
        if (focusables.length) focusables[0].focus();
    },

    closeModal() {
        document.getElementById('modalOverlay').classList.remove('active');
        document.getElementById('modal').innerHTML = '';
        if (this._modalTrigger && typeof this._modalTrigger.focus === 'function') {
            this._modalTrigger.focus();
        }
        this._modalTrigger = null;
    }
};

// Modal schließen bei Klick auf Overlay / Escape + Focus-Trap (WCAG 2.4.3 / 2.1.2)
document.getElementById('modalOverlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) App.closeModal();
});
document.addEventListener('keydown', e => {
    const overlay = document.getElementById('modalOverlay');
    if (!overlay || !overlay.classList.contains('active')) return;
    if (e.key === 'Tab') {
        const focusables = App._modalFocusables(document.getElementById('modal'));
        if (!focusables.length) return;
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    } else if (e.key === 'Escape') {
        App.closeModal();
    }
});

// ── Sidebar-Collapse (Legacy — Button ist hidden, kein Effekt nötig) ──────
// sidebarCollapseBtn ist display:none; Toggle läuft über sidebarToggleBtn

// ── Theme: zentral in js/theme.js (System/Hell/Dunkel) ────────────────────
// Beim Umschalten neu zeichnen — Inline-Farben im Markup lesen die
// CSS-Variablen nicht nach.
window.addEventListener('themechange', () => {
    if (typeof renderPage === 'function') renderPage();
});

// Änderungen aus anderen Tabs sofort übernehmen (nur Lager-Sync, kein Theme)
window.addEventListener('storage', e => {
    if (e.key === '_oyi_lsmirror_ts' && Store._mainIdbReady && Store._mainIdb) {
        Store._loadCacheFromMainIDB().then(() => {
            if (typeof renderPage === 'function') renderPage();
        });
    }
});

// ── Buchungen-Umschaltung ─────────────────────────────────────────────────
const LagerPage = {
    _currentTab: 'lager',
    _buchSelected: new Set(),
    _buchSearchTerm: '',
    _buchPage: 1,
    _buchPageSize: 50,

    switchTab(tab) {
        this._currentTab = tab;
        document.getElementById('lagerTabContent').style.display    = tab === 'lager'     ? '' : 'none';
        document.getElementById('buchungenTabContent').style.display = tab === 'buchungen' ? '' : 'none';

        // Sidebar Aktiv-State synchronisieren
        const sbBuchungen = document.getElementById('sidebarBuchungen');
        const sbNeuArtikel = document.getElementById('sidebarNeuArtikel');
        if (sbBuchungen)  sbBuchungen.classList.toggle('active', tab === 'buchungen');
        if (sbNeuArtikel) sbNeuArtikel.classList.toggle('active', tab === 'lager');
        // Schnellfilter-Aktiv-Zustand zurücksetzen wenn Buchungen aktiv ist
        if (tab === 'buchungen') {
            document.querySelectorAll('[data-quick-filter]').forEach(el => el.classList.remove('active'));
        }

        if (tab === 'buchungen') {
            this.renderBuchungen();
        }
    },

    // Öffnet Buchungen-Ansicht und wählt Artikel vor
    switchToBuchungen(ids) {
        this._buchSelected = new Set(ids || []);
        this.switchTab('buchungen');
    },

    // ── Buchungen-Ansicht rendern ─────────────────────────────────────────
    renderBuchungen() {
        const el = document.getElementById('buchungenContent');
        if (!el) return;

        const allPurchases = Store.getPurchases();
        const available    = allPurchases.filter(p => p.status === 'verfuegbar' && !p.storniert);

        // Suchfilter
        const term = this._buchSearchTerm.toLowerCase();
        const filtered = term
            ? available.filter(p =>
                (p.marke||'').toLowerCase().includes(term) ||
                (p.artikeltyp||'').toLowerCase().includes(term) ||
                (p.beschreibung||'').toLowerCase().includes(term) ||
                (p.artikelNr||'').toLowerCase().includes(term) ||
                (p.groesse||'').toLowerCase().includes(term)
              )
            : available;

        const today     = new Date().toLocaleDateString('sv-SE');
        const platforms = Store.getPlatforms();
        const lastPlat  = localStorage.getItem('lager_last_platform') || 'Vinted';
        const platOpts  = platforms.filter(p => p !== 'Sonstiges')
            .map(p => `<option value="${Utils.escapeHtml(p)}" ${p === lastPlat ? 'selected' : ''}>${Utils.escapeHtml(p)}</option>`)
            .join('');

        const selectedCount = this._buchSelected.size;
        const totalEK = available.filter(p => this._buchSelected.has(p.id))
            .reduce((s, p) => s + (parseFloat(p.einkaufspreis)||0), 0);
        this._buchTotalEK = totalEK;

        // Pagination
        const filteredCount = filtered.length;
        const totalPages    = Math.max(1, Math.ceil(filteredCount / this._buchPageSize));
        if (this._buchPage > totalPages) this._buchPage = totalPages;
        if (this._buchPage < 1)          this._buchPage = 1;
        const startIdx  = (this._buchPage - 1) * this._buchPageSize;
        const pageItems = filtered.slice(startIdx, startIdx + this._buchPageSize);

        // Artikel-Zeilen (nur die aktuelle Seite)
        const rows = pageItems.map(p => {
            const checked = this._buchSelected.has(p.id);
            return `
            <tr class="buch-artikel-row${checked ? ' buch-row-selected' : ''}" data-buch-id="${p.id}" style="cursor:pointer;">
                <td style="width:32px;text-align:center;padding:6px 8px;">
                    <input type="checkbox" class="buch-cb" data-id="${p.id}" ${checked ? 'checked' : ''}
                           style="width:16px;height:16px;cursor:pointer;accent-color:var(--accent);"
                           data-action="stop">
                </td>
                ${p.foto ? `<td style="width:40px;padding:4px;"><img src="${p.foto}" alt="" style="width:34px;height:34px;object-fit:cover;border-radius:4px;vertical-align:middle;"></td>`
                          : `<td style="width:40px;text-align:center;color:var(--text-muted);font-size:18px;"><i class="ti ti-package" aria-hidden="true"></i></td>`}
                <td style="padding:6px 8px;font-family:monospace;font-size:11px;white-space:nowrap;color:var(--text-muted);">${Utils.escapeHtml(p.artikelNr||'—')}</td>
                <td style="padding:6px 8px;font-size:13px;font-weight:600;">${Utils.escapeHtml((p.marke||'—')+' '+(p.artikeltyp||''))}</td>
                <td style="padding:6px 8px;font-size:12px;color:var(--text-secondary);">${Utils.escapeHtml(p.groesse||'—')}</td>
                <td style="padding:6px 8px;font-size:13px;font-weight:700;text-align:right;white-space:nowrap;">${Utils.formatCurrency(p.einkaufspreis)}</td>
                <td style="padding:6px 8px;font-size:11px;color:var(--text-muted);white-space:nowrap;">${Utils.formatDate(p.datum)}</td>
            </tr>`;
        }).join('');

        el.innerHTML = `
        <div style="display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap;">

            <!-- Linke Spalte: Artikel wählen -->
            <div style="flex:1;min-width:300px;">
                <div class="card" style="padding:0;overflow:hidden;">
                    <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                        <span style="font-weight:700;font-size:14px;">Verfügbare Artikel</span>
                        <span style="font-size:12px;color:var(--text-muted);">(${available.length})</span>
                        <div style="margin-left:auto;display:flex;gap:8px;align-items:center;">
                            <input type="text" class="form-input" id="buchSearch"
                                   placeholder="Suchen …" value="${Utils.escapeHtml(this._buchSearchTerm)}"
                                   style="width:160px;font-size:13px;padding:5px 10px;">
                            <button class="btn btn-small" id="buchDeselectBtn"
                                    style="white-space:nowrap;${selectedCount === 0 ? 'display:none;' : ''}">✕ Abwählen</button>
                        </div>
                    </div>

                    <!-- Auswahl-Infobar (nur sichtbar wenn Artikel gewählt) -->
                    <div id="buchSelectionInfo"
                         style="padding:8px 16px;background:rgba(16,185,129,.08);border-bottom:1px solid var(--border);display:flex;align-items:center;gap:12px;font-size:13px;flex-wrap:wrap;${selectedCount === 0 ? 'display:none;' : ''}">
                        <span style="font-weight:600;color:var(--accent);" id="buchSelCount">${selectedCount} Artikel ausgewählt</span>
                        <span style="color:var(--text-secondary);">EK: <strong id="buchSelEK" style="color:var(--danger);">${Utils.formatCurrency(totalEK)}</strong></span>
                        <span style="color:var(--text-secondary);">VP: <strong id="buchSelVP" style="color:var(--text-primary);">—</strong></span>
                        <span style="color:var(--text-secondary);">Gewinn: <strong id="buchSelGewinn" style="color:var(--success);">—</strong></span>
                    </div>

                    <div style="max-height:420px;overflow:auto;" id="buchArtikelList">
                        ${filteredCount === 0
                            ? `<div style="padding:40px;text-align:center;color:var(--text-secondary);">Keine verfügbaren Artikel</div>`
                            : `<table style="width:100%;border-collapse:collapse;">
                                <thead style="position:sticky;top:0;background:var(--bg-secondary);z-index:1;">
                                    <tr style="border-bottom:1px solid var(--border);">
                                        <th style="padding:6px 8px;width:32px;">
                                            <input type="checkbox" id="buchSelectAll" title="Alle (auf Seite)"
                                                   style="width:16px;height:16px;accent-color:var(--accent);"
                                                   ${pageItems.length > 0 && pageItems.every(p => this._buchSelected.has(p.id)) ? 'checked' : ''}>
                                        </th>
                                        <th style="width:40px;"></th>
                                        <th style="padding:6px 8px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:left;">Art.-Nr.</th>
                                        <th style="padding:6px 8px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:left;">Artikel</th>
                                        <th style="padding:6px 8px;font-size:11px;color:var(--text-muted);font-weight:600;">Gr.</th>
                                        <th style="padding:6px 8px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:right;">EK</th>
                                        <th style="padding:6px 8px;font-size:11px;color:var(--text-muted);font-weight:600;">Datum</th>
                                    </tr>
                                </thead>
                                <tbody>${rows}</tbody>
                               </table>`
                        }
                    </div>

                    ${filteredCount > this._buchPageSize ? `
                    <div style="padding:8px 16px;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:12px;">
                        <span style="color:var(--text-secondary);">
                            <strong>${startIdx + 1}</strong>–<strong>${Math.min(startIdx + this._buchPageSize, filteredCount)}</strong> von <strong>${filteredCount}</strong>
                        </span>
                        <div style="display:flex;gap:4px;align-items:center;">
                            <button class="btn btn-small" id="buchPagePrev" ${this._buchPage === 1 ? 'disabled' : ''}>‹</button>
                            <span style="padding:0 8px;font-weight:600;">${this._buchPage} / ${totalPages}</span>
                            <button class="btn btn-small" id="buchPageNext" ${this._buchPage === totalPages ? 'disabled' : ''}>›</button>
                        </div>
                    </div>` : ''}
                </div>
            </div>

            <!-- Rechte Spalte: Verkauf-Formular -->
            <div style="width:300px;min-width:240px;flex-shrink:0;position:sticky;top:80px;max-height:calc(100vh - 100px);overflow-y:auto;">
                <div class="card" id="buchFormCard"
                     style="padding:14px;transition:opacity .15s;${selectedCount === 0 ? 'opacity:.45;pointer-events:none;' : ''}">
                    <div style="font-weight:700;font-size:13px;margin-bottom:10px;display:flex;align-items:center;gap:8px;">
                        Verkauf verbuchen
                        <span id="buchFormBadge"
                              style="font-size:11px;background:var(--accent);color:#fff;border-radius:10px;padding:1px 7px;font-weight:600;${selectedCount === 0 ? 'display:none;' : ''}">${selectedCount}</span>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:8px;">

                        <!-- Datum + Plattform (2 Spalten) -->
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                            <div>
                                <label class="form-label" style="font-size:11px;">Datum *</label>
                                <input type="date" class="form-input" id="buch_datum" value="${today}" style="padding:5px 8px;font-size:12px;">
                            </div>
                            <div>
                                <label class="form-label" style="font-size:11px;">Plattform *</label>
                                <select class="form-select" id="buch_plattform" style="padding:5px 8px;font-size:12px;" data-action-change="lgp-plattform">
                                    ${platOpts}
                                    <option value="Sonstiges">Sonstiges</option>
                                </select>
                            </div>
                        </div>

                        <!-- Custom Plattform -->
                        <div id="buch_customPlattformWrap" style="display:none;">
                            <label class="form-label" style="font-size:11px;">Eigene Plattform</label>
                            <input type="text" class="form-input" id="buch_customPlattform" placeholder="Plattform …" style="padding:5px 8px;font-size:12px;">
                        </div>

                        <!-- Verkaufsland (nur Auswertung "Umsatz nach Land") -->
                        <div>
                            <label class="form-label" for="buch_land" style="font-size:11px;">Land des Käufers</label>
                            ${Utils.landFieldHtml('buch', localStorage.getItem('lager_last_land') || '', false, 'padding:5px 8px;font-size:12px;')}
                        </div>

                        <!-- Verkaufspreis (groß) -->
                        <div>
                            <label class="form-label" style="font-size:11px;">Verkaufspreis (€) *</label>
                            <input type="number" step="0.01" min="0" class="form-input" id="buch_preis"
                                   placeholder="0,00" style="font-size:20px;font-weight:700;padding:7px 10px;"
                                   data-action-input="lgp-calc-netto">
                        </div>

                        <!-- Versand Käufer + Gebühr -->
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                            <div>
                                <label class="form-label" style="font-size:11px;">Versand Käufer (€)</label>
                                <input type="number" step="0.01" min="0" class="form-input" id="buch_versandKaeufer"
                                       value="0" style="padding:5px 8px;font-size:12px;" data-action-input="lgp-calc-netto">
                            </div>
                            <div>
                                <label class="form-label" style="font-size:11px;">Gebühr (% oder €)</label>
                                <div style="display:flex;gap:4px;">
                                    <input type="number" step="0.01" min="0" class="form-input" id="buch_gebuehr"
                                           value="0" style="padding:5px 8px;font-size:12px;flex:1;min-width:0;" data-action-input="lgp-calc-netto">
                                    ${LagerImport.gebuehrEinheitHtml('buch_gebuehr', 'lgp-calc-netto', 'padding:5px 4px;font-size:12px;')}
                                </div>
                            </div>
                        </div>

                        <!-- Versand Verkäufer -->
                        <div>
                            <label class="form-label" style="font-size:11px;">Versand Verkäufer (€)</label>
                            <input type="number" step="0.01" min="0" class="form-input" id="buch_versandVk"
                                   value="0" style="padding:5px 8px;font-size:12px;" data-action-input="lgp-calc-netto">
                        </div>

                        <!-- Käufer + Notizen (klappbar) -->
                        <details style="border:1px solid var(--border);border-radius:6px;">
                            <summary style="padding:5px 10px;cursor:pointer;font-size:11px;font-weight:600;color:var(--text-secondary);list-style:none;">
                                ＋ Käufer / Notizen <span style="font-weight:400;color:var(--text-muted);">(optional)</span>
                            </summary>
                            <div style="padding:8px 10px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:7px;">
                                <div>
                                    <label class="form-label" style="font-size:11px;">Käufer / Nutzername</label>
                                    <input type="text" class="form-input" id="buch_kaeufer" placeholder="Optional" style="padding:5px 8px;font-size:12px;">
                                </div>
                                <div>
                                    <label class="form-label" style="font-size:11px;">Notizen</label>
                                    <textarea class="form-textarea" id="buch_notizen" rows="2" placeholder="Optional" style="font-size:12px;padding:5px 8px;"></textarea>
                                </div>
                            </div>
                        </details>

                        <!-- Gewinn-Vorschau -->
                        <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px;padding:10px;font-size:12px;">
                            <div style="font-size:10px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px;">Vorschau</div>
                            <div style="display:grid;grid-template-columns:1fr auto;gap:2px 8px;align-items:baseline;">
                                <span style="color:var(--text-secondary);font-size:11px;">Verkauf + Versand</span>
                                <span id="buch_prev_preis" style="text-align:right;font-size:11px;">—</span>
                                <span style="color:var(--text-secondary);font-size:11px;">− Gebühr</span>
                                <span id="buch_prev_geb" style="text-align:right;font-size:11px;">—</span>
                                <span style="color:var(--text-secondary);font-size:11px;">− Versand VK</span>
                                <span id="buch_prev_vsk" style="text-align:right;font-size:11px;">—</span>
                                <span style="color:var(--text-secondary);font-size:11px;">− EK</span>
                                <span id="buch_prev_ek" style="text-align:right;font-size:11px;color:var(--danger);">− ${Utils.formatCurrency(totalEK)}</span>
                                <span style="font-weight:700;font-size:12px;border-top:1px solid var(--border);padding-top:5px;margin-top:2px;">Gewinn</span>
                                <span id="buch_prev_netto" style="font-weight:700;font-size:16px;text-align:right;border-top:1px solid var(--border);padding-top:5px;margin-top:2px;color:var(--success);">—</span>
                            </div>
                        </div>

                        <button class="btn btn-primary" id="buchSaveBtn"
                                style="width:100%;padding:10px;font-size:14px;font-weight:700;"
                                ${selectedCount === 0 ? 'disabled' : ''}>
                            Verkauf speichern
                        </button>
                        <p id="buchSelHint" style="text-align:center;font-size:12px;color:var(--text-muted);margin:0;${selectedCount > 0 ? 'display:none;' : ''}">← Bitte zuerst Artikel auswählen</p>
                    </div>
                </div>
            </div>

        </div>`;

        // Event-Handler verdrahten
        this._initBuchungenEvents(pageItems, available);
        this._onPlattformChange();
        this._calcNetto();

        // Pagination-Buttons
        const bpp = document.getElementById('buchPagePrev');
        const bpn = document.getElementById('buchPageNext');
        if (bpp) bpp.addEventListener('click', () => { this._buchPage = Math.max(1, this._buchPage - 1); this.renderBuchungen(); });
        if (bpn) bpn.addEventListener('click', () => { this._buchPage++; this.renderBuchungen(); });
    },

    // Inkrementelles UI-Update (kein innerHTML-Ersetzen bei Checkbox-Klick)
    _updateSelectionUI(filtered, available) {
        const selectedCount = this._buchSelected.size;
        const totalEK = available.filter(p => this._buchSelected.has(p.id))
            .reduce((s, p) => s + (parseFloat(p.einkaufspreis)||0), 0);
        this._buchTotalEK = totalEK;

        // Zeilen hervorheben
        document.querySelectorAll('.buch-artikel-row').forEach(row => {
            const id = row.dataset.buchId;
            const sel = this._buchSelected.has(id);
            row.classList.toggle('buch-row-selected', sel);
            const cb = row.querySelector('.buch-cb');
            if (cb) cb.checked = sel;
        });

        // Alle-auswählen Checkbox: prüft nur die sichtbare Seite (filtered = pageItems)
        const selAll = document.getElementById('buchSelectAll');
        if (selAll) selAll.checked = filtered.length > 0 && filtered.every(p => this._buchSelected.has(p.id));

        // Infobar
        const infoBar = document.getElementById('buchSelectionInfo');
        if (infoBar) infoBar.style.display = selectedCount > 0 ? '' : 'none';
        const selCount = document.getElementById('buchSelCount');
        if (selCount) selCount.textContent = `${selectedCount} Artikel ausgewählt`;
        const selEK = document.getElementById('buchSelEK');
        if (selEK) selEK.textContent = Utils.formatCurrency(totalEK);

        // Abwählen-Button
        const desBtn = document.getElementById('buchDeselectBtn');
        if (desBtn) desBtn.style.display = selectedCount > 0 ? '' : 'none';

        // Formular-Karte
        const formCard = document.getElementById('buchFormCard');
        if (formCard) {
            formCard.style.opacity       = selectedCount > 0 ? '1' : '0.45';
            formCard.style.pointerEvents = selectedCount > 0 ? '' : 'none';
        }

        // Badge im Formular-Header
        const badge = document.getElementById('buchFormBadge');
        if (badge) {
            badge.textContent    = selectedCount;
            badge.style.display  = selectedCount > 0 ? '' : 'none';
        }

        // Speichern-Button
        const saveBtn = document.getElementById('buchSaveBtn');
        if (saveBtn) saveBtn.disabled = selectedCount === 0;

        // Hinweis-Text
        const hint = document.getElementById('buchSelHint');
        if (hint) hint.style.display = selectedCount > 0 ? 'none' : '';

        // EK in Gewinn-Vorschau aktualisieren
        const ekSpan = document.getElementById('buch_prev_ek');
        if (ekSpan) ekSpan.textContent = '− ' + Utils.formatCurrency(totalEK);
        this._calcNetto();
    },

    _initBuchungenEvents(filtered, available) {
        // Suche — Klick-Suche (Enter/Escape), kein Live-Filter bei jedem Tastendruck
        const searchEl = document.getElementById('buchSearch');
        if (searchEl) searchEl.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                this._buchSearchTerm = searchEl.value;
                this._buchPage = 1;
                this.renderBuchungen();
            } else if (e.key === 'Escape') {
                searchEl.value = '';
                this._buchSearchTerm = '';
                this._buchPage = 1;
                this.renderBuchungen();
            }
        });

        // Alle auswählen
        const selAll = document.getElementById('buchSelectAll');
        if (selAll) selAll.addEventListener('change', () => {
            filtered.forEach(p => {
                if (selAll.checked) this._buchSelected.add(p.id);
                else this._buchSelected.delete(p.id);
            });
            this._updateSelectionUI(filtered, available);
        });

        // Einzel-Checkboxen — inkrementelles Update (kein Flimmern)
        document.querySelectorAll('.buch-cb').forEach(cb => {
            cb.addEventListener('change', () => {
                if (cb.checked) this._buchSelected.add(cb.dataset.id);
                else this._buchSelected.delete(cb.dataset.id);
                this._updateSelectionUI(filtered, available);
            });
        });

        // Zeilen-Klick = Checkbox toggeln — inkrementelles Update
        document.querySelectorAll('.buch-artikel-row').forEach(row => {
            row.addEventListener('click', e => {
                if (e.target.tagName === 'INPUT') return;
                const id = row.dataset.buchId;
                if (this._buchSelected.has(id)) this._buchSelected.delete(id);
                else this._buchSelected.add(id);
                this._updateSelectionUI(filtered, available);
            });
        });

        // Abwählen-Button
        const desBtn = document.getElementById('buchDeselectBtn');
        if (desBtn) desBtn.addEventListener('click', () => {
            this._buchSelected.clear();
            this._updateSelectionUI(filtered, available);
        });

        // Speichern-Button
        const saveBtn = document.getElementById('buchSaveBtn');
        if (saveBtn) saveBtn.addEventListener('click', () => this._saveBuchung());
    },

    _onPlattformChange() {
        const platSel  = document.getElementById('buch_plattform');
        const custWrap = document.getElementById('buch_customPlattformWrap');
        if (!platSel || !custWrap) return;
        custWrap.style.display = platSel.value === 'Sonstiges' ? '' : 'none';
        // Gebühr NICHT auto-füllen — Nutzer gibt manuell 0 oder eigenen Wert ein
    },

    _buchTotalEK: 0,

    _calcNetto() {
        try {
            const preis   = parseFloat(document.getElementById('buch_preis')?.value)         || 0;
            const vsk     = parseFloat(document.getElementById('buch_versandKaeufer')?.value) || 0;
            const geb     = LagerImport.gebuehrAusFeld('buch_gebuehr', preis, vsk);
            const vskVk   = parseFloat(document.getElementById('buch_versandVk')?.value)      || 0;
            const ek      = this._buchTotalEK || 0;
            const brutto  = preis + vsk;
            const gebBet  = brutto * (geb / 100);
            const netto   = brutto - gebBet - vskVk - ek;
            const fmt     = v => Utils.formatCurrency(v);
            const el      = id => document.getElementById(id);

            // Gewinn-Vorschau (rechte Spalte)
            if (el('buch_prev_preis')) el('buch_prev_preis').textContent = fmt(brutto);
            if (el('buch_prev_geb'))   el('buch_prev_geb').textContent   = '− ' + fmt(gebBet);
            if (el('buch_prev_vsk'))   el('buch_prev_vsk').textContent   = '− ' + fmt(vskVk);
            if (el('buch_prev_netto')) {
                el('buch_prev_netto').textContent = fmt(netto);
                el('buch_prev_netto').style.color = netto >= 0 ? 'var(--success)' : 'var(--danger)';
            }

            // Auswahl-Infobar: VP + Gesamtgewinn live anzeigen
            const vpEl = el('buchSelVP');
            const gwEl = el('buchSelGewinn');
            if (vpEl) vpEl.textContent = preis > 0 ? fmt(preis) : '—';
            if (gwEl) {
                if (preis > 0) {
                    gwEl.textContent = fmt(netto);
                    gwEl.style.color = netto >= 0 ? 'var(--success)' : 'var(--danger)';
                } else {
                    gwEl.textContent = '—';
                    gwEl.style.color = 'var(--success)';
                }
            }
        } catch(e) {}
    },

    _saveBuchung() {
        const ids = [...this._buchSelected];
        if (!ids.length) { Utils.showToast('Bitte Artikel auswählen', 'warning'); return; }

        const datum = Utils.getDateInputValue('buch_datum');
        const preis = parseFloat(document.getElementById('buch_preis').value) || 0;
        if (!datum) { Utils.showToast('Bitte Datum angeben (TT.MM.JJJJ)', 'warning'); return; }
        if (preis <= 0) { Utils.showToast('Bitte Verkaufspreis angeben', 'warning'); document.getElementById('buch_preis').focus(); return; }

        const platSel = document.getElementById('buch_plattform');
        let plattform = platSel.value;
        if (plattform === 'Sonstiges') {
            const custom = (document.getElementById('buch_customPlattform') || {}).value?.trim();
            if (custom) { plattform = custom; Store.addPlatform(custom); }
        } else {
            Store.addPlatform(plattform);
        }
        localStorage.setItem('lager_last_platform', plattform);
        const { land, ausfuhrnachweis } = Utils.readLandField('buch');
        localStorage.setItem('lager_last_land', land);

        const saleData = {
            datum,
            verkaufsplattform:      plattform,
            land,
            ausfuhrnachweis,
            verkaufspreis:          preis,
            versandkostenKaeufer:   parseFloat(document.getElementById('buch_versandKaeufer').value) || 0,
            plattformgebuehrProzent: LagerImport.gebuehrAusFeld('buch_gebuehr', preis, parseFloat(document.getElementById('buch_versandKaeufer').value) || 0),
            versandkostenVerkaufer:  parseFloat(document.getElementById('buch_versandVk').value)     || 0,
            kaeufer:  (document.getElementById('buch_kaeufer') || {}).value?.trim() || '',
            notizen:  document.getElementById('buch_notizen').value.trim()
        };

        const allPurchases = Store.getPurchases();
        const selected = allPurchases.filter(p => ids.includes(p.id));

        if (selected.length === 1) {
            const p = selected[0];
            saleData.purchaseId   = p.id;
            saleData.marke        = p.marke || '';
            saleData.artikeltyp   = p.artikeltyp || '';
            saleData.groesse      = p.groesse || '';
            saleData.beschreibung = p.beschreibung || '';
            Store.saveSale(saleData);
        } else {
            const marken = [...new Set(selected.map(p => p.marke).filter(Boolean))];
            saleData.purchaseIds  = ids;
            saleData.marke        = marken.join(', ');
            saleData.artikeltyp   = `${selected.length} Artikel`;
            saleData.beschreibung = `Paket: ${selected.map(p => [p.marke,p.artikeltyp,p.groesse].filter(Boolean).join(' ')).join(', ')}`;
            Store.saveSaleMulti(saleData);
        }

        Utils.showToast(`Verkauf gespeichert${selected.length > 1 ? ` (${selected.length} Artikel)` : ''}`, 'success');
        this._buchSelected.clear();
        this._buchSearchTerm = '';

        // Zurück zur Lagerübersicht
        this.switchTab('lager');
        renderPage();
    }
};
// Globalen Zugriff für lager.js sicherstellen (const wird sonst nicht auf window gesetzt)
window.LagerPage = LagerPage;

// ── Seite rendern ─────────────────────────────────────────────────────────
function renderPage() {
    const contentEl = document.getElementById('content');
    contentEl.innerHTML = Lager.render();
    Lager.init();
    updateSidebarBadges();
    updateSidebarActiveFilter();
}

// Zähler in Sidebar aktualisieren
function updateSidebarBadges() {
    try {
        const purchases = Store.getPurchases();
        const counts = {};
        purchases.forEach(p => {
            counts[p.status] = (counts[p.status] || 0) + 1;
        });
        ['verfuegbar','reserviert','verkauft'].forEach(s => {
            const el = document.getElementById('badge_' + s);
            if (el) el.textContent = counts[s] ? counts[s] : '';
        });
    } catch(e) {}
}

// Aktiven Sidebar-Filter hervorheben
function updateSidebarActiveFilter() {
    const currentFilter = Lager._filters.status || '';
    document.querySelectorAll('[data-quick-filter]').forEach(el => {
        el.classList.toggle('active', el.dataset.quickFilter === currentFilter);
    });
}

// ── Schnellfilter aus Sidebar ─────────────────────────────────────────────
// Hilfsfunktion: Buchungen-Tab schließen falls offen, dann Aktion ausführen
function ensureLagerTab() {
    if (LagerPage._currentTab === 'buchungen') {
        LagerPage.switchTab('lager');
    }
}

document.querySelectorAll('[data-quick-filter]').forEach(el => {
    el.addEventListener('click', () => {
        ensureLagerTab(); // Buchungen-Tab schließen wenn aktiv
        Lager._filters.status = el.dataset.quickFilter;
        renderPage();
        // Scroll nach oben
        document.getElementById('mainContent').scrollTop = 0;
    });
});

// ── "Neuer Artikel"-Modal ─────────────────────────────────────────────────
function openNeuArtikelModal() {
    const today      = new Date().toLocaleDateString('sv-SE');
    const brands     = Store.getBrands();
    const brandOpts  = brands.map(b => `<option value="${Utils.escapeHtml(b)}">`).join('');
    const quellen    = Store.getEinkaufsquellen();
    const lastQuelle = localStorage.getItem('lager_last_quelle') || '';
    const kategorien = Store.getWarenkategorien();
    const haendlerListe = Store.getHaendler();

    const body = `
        <div style="display:flex;flex-direction:column;gap:11px;">

            <!-- Foto (kompakt, inline) -->
            <div style="display:flex;align-items:center;gap:12px;">
                <!-- Bewusst KEIN tabindex: der Button "Foto wählen" direkt daneben loest
                     dieselbe Aktion aus (data-action="lgp-foto"). Ein zweiter Tab-Stopp fuer
                     dieselbe Funktion waere fuer Tastaturnutzer schlechter, nicht besser.
                     aria-hidden, damit der Screenreader nicht ein nacktes Kamera-Emoji ansagt. -->
                <div id="neuFotoPreviewWrap" aria-hidden="true"
                     style="width:52px;height:52px;background:var(--bg-secondary);border-radius:8px;border:2px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0;cursor:pointer;"
                     data-action="lgp-foto"><i class="ti ti-camera" aria-hidden="true"></i></div>
                <div>
                    <button class="btn btn-small" type="button" data-action="lgp-foto">Foto wählen</button>
                    <div style="font-size:11px;color:var(--text-muted);margin-top:3px;">JPG / PNG · optional</div>
                </div>
                <input type="file" id="neuFotoInput" accept="image/*" style="display:none;">
            </div>

            <!-- Datum + Marke -->
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Datum *</label>
                    <input type="date" class="form-input" id="neu_datum" value="${today}">
                </div>
                <div class="form-group">
                    <label class="form-label">Marke *</label>
                    <input type="text" class="form-input" id="neu_marke" list="neuMarkenList" placeholder="Nike, Adidas …" autocomplete="off">
                    <datalist id="neuMarkenList">${brandOpts}</datalist>
                </div>
            </div>

            <!-- Artikeltyp + Größe -->
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Artikeltyp</label>
                    <select class="form-select" id="neu_artikeltyp">
                        ${['Jacke','Hose','Shirt','Hoodie','Schuhe','Accessoire','Sonstiges'].map(t => `<option>${t}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Größe</label>
                    <input type="text" class="form-input" id="neu_groesse" placeholder="M, L, 42 …">
                </div>
            </div>

            <!-- Beschreibung + Tags (2 Spalten) -->
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Beschreibung</label>
                    <input type="text" class="form-input" id="neu_beschreibung" placeholder="z.B. Colorway, Modellname …">
                </div>
                <div class="form-group">
                    <label class="form-label">Tags <span style="color:var(--text-muted);font-weight:400;">(kommagetrennt)</span></label>
                    <input type="text" class="form-input" id="neu_tags" placeholder="z.B. Vintage, Nike …" autocomplete="off">
                </div>
            </div>

            <!-- Kategorie + Zielgruppe -->
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">Kategorie</label>
                    <select class="form-select" id="neu_kategorie">
                        <option value="">– keine –</option>
                        ${kategorien.map(k => `<option value="${Utils.escapeHtml(k)}">${Utils.escapeHtml(k)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">Zielgruppe</label>
                    <select class="form-select" id="neu_zielgruppe">
                        <option value="">– keine –</option>
                        ${Store.ZIELGRUPPEN.map(z => `<option value="${z}">${z}</option>`).join('')}
                    </select>
                </div>
            </div>

            <!-- Lieferant/Händler -->
            <div class="form-group">
                <label class="form-label">Lieferant/Händler <span style="color:var(--text-muted);font-weight:400;">(optional)</span></label>
                <select class="form-select" id="neu_haendler">
                    <option value="">– keiner –</option>
                    ${haendlerListe.map(h => `<option value="${Utils.escapeHtml(h)}">${Utils.escapeHtml(h)}</option>`).join('')}
                    <option value="Sonstiges">Sonstiges …</option>
                </select>
                <div id="neu_customHaendlerGroup" style="display:none;margin-top:6px;">
                    <input type="text" class="form-input" id="neu_customHaendler" aria-label="Eigener Händler" placeholder="Name eingeben...">
                </div>
            </div>

            ${Lager._farbenFieldHtml('neu')}

            <!-- EK-Preis + Einkaufsquelle -->
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label">EK-Preis (€) *</label>
                    <input type="number" step="0.01" min="0" class="form-input" id="neu_preis"
                           placeholder="0,00" style="font-size:18px;font-weight:700;">
                </div>
                ${EinkaufUst.feldHtml('neu_ustSatz', '', Utils.todayISO())}
                <div class="form-group">
                    <label class="form-label">Einkaufsquelle</label>
                    <select class="form-select" id="neu_quelle">
                        ${quellen.map(q => `<option value="${Utils.escapeHtml(q)}" ${q === lastQuelle ? 'selected' : ''}>${Utils.escapeHtml(q)}</option>`).join('')}
                    </select>
                </div>
            </div>

            <!-- Artikelnummer (optional, sonst automatisch JAHR-NNN) -->
            <div class="form-group">
                <label class="form-label">Artikelnummer <span style="color:var(--text-muted);font-weight:400;">(optional, sonst automatisch)</span></label>
                <input type="text" class="form-input" id="neu_artikelnr" placeholder="z.B. 2026-042" autocomplete="off">
            </div>

            <!-- Differenzbesteuerung §25a UStG -->
            <div class="form-group">
                <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;font-weight:400;">
                    <input type="checkbox" id="neu_differenzbesteuert">
                    Ohne Vorsteuerabzug erworben (z.B. von Privatperson) — Differenzbesteuerung §25a möglich
                </label>
                <div id="neu_warenart_wrap" style="display:none;margin-top:8px;">
                    <label class="form-label">Warenart (§25a)</label>
                    <select class="form-select" id="neu_warenart">
                        <option value="gebraucht">Gebrauchtgegenstände</option>
                        <option value="kunst">Kunstgegenstände</option>
                        <option value="sammlerstueck">Sammlungsstücke und Antiquitäten</option>
                    </select>
                    <div style="font-size:11px;color:var(--text-muted);margin-top:4px;">Stackr rechnet die Marge v1 pauschal mit 19% USt. Bei bestimmten Kunstgegenständen/Sammlerstücken/Einfuhren kann nach §25a Abs. 3 UStG i.V.m. Anlage 2 UStG auch 7% gelten — bitte im Zweifel mit deinem Steuerberater klären.</div>
                </div>
            </div>

            <!-- Lagerort + Notizen (einklappbar) -->
            <details style="border:1px solid var(--border);border-radius:8px;">
                <summary style="padding:10px 14px;cursor:pointer;font-size:13px;font-weight:600;color:var(--text-secondary);list-style:none;display:flex;align-items:center;gap:6px;">
                    Lagerort &amp; Notizen <span style="font-weight:400;color:var(--text-muted);">&nbsp;(optional)</span>
                </summary>
                <div style="padding:12px 14px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:10px;">
                    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;">
                        <div>
                            <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Bereich</label>
                            <input type="text" class="form-input" id="neu_lo_bereich" placeholder="z.B. A">
                        </div>
                        <div>
                            <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Regal</label>
                            <input type="text" class="form-input" id="neu_lo_regal" placeholder="z.B. R2">
                        </div>
                        <div>
                            <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Fach</label>
                            <input type="text" class="form-input" id="neu_lo_fach" placeholder="z.B. F3">
                        </div>
                    </div>
                    <div>
                        <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Notizen</label>
                        <textarea class="form-textarea" id="neu_notizen" rows="2" placeholder="Zustand, Besonderheiten …" style="font-size:13px;"></textarea>
                    </div>
                </div>
            </details>
        </div>
    `;

    const footer = `
        <button class="btn" data-action="close-modal">Abbrechen</button>
        <button class="btn btn-primary" id="saveNeuArtikel" style="min-width:130px;">Speichern</button>
    `;

    App.showModal('Neuer Artikel', body, footer);
    Lager._bindFarbenPicker('neu');

    // Foto-Logik
    let neuFotoBase64 = null;
    document.getElementById('neuFotoInput').addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        // Validierung: Typ + Größe (max 15 MB)
        if (!file.type || !file.type.startsWith('image/')) {
            Utils.showToast('Datei ist kein Bild (' + (file.type || 'unbekannt') + ')', 'warning');
            return;
        }
        if (file.size > 15 * 1024 * 1024) {
            Utils.showToast('Bild zu groß (' + (file.size/1024/1024).toFixed(1) + ' MB · max 15 MB)', 'warning');
            return;
        }
        const reader = new FileReader();
        reader.onerror = () => Utils.showToast('Datei konnte nicht gelesen werden', 'error');
        reader.onload = ev => {
            const img = new Image();
            img.onerror = () => Utils.showToast('Bild konnte nicht decodiert werden', 'error');
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const MAX = 800;
                let w = img.width, h = img.height;
                if (w > h && w > MAX) { h = Math.round(h * MAX / w); w = MAX; }
                else if (h > MAX)     { w = Math.round(w * MAX / h); h = MAX; }
                canvas.width = w; canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                neuFotoBase64 = canvas.toDataURL('image/jpeg', 0.78);
                const wrap = document.getElementById('neuFotoPreviewWrap');
                wrap.innerHTML = `<img src="${neuFotoBase64}" alt="Fotovorschau" style="width:100%;height:100%;object-fit:cover;border-radius:6px;">`;
                wrap.style.border = 'none';
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    });

    // Differenzbesteuerung §25a: Warenart-Auswahl nur bei aktivem Haken zeigen
    const neuDiffCheckbox = document.getElementById('neu_differenzbesteuert');
    const neuWarenartWrap = document.getElementById('neu_warenart_wrap');
    if (neuDiffCheckbox && neuWarenartWrap) {
        neuDiffCheckbox.addEventListener('change', () => {
            neuWarenartWrap.style.display = neuDiffCheckbox.checked ? '' : 'none';
        });
    }

    // Händler "Sonstiges" toggle
    const neuHaendlerSelect = document.getElementById('neu_haendler');
    const neuCustomHaendlerGroup = document.getElementById('neu_customHaendlerGroup');
    if (neuHaendlerSelect && neuCustomHaendlerGroup) {
        neuHaendlerSelect.addEventListener('change', () => {
            neuCustomHaendlerGroup.style.display = neuHaendlerSelect.value === 'Sonstiges' ? '' : 'none';
        });
    }

    // Speichern
    document.getElementById('saveNeuArtikel').addEventListener('click', () => {
        const marke  = document.getElementById('neu_marke').value.trim();
        const preis  = parseFloat(document.getElementById('neu_preis').value);
        const datum  = Utils.getDateInputValue('neu_datum');
        const beschr = document.getElementById('neu_beschreibung').value.trim();

        if (!datum) {
            Utils.showToast('Bitte Datum eingeben (TT.MM.JJJJ)', 'warning');
            document.getElementById('neu_datum').focus();
            return;
        }
        if (!marke && !beschr) {
            Utils.showToast('Bitte mindestens Marke oder Beschreibung angeben', 'warning');
            document.getElementById('neu_marke').focus();
            return;
        }
        if (isNaN(preis) || preis < 0) {
            Utils.showToast('Bitte gültigen EK-Preis eingeben', 'warning');
            document.getElementById('neu_preis').focus();
            return;
        }

        // USt-Satz: Pflichtfeld bei Regelbesteuerung (Entscheidung User 2026-11-28). §25a-Ware ist
        // per Definition ohne Vorsteuer erworben: ohne Wahl gilt dort 0 %, ein Satz > 0 widerspricht.
        const differenz = !!(neuDiffCheckbox && neuDiffCheckbox.checked);
        let ustSatz = EinkaufUst.ausFeld('neu_ustSatz');
        if (differenz && ustSatz > 0) {
            Utils.showToast('Differenzbesteuert heißt ohne Vorsteuer: bitte 0 % wählen', 'warning');
            document.getElementById('neu_ustSatz')?.focus();
            return;
        }
        if (differenz && ustSatz == null) ustSatz = 0;
        if (ustSatz === null && EinkaufUst.pflicht(datum)) {
            Utils.showToast('Bitte den USt-Satz der Rechnung wählen (bei Privatkauf 0 %)', 'warning');
            document.getElementById('neu_ustSatz')?.focus();
            return;
        }

        const quelle = document.getElementById('neu_quelle').value;
        if (marke) Store.addBrand(marke);
        Store.addEinkaufsquelle(quelle);
        localStorage.setItem('lager_last_quelle', quelle);

        const rawTags = document.getElementById('neu_tags')?.value || '';
        const tags = rawTags.split(',').map(t => t.trim()).filter(Boolean);
        const artikelNr = (document.getElementById('neu_artikelnr')?.value || '').trim();
        // Dieselbe Vorab-Pruefung wie im Bearbeiten-Dialog (js/lager.js): Store.savePurchase()
        // faengt Duplikate nur im Edit-Zweig ab — beim Neuanlegen geht eine bereits vergebene
        // Nummer ungeprueft durch (der Neu-Zweig generiert nur bei LEEREM Feld). Die Dublette
        // ist nicht kosmetisch: der Verkaeufe-Import ordnet ueber die Nummer zu (artNrMap weiter
        // unten) und nimmt bei Gleichstand den zuletzt angelegten Artikel — der Verkauf haengt
        // danach am falschen Einkaufspreis, was §25a-Marge und EUER verfaelscht.
        if (artikelNr && Store.isArtikelNrTaken(artikelNr)) {
            Utils.showToast('Artikelnummer "' + artikelNr + '" ist bereits vergeben.', 'error');
            document.getElementById('neu_artikelnr')?.focus();
            return;
        }

        let haendler = (neuHaendlerSelect || {}).value || '';
        if (haendler === 'Sonstiges') {
            const customH = (document.getElementById('neu_customHaendler') || {}).value?.trim();
            haendler = customH || '';
            if (customH) Store.addHaendler(customH);
        }

        const purchase = {
            datum,
            marke,
            artikeltyp:    document.getElementById('neu_artikeltyp').value,
            groesse:       document.getElementById('neu_groesse').value.trim(),
            beschreibung:  beschr,
            einkaufspreis: preis,
            anzahl:        1,
            einkaufsquelle: quelle,
            warenkategorie: document.getElementById('neu_kategorie')?.value || '',
            zielgruppe:     document.getElementById('neu_zielgruppe')?.value || '',
            haendler,
            farben:        Lager._getFarben('neu'),
            notizen:       document.getElementById('neu_notizen').value.trim(),
            tags,
            status:        'verfuegbar',
            differenzbesteuert: neuDiffCheckbox?.checked || false,
            warenart:      neuDiffCheckbox?.checked ? document.getElementById('neu_warenart').value : undefined,
            lagerort: {
                bereich: (document.getElementById('neu_lo_bereich') || {}).value?.trim() || '',
                regal:   (document.getElementById('neu_lo_regal')   || {}).value?.trim() || '',
                fach:    (document.getElementById('neu_lo_fach')    || {}).value?.trim() || ''
            }
        };
        if (neuFotoBase64) purchase.foto = neuFotoBase64;
        if (artikelNr) purchase.artikelNr = artikelNr;
        if (ustSatz != null) purchase.ustSatz = ustSatz;

        Store.savePurchase(purchase);
        App.closeModal();
        Utils.showToast('Artikel gespeichert · EÜR aktualisiert', 'success');

        // Filter auf "Verfügbar" setzen damit neuer Artikel sofort sichtbar ist
        Lager._filters.status = 'verfuegbar';
        renderPage();
        document.getElementById('mainContent').scrollTop = 0;
    });
}

// ── Kategorien verwalten (anlegen/umbenennen/löschen) ──────────────────────
function openKategorienModal() {
    const render = () => {
        const kategorien = Store.getWarenkategorien();
        const body = `
            <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px;">
                ${kategorien.map(k => `
                    <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;">
                        <span style="flex:1;font-size:13px;">${Utils.escapeHtml(k)}</span>
                        <button class="btn btn-small" data-kat-rename="${Utils.escapeHtml(k)}" title="Umbenennen" aria-label="Umbenennen"><i class="ti ti-pencil" aria-hidden="true"></i></button>
                        <button class="btn btn-small btn-danger" data-kat-delete="${Utils.escapeHtml(k)}" title="Löschen" aria-label="Löschen"><i class="ti ti-trash" aria-hidden="true"></i></button>
                    </div>
                `).join('') || '<div style="font-size:13px;color:var(--text-muted);">Keine Kategorien angelegt</div>'}
            </div>
            <div style="display:flex;gap:8px;">
                <input type="text" class="form-input" id="katNeuInput" aria-label="Neue Kategorie" placeholder="Neue Kategorie …" style="flex:1;">
                <button class="btn btn-primary" id="katNeuBtn">+ Hinzufügen</button>
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:10px;">Löschen entfernt die Kategorie nur aus der Auswahlliste — bereits zugeordnete Artikel behalten ihre Kategorie-Angabe.</div>
        `;
        const footer = `<button class="btn btn-primary" id="katModalCloseBtn">Fertig</button>`;
        App.showModal('Kategorien verwalten', body, footer);
        document.getElementById('katModalCloseBtn').addEventListener('click', () => {
            App.closeModal();
            renderPage();
        });

        document.querySelectorAll('[data-kat-rename]').forEach(btn => {
            btn.addEventListener('click', () => {
                const alt = btn.dataset.katRename;
                const neu = prompt('Neuer Name für Kategorie „' + alt + '":', alt);
                if (!neu || !neu.trim() || neu.trim() === alt) return;
                Store.renameWarenkategorie(alt, neu.trim());
                Utils.showToast('Kategorie umbenannt', 'success');
                render();
            });
        });
        document.querySelectorAll('[data-kat-delete]').forEach(btn => {
            btn.addEventListener('click', () => {
                const kat = btn.dataset.katDelete;
                if (!confirm('Kategorie „' + kat + '" aus der Auswahlliste entfernen?')) return;
                Store.deleteWarenkategorie(kat);
                Utils.showToast('Kategorie entfernt', 'success');
                render();
            });
        });
        document.getElementById('katNeuBtn').addEventListener('click', () => {
            const input = document.getElementById('katNeuInput');
            const val = input.value.trim();
            if (!val) return;
            Store.addWarenkategorie(val);
            Utils.showToast('Kategorie hinzugefügt', 'success');
            render();
        });
    };
    render();
}

// ── Status verwalten (anlegen/umbenennen/löschen) ───────────────────────────
function openStatusModal() {
    const render = () => {
        const liste = Store.getLagerStatusListe();
        const body = `
            <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px;">
                ${liste.map(s => `
                    <div style="display:flex;align-items:center;gap:8px;padding:6px 10px;border:1px solid var(--border);border-radius:6px;">
                        
                        <span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${s.color};"></span>
                        <span style="flex:1;font-size:13px;">${Utils.escapeHtml(s.label)}</span>
                        ${s.system
                            ? '<span class="badge badge-neutral" style="font-size:10px;" title="System-Status, nicht änderbar">System</span>'
                            : `<button class="btn btn-small" data-status-rename="${s.key}" title="Umbenennen" aria-label="Umbenennen"><i class="ti ti-pencil" aria-hidden="true"></i></button>
                               <button class="btn btn-small btn-danger" data-status-delete="${s.key}" title="Löschen" aria-label="Löschen"><i class="ti ti-trash" aria-hidden="true"></i></button>`}
                    </div>
                `).join('')}
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
                <input type="color" id="statusNeuFarbe" aria-label="Farbe des neuen Status" value="#6b7280" style="width:38px;height:38px;padding:2px;border-radius:6px;cursor:pointer;">
                <input type="text" class="form-input" id="statusNeuIcon" aria-label="Icon des neuen Status" placeholder="Icon (z.B. ★)" maxlength="4" style="width:70px;">
                <input type="text" class="form-input" id="statusNeuInput" aria-label="Neuer Status" placeholder="Neuer Status …" style="flex:1;">
                <button class="btn btn-primary" id="statusNeuBtn">+ Hinzufügen</button>
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:10px;">Umbenennen ändert nur die Anzeige, bestehende Artikel bleiben zugeordnet. Löschen ist nur möglich, wenn kein Artikel mehr diesen Status hat.</div>
        `;
        const footer = `<button class="btn btn-primary" id="statusModalCloseBtn">Fertig</button>`;
        App.showModal('Status verwalten', body, footer);
        document.getElementById('statusModalCloseBtn').addEventListener('click', () => {
            App.closeModal();
            renderPage();
        });

        document.querySelectorAll('[data-status-rename]').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.statusRename;
                const alt = liste.find(s => s.key === key);
                const neu = prompt('Neuer Name für Status „' + (alt ? alt.label : key) + '":', alt ? alt.label : '');
                if (!neu || !neu.trim()) return;
                Store.renameLagerStatus(key, neu.trim());
                Utils.showToast('Status umbenannt', 'success');
                render();
            });
        });
        document.querySelectorAll('[data-status-delete]').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.statusDelete;
                const s = liste.find(x => x.key === key);
                if (!confirm('Status „' + (s ? s.label : key) + '" löschen?')) return;
                const res = Store.deleteLagerStatus(key);
                if (!res.ok) {
                    Utils.showToast(res.reason === 'in_use' ? 'Noch Artikel mit diesem Status vorhanden — erst umsortieren' : 'System-Status kann nicht gelöscht werden', 'error');
                    return;
                }
                Utils.showToast('Status gelöscht', 'success');
                render();
            });
        });
        document.getElementById('statusNeuBtn').addEventListener('click', () => {
            const input = document.getElementById('statusNeuInput');
            const val = input.value.trim();
            if (!val) return;
            const farbe = document.getElementById('statusNeuFarbe').value;
            const icon = document.getElementById('statusNeuIcon').value.trim() || '●';
            Store.addLagerStatus(val, farbe, icon);
            Utils.showToast('Status hinzugefügt', 'success');
            render();
        });
    };
    render();
}

// ── Bulk-Einkauf ──────────────────────────────────────────────────────────
let _bulkRows   = [];
let _bulkPhotos = {};   // rowId → base64
let _bulkRowCtr = 0;

function _bulkNewRow(template) {
    return {
        id:           ++_bulkRowCtr,
        marke:        (template && template.marke)        || '',
        artikeltyp:   (template && template.artikeltyp)   || 'Jacke',
        groesse:      (template && template.groesse)      || '',
        beschreibung: (template && template.beschreibung) || '',
        einkaufspreis:(template && template.einkaufspreis)|| '',
        anzahl:       (template && template.anzahl)       || 1,
        artikelNr:    ''   // optional, manuell — leer = automatisch JAHR-NNN, nie von Duplizieren übernommen
    };
}

function openBulkArtikelModal() {
    _bulkRows   = [_bulkNewRow()];
    _bulkPhotos = {};

    const today      = new Date().toLocaleDateString('sv-SE');
    const quellen    = Store.getEinkaufsquellen();
    const lastQuelle = localStorage.getItem('lager_last_quelle') || '';
    const brands     = Store.getBrands();
    const brandOpts  = brands.map(b => `<option value="${Utils.escapeHtml(b)}">`).join('');
    const kategorien = Store.getWarenkategorien();
    const haendlerListe = Store.getHaendler();

    const body = `
        <datalist id="bulkMarkenList">${brandOpts}</datalist>

        <!-- Gemeinsame Felder -->
        <div class="form-row" style="margin-bottom:14px;">
            <div class="form-group">
                <label class="form-label">Datum *</label>
                <input type="date" class="form-input" id="bulk_datum" value="${today}">
            </div>
            <div class="form-group">
                <label class="form-label">Einkaufsquelle</label>
                <select class="form-select" id="bulk_quelle">
                    ${quellen.map(q => `<option value="${Utils.escapeHtml(q)}" ${q === lastQuelle ? 'selected' : ''}>${Utils.escapeHtml(q)}</option>`).join('')}
                </select>
            </div>
        </div>
        <div class="form-row" style="margin-bottom:14px;">
            <div class="form-group">
                <label class="form-label">Kategorie <span style="color:var(--text-muted);font-weight:400;">(für alle Zeilen)</span></label>
                <select class="form-select" id="bulk_kategorie">
                    <option value="">– keine –</option>
                    ${kategorien.map(k => `<option value="${Utils.escapeHtml(k)}">${Utils.escapeHtml(k)}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label class="form-label">Zielgruppe <span style="color:var(--text-muted);font-weight:400;">(für alle Zeilen)</span></label>
                <select class="form-select" id="bulk_zielgruppe">
                    <option value="">– keine –</option>
                    ${Store.ZIELGRUPPEN.map(z => `<option value="${z}">${z}</option>`).join('')}
                </select>
            </div>
        </div>
        <div class="form-group" style="margin-bottom:14px;">
            <label class="form-label">Lieferant/Händler <span style="color:var(--text-muted);font-weight:400;">(optional, für alle Zeilen)</span></label>
            <select class="form-select" id="bulk_haendler">
                <option value="">– keiner –</option>
                ${haendlerListe.map(h => `<option value="${Utils.escapeHtml(h)}">${Utils.escapeHtml(h)}</option>`).join('')}
                <option value="Sonstiges">Sonstiges …</option>
            </select>
            <div id="bulk_customHaendlerGroup" style="display:none;margin-top:6px;">
                <input type="text" class="form-input" id="bulk_customHaendler" aria-label="Eigener Händler" placeholder="Name eingeben...">
            </div>
        </div>

        <div style="margin-bottom:14px;">
            ${Lager._farbenFieldHtml('bulk', [], '(für alle Zeilen)')}
        </div>

        <!-- Lagerort gemeinsam -->
        <details style="border:1px solid var(--border);border-radius:8px;margin-bottom:14px;">
            <summary style="padding:9px 14px;cursor:pointer;font-size:13px;font-weight:600;color:var(--text-secondary);list-style:none;display:flex;align-items:center;gap:6px;">
                Lagerort für alle <span style="font-weight:400;color:var(--text-muted);">&nbsp;(optional)</span>
            </summary>
            <div style="padding:12px 14px;border-top:1px solid var(--border);display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;">
                <div>
                    <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Bereich</label>
                    <input type="text" class="form-input" id="bulk_lo_bereich" placeholder="z.B. A">
                </div>
                <div>
                    <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Regal</label>
                    <input type="text" class="form-input" id="bulk_lo_regal" placeholder="z.B. R2">
                </div>
                <div>
                    <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Fach</label>
                    <input type="text" class="form-input" id="bulk_lo_fach" placeholder="z.B. F3">
                </div>
            </div>
        </details>

        <!-- MwSt + Versandkosten -->
        <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin-bottom:14px;">
            <div style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:10px;">Kosten-Aufschläge <span style="font-weight:400;color:var(--text-muted);">(gelten für alle Artikel dieser Session)</span></div>
            <div style="display:flex;gap:20px;flex-wrap:wrap;align-items:flex-end;">

                <!-- Versandkosten -->
                <div>
                    <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Versandkosten gesamt (€)</label>
                    <input type="number" step="0.01" min="0" class="form-input" id="bulk_versand" value="0"
                           style="width:130px;font-size:14px;" data-action-input="lgp-bulk-summary">
                </div>

                <!-- MwSt -->
                <div>
                    <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:4px;">Mehrwertsteuer</label>
                    <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
                        <button type="button" class="btn btn-small" id="bmwst_0"
                                data-action="lgp-bulk-mwst" data-args='[0]' 
                                style="background:var(--accent);color:#fff;border-color:var(--accent);">0%</button>
                        <button type="button" class="btn btn-small" id="bmwst_7"
                                data-action="lgp-bulk-mwst" data-args='[7]' >7%</button>
                        <button type="button" class="btn btn-small" id="bmwst_19"
                                data-action="lgp-bulk-mwst" data-args='[19]' >19%</button>
                        <input type="number" step="0.1" min="0" max="100" class="form-input"
                               id="bulk_mwst_custom" placeholder="eigener %"
                               style="width:90px;font-size:13px;"
                               data-action-input="lgp-bulk-mwst-custom">
                    </div>
                    <input type="hidden" id="bulk_mwst_value" value="0">
                </div>

                <!-- Info-Text -->
                <div style="font-size:11px;color:var(--text-muted);padding-bottom:2px;max-width:240px;line-height:1.4;">
                    EK-Preis im Lager = <strong style="color:var(--text-secondary);">Brutto</strong><br>
                    (Netto + Versandanteil) × (1 + MwSt)
                </div>
            </div>
        </div>

        <!-- Artikel-Tabelle -->
        <div class="bulk-table-wrap" style="overflow-x:auto;margin-bottom:10px;-webkit-overflow-scrolling:touch;">
            <table class="bulk-table" style="width:100%;border-collapse:collapse;min-width:560px;">
                <thead>
                    <tr style="border-bottom:2px solid var(--border);">
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;width:46px;">Foto</th>
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:left;">Marke</th>
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:left;">Typ</th>
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:left;">Größe</th>
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:left;">Beschreibung</th>
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:right;" title="Netto-Einkaufspreis pro Stück (ohne MwSt, ohne Versand)">EK Netto (€)</th>
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:center;">Anzahl</th>
                        <th style="padding:5px 6px;font-size:11px;color:var(--text-muted);font-weight:600;text-align:left;" title="Optional, sonst automatisch JAHR-NNN. Bei Anzahl &gt; 1 wird -1, -2 … angehängt.">Art.-Nr.</th>
                        <th style="width:72px;"></th>
                    </tr>
                </thead>
                <tbody id="bulkArtikelBody"></tbody>
            </table>
        </div>

        <button class="btn btn-small" id="bulkAddRowBtn" style="margin-bottom:14px;">+ Zeile hinzufügen</button>

        <!-- Zusammenfassung -->
        <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px;padding:10px 16px;font-size:13px;margin-bottom:12px;">
            <div style="display:flex;gap:20px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
                <span>Typen: <strong id="bulkSumTypes">—</strong></span>
                <span>Artikel gesamt: <strong id="bulkSumTotal">—</strong></span>
            </div>
            <div style="display:flex;gap:0;flex-direction:column;font-size:12px;">
                <div style="display:flex;gap:6px;align-items:center;color:var(--text-secondary);">
                    <span style="width:160px;">Netto-EK gesamt:</span>
                    <strong id="bulkSumNetto" style="color:var(--text-primary);">—</strong>
                </div>
                <div id="bulkSumVersandRow" style="display:flex;gap:6px;align-items:center;color:var(--text-secondary);">
                    <span style="width:160px;">+ Versandkosten:</span>
                    <strong id="bulkSumVersand" style="color:var(--text-primary);">—</strong>
                </div>
                <div id="bulkSumMwstRow" style="display:flex;gap:6px;align-items:center;color:var(--text-secondary);">
                    <span style="width:160px;" id="bulkSumMwstLabel">+ MwSt (0%):</span>
                    <strong id="bulkSumMwst" style="color:var(--text-primary);">—</strong>
                </div>
                <div style="display:flex;gap:6px;align-items:center;margin-top:5px;padding-top:6px;border-top:1px solid var(--border);">
                    <span style="width:160px;font-weight:700;">= Brutto-EK gesamt:</span>
                    <strong id="bulkSumBrutto" style="color:var(--accent);font-size:15px;">—</strong>
                    <span id="bulkSumBruttoPerPiece" style="color:var(--text-muted);font-size:11px;margin-left:6px;"></span>
                </div>
            </div>
        </div>

        <!-- GoBD-Hinweis -->
        <div style="background:rgba(34,197,94,.08);border:1px solid rgba(34,197,94,.3);border-radius:8px;padding:10px 14px;font-size:12px;color:var(--text-secondary);display:flex;gap:8px;align-items:flex-start;">
            <span>Jedes Exemplar wird als <strong>eigener Eintrag</strong> angelegt (GoBD-konform &amp; einzeln verkaufbar). Alle Artikel dieser Session sind im Lager als <em>Bulk</em> erkennbar.</span>
        </div>
    `;

    const footer = `
        <button class="btn" data-action="close-modal">Abbrechen</button>
        <button class="btn btn-primary" id="bulkSaveBtn" style="min-width:180px;">Alle anlegen</button>
    `;

    App.showModal('Bulk-Einkauf', body, footer);
    Lager._bindFarbenPicker('bulk');

    // Händler "Sonstiges" toggle
    const bulkHaendlerSelect = document.getElementById('bulk_haendler');
    const bulkCustomHaendlerGroup = document.getElementById('bulk_customHaendlerGroup');
    if (bulkHaendlerSelect && bulkCustomHaendlerGroup) {
        bulkHaendlerSelect.addEventListener('change', () => {
            bulkCustomHaendlerGroup.style.display = bulkHaendlerSelect.value === 'Sonstiges' ? '' : 'none';
        });
    }

    _renderBulkRows();
    _updateBulkSummary();

    document.getElementById('bulkAddRowBtn').addEventListener('click', () => {
        _bulkSaveRowValues();
        _bulkRows.push(_bulkNewRow());
        _renderBulkRows();
        _updateBulkSummary();
        const tbody = document.getElementById('bulkArtikelBody');
        if (tbody && tbody.lastElementChild) {
            tbody.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            // Focus first input of new row
            const firstInput = tbody.lastElementChild.querySelector('input[type="text"]');
            if (firstInput) setTimeout(() => firstInput.focus(), 50);
        }
    });

    document.getElementById('bulkSaveBtn').addEventListener('click', _saveBulkArtikel);
}

// Werte aus DOM in _bulkRows übertragen (vor Re-Render / Speichern)
function _bulkSaveRowValues() {
    _bulkRows.forEach(row => {
        const g = id => document.getElementById(id);
        if (g(`bulk_marke_${row.id}`))    row.marke        = g(`bulk_marke_${row.id}`).value.trim();
        if (g(`bulk_typ_${row.id}`))      row.artikeltyp   = g(`bulk_typ_${row.id}`).value;
        if (g(`bulk_groesse_${row.id}`))  row.groesse      = g(`bulk_groesse_${row.id}`).value.trim();
        if (g(`bulk_beschr_${row.id}`))   row.beschreibung = g(`bulk_beschr_${row.id}`).value.trim();
        if (g(`bulk_preis_${row.id}`))    row.einkaufspreis= g(`bulk_preis_${row.id}`).value;
        if (g(`bulk_anzahl_${row.id}`))   row.anzahl       = parseInt(g(`bulk_anzahl_${row.id}`).value) || 1;
        if (g(`bulk_artikelnr_${row.id}`))row.artikelNr    = g(`bulk_artikelnr_${row.id}`).value.trim();
    });
}

function _renderBulkRows() {
    const tbody = document.getElementById('bulkArtikelBody');
    if (!tbody) return;
    const TYPES = ['Jacke','Hose','Shirt','Hoodie','Schuhe','Accessoire','Sonstiges'];
    const onlyOne = _bulkRows.length === 1;

    tbody.innerHTML = _bulkRows.map(row => {
        const foto = _bulkPhotos[row.id];
        const photoHtml = foto
            ? `<img id="bulkPh_${row.id}" src="${foto}" alt="Foto ändern" role="button" tabindex="0"
                    aria-label="Foto ändern"
                    style="width:40px;height:40px;object-fit:cover;border-radius:4px;cursor:pointer;vertical-align:middle;"
                    title="Klicken zum Ändern">`
            : `<div id="bulkPh_${row.id}" role="button" tabindex="0"
                    aria-label="Foto hinzufügen"
                    style="width:40px;height:40px;background:var(--bg-secondary);border-radius:4px;border:1px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:18px;cursor:pointer;"
                    title="Foto hinzufügen"><i class="ti ti-camera" aria-hidden="true"></i></div>`;

        // Speicher-Schätzung wenn viele Artikel + Foto
        const anzVal = parseInt(row.anzahl) || 1;
        const storageHint = foto && anzVal > 5
            ? `<div style="font-size:9px;color:var(--text-muted);text-align:center;margin-top:1px;">~${Math.round(foto.length * 0.75 / 1024 * anzVal)}KB</div>`
            : '';

        return `
        <tr style="border-bottom:1px solid var(--border);" data-row-id="${row.id}">
            <td style="padding:5px 6px;vertical-align:middle;">
                ${photoHtml}
                ${storageHint}
                <input type="file" id="bulkPhInput_${row.id}" accept="image/*" style="display:none;">
            </td>
            <td style="padding:5px 6px;">
                <input type="text" class="form-input" id="bulk_marke_${row.id}"
                       list="bulkMarkenList"
                       value="${Utils.escapeHtml(row.marke)}" placeholder="Marke"
                       style="font-size:13px;padding:5px 8px;min-width:90px;" autocomplete="off">
            </td>
            <td style="padding:5px 6px;">
                <select class="form-select" id="bulk_typ_${row.id}"
                        style="font-size:13px;padding:5px 8px;min-width:90px;">
                    ${TYPES.map(t => `<option${row.artikeltyp===t?' selected':''}>${t}</option>`).join('')}
                </select>
            </td>
            <td style="padding:5px 6px;">
                <input type="text" class="form-input" id="bulk_groesse_${row.id}"
                       value="${Utils.escapeHtml(row.groesse)}" placeholder="M, 42…"
                       style="font-size:13px;padding:5px 8px;width:62px;">
            </td>
            <td style="padding:5px 6px;">
                <input type="text" class="form-input" id="bulk_beschr_${row.id}"
                       value="${Utils.escapeHtml(row.beschreibung)}" placeholder="Beschreibung"
                       style="font-size:13px;padding:5px 8px;min-width:110px;">
            </td>
            <td style="padding:5px 6px;">
                <input type="number" step="0.01" min="0" class="form-input" id="bulk_preis_${row.id}"
                       value="${row.einkaufspreis}" placeholder="0,00"
                       style="font-size:14px;font-weight:700;padding:5px 8px;width:86px;text-align:right;"
                       data-action-input="lgp-bulk-summary">
            </td>
            <td style="padding:5px 6px;text-align:center;">
                <input type="number" min="1" max="9999" class="form-input" id="bulk_anzahl_${row.id}"
                       value="${row.anzahl}"
                       style="font-size:14px;font-weight:700;padding:5px 8px;width:68px;text-align:center;"
                       data-action-input="lgp-bulk-summary">
            </td>
            <td style="padding:5px 6px;">
                <input type="text" class="form-input" id="bulk_artikelnr_${row.id}"
                       value="${Utils.escapeHtml(row.artikelNr || '')}" placeholder="Auto"
                       style="font-size:13px;padding:5px 8px;width:90px;">
            </td>
            <td style="padding:5px 6px;">
                <div style="display:flex;gap:3px;">
                    <button class="btn btn-small" title="Zeile duplizieren"
                            data-action="lgp-bulk-dup" data-args='[${row.id}]' >↻</button>
                    <button class="btn btn-small btn-danger" title="Zeile löschen"
                            data-action="lgp-bulk-del" data-args='[${row.id}]'  ${onlyOne ? 'disabled' : ''} aria-label="Zeile entfernen"><i class="ti ti-trash" aria-hidden="true"></i></button>
                </div>
            </td>
        </tr>`;
    }).join('');

    // Foto-Klick + Upload für jede Zeile verdrahten
    _bulkRows.forEach(row => {
        const phEl    = document.getElementById(`bulkPh_${row.id}`);
        const inputEl = document.getElementById(`bulkPhInput_${row.id}`);
        if (!phEl || !inputEl) return;

        // Diese Zelle ist der EINZIGE Weg, in der Bulk-Tabelle ein Foto zu setzen — anders als
        // die Kachel im Einzel-Dialog, neben der ein echter Button steht. Deshalb hier ein
        // eigener Tastaturpfad (WCAG 2.1.1).
        phEl.addEventListener('click', () => inputEl.click());
        phEl.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
                e.preventDefault();
                inputEl.click();
            }
        });

        inputEl.addEventListener('change', e => {
            const file = e.target.files[0];
            if (!file) return;
            // Validierung
            if (!file.type || !file.type.startsWith('image/')) {
                Utils.showToast('Datei ist kein Bild', 'warning'); return;
            }
            if (file.size > 15 * 1024 * 1024) {
                Utils.showToast('Bild zu groß (' + (file.size/1024/1024).toFixed(1) + ' MB · max 15 MB)', 'warning'); return;
            }
            const reader = new FileReader();
            reader.onerror = () => Utils.showToast('Datei konnte nicht gelesen werden', 'error');
            reader.onload = ev => {
                const img = new Image();
                img.onerror = () => Utils.showToast('Bild konnte nicht decodiert werden', 'error');
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    const MAX = 400; // Kleinere Größe für Bulk (Speicher)
                    let w = img.width, h = img.height;
                    if (w > h && w > MAX) { h = Math.round(h * MAX / w); w = MAX; }
                    else if (h > MAX)     { w = Math.round(w * MAX / h); h = MAX; }
                    canvas.width = w; canvas.height = h;
                    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                    _bulkPhotos[row.id] = canvas.toDataURL('image/jpeg', 0.5);

                    // Vorschau aktualisieren (ohne Re-Render der ganzen Tabelle)
                    const currentPh = document.getElementById(`bulkPh_${row.id}`);
                    if (currentPh) {
                        const newImg = document.createElement('img');
                        newImg.id    = `bulkPh_${row.id}`;
                        newImg.src   = _bulkPhotos[row.id];
                        newImg.style.cssText = 'width:40px;height:40px;object-fit:cover;border-radius:4px;cursor:pointer;vertical-align:middle;';
                        newImg.title = 'Klicken zum Ändern';
                        newImg.addEventListener('click', () => inputEl.click());
                        currentPh.replaceWith(newImg);
                    }
                    _updateBulkSummary(); // Speicher-Hinweis aktualisieren
                };
                img.src = ev.target.result;
            };
            reader.readAsDataURL(file);
        });
    });
}

// MwSt-Button Schnellauswahl
function _setBulkMwst(val) {
    const hidden = document.getElementById('bulk_mwst_value');
    if (hidden) hidden.value = val;
    const custom = document.getElementById('bulk_mwst_custom');
    if (custom) custom.value = '';
    [0, 7, 19].forEach(v => {
        const btn = document.getElementById(`bmwst_${v}`);
        if (!btn) return;
        if (v === val) {
            btn.style.background    = 'var(--accent)';
            btn.style.color         = '#fff';
            btn.style.borderColor   = 'var(--accent)';
        } else {
            btn.style.background    = '';
            btn.style.color         = '';
            btn.style.borderColor   = '';
        }
    });
    _updateBulkSummary();
}

// Eigener MwSt-Wert
function _onBulkMwstCustom() {
    const custom = document.getElementById('bulk_mwst_custom');
    const val = custom ? parseFloat(custom.value) : NaN;
    const hidden = document.getElementById('bulk_mwst_value');
    if (!isNaN(val) && val >= 0) {
        if (hidden) hidden.value = val;
        // Schnellauswahl-Buttons deaktivieren
        [0, 7, 19].forEach(v => {
            const btn = document.getElementById(`bmwst_${v}`);
            if (btn) { btn.style.background = ''; btn.style.color = ''; btn.style.borderColor = ''; }
        });
    }
    _updateBulkSummary();
}

function _updateBulkSummary() {
    const g = id => document.getElementById(id);
    let totalArticles = 0;
    let totalNetto    = 0;

    _bulkRows.forEach(row => {
        const anzahl = parseInt((g(`bulk_anzahl_${row.id}`) || {}).value) || parseInt(row.anzahl) || 1;
        const preis  = parseFloat((g(`bulk_preis_${row.id}`) || {}).value) || parseFloat(row.einkaufspreis) || 0;
        totalArticles += anzahl;
        totalNetto    += preis * anzahl;
    });

    const versand = Math.max(0, parseFloat((g('bulk_versand') || {}).value) || 0);
    const mwst    = Math.max(0, parseFloat((g('bulk_mwst_value') || {}).value) || 0);

    const base      = totalNetto + versand;
    const mwstBetrag = base * mwst / 100;
    const brutto    = base + mwstBetrag;
    const bruttoProStk = totalArticles > 0 ? brutto / totalArticles : 0;

    if (g('bulkSumTypes'))         g('bulkSumTypes').textContent       = _bulkRows.length;
    if (g('bulkSumTotal'))         g('bulkSumTotal').textContent       = totalArticles;
    if (g('bulkSumNetto'))         g('bulkSumNetto').textContent       = Utils.formatCurrency(totalNetto);
    if (g('bulkSumVersand'))       g('bulkSumVersand').textContent     = versand > 0 ? Utils.formatCurrency(versand) : '—';
    if (g('bulkSumMwstLabel'))     g('bulkSumMwstLabel').textContent   = `+ MwSt (${mwst}%):`;
    if (g('bulkSumMwst'))          g('bulkSumMwst').textContent        = mwst > 0 ? Utils.formatCurrency(mwstBetrag) : '—';
    if (g('bulkSumBrutto'))        g('bulkSumBrutto').textContent      = Utils.formatCurrency(brutto);
    if (g('bulkSumBruttoPerPiece'))g('bulkSumBruttoPerPiece').textContent =
        totalArticles > 1 ? `(Ø ${Utils.formatCurrency(bruttoProStk)} / Stk)` : '';
    if (g('bulkSaveBtn'))          g('bulkSaveBtn').textContent        = `Alle anlegen (${totalArticles} Artikel)`;
}

function _bulkDuplicateRow(rowId) {
    _bulkSaveRowValues();
    const original = _bulkRows.find(r => r.id === rowId);
    if (!original) return;
    const newRow = _bulkNewRow(original);
    if (_bulkPhotos[rowId]) _bulkPhotos[newRow.id] = _bulkPhotos[rowId]; // Foto mitkopieren
    const idx = _bulkRows.findIndex(r => r.id === rowId);
    _bulkRows.splice(idx + 1, 0, newRow);
    _renderBulkRows();
    _updateBulkSummary();
}

function _bulkDeleteRow(rowId) {
    if (_bulkRows.length <= 1) return;
    _bulkSaveRowValues();
    _bulkRows = _bulkRows.filter(r => r.id !== rowId);
    delete _bulkPhotos[rowId];
    _renderBulkRows();
    _updateBulkSummary();
}

function _saveBulkArtikel() {
    _bulkSaveRowValues();

    const datum   = (document.getElementById('bulk_datum')      || {}).value || '';
    const quelle  = (document.getElementById('bulk_quelle')     || {}).value || '';
    const kategorie   = (document.getElementById('bulk_kategorie')  || {}).value || '';
    const zielgruppe  = (document.getElementById('bulk_zielgruppe') || {}).value || '';
    let haendler = (document.getElementById('bulk_haendler') || {}).value || '';
    if (haendler === 'Sonstiges') {
        const customH = (document.getElementById('bulk_customHaendler') || {}).value?.trim();
        haendler = customH || '';
        if (customH) Store.addHaendler(customH);
    }
    const farben  = Lager._getFarben('bulk');
    const loB     = (document.getElementById('bulk_lo_bereich') || {}).value?.trim() || '';
    const loR     = (document.getElementById('bulk_lo_regal')   || {}).value?.trim() || '';
    const loF     = (document.getElementById('bulk_lo_fach')    || {}).value?.trim() || '';
    const versandGesamt = Math.max(0, parseFloat((document.getElementById('bulk_versand') || {}).value) || 0);
    const mwstSatz      = Math.max(0, parseFloat((document.getElementById('bulk_mwst_value') || {}).value) || 0);

    if (!datum) { Utils.showToast('Bitte Datum angeben', 'warning'); return; }

    // Zeilen validieren
    const validRows = _bulkRows.filter(row => {
        const preis = parseFloat(row.einkaufspreis);
        return (row.marke || row.beschreibung) && !isNaN(preis) && preis >= 0;
    });
    if (validRows.length === 0) {
        Utils.showToast('Mindestens eine Zeile mit Marke/Beschreibung und Preis ausfüllen', 'warning');
        return;
    }

    // Manuell vergebene Artikelnummern vorab pruefen — gleicher Grund wie im Neu-Dialog oben.
    // Hier zusaetzlich Kollisionen INNERHALB des Stapels abfangen: zwei Zeilen mit derselben
    // Nummer sind im Bestand hinterher nicht mehr auseinanderzuhalten. Laeuft vor dem Sperren
    // des Buttons, damit bei einem Treffer nichts geschrieben und nichts blockiert wird.
    const bulkGeplanteNrn = new Set();
    for (const row of validRows) {
        const manualNr = (row.artikelNr || '').trim();
        if (!manualNr) continue;
        const rowAnzahl = parseInt(row.anzahl) || 1;
        const geplant = rowAnzahl > 1
            ? Array.from({ length: rowAnzahl }, (_, j) => manualNr + '-' + (j + 1))
            : [manualNr];
        for (const nr of geplant) {
            if (Store.isArtikelNrTaken(nr) || bulkGeplanteNrn.has(nr)) {
                Utils.showToast('Artikelnummer "' + nr + '" ist bereits vergeben.', 'error');
                return;
            }
            bulkGeplanteNrn.add(nr);
        }
    }

    const totalToCreate = validRows.reduce((s, r) => s + (parseInt(r.anzahl) || 1), 0);

    // Button sperren
    const saveBtn = document.getElementById('bulkSaveBtn');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Wird gespeichert…'; }

    // Batch-Speicherung (async — wartet auf IDB-Bestätigung)
    setTimeout(async () => {
        try {
            // Session-ID für diese Bulk-Gruppe
            const sessionId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

            // Alle bestehenden Käufe laden (für Artikel-Nr-Vergabe)
            const existing = Store.getAllPurchasesRaw ? Store.getAllPurchasesRaw() : [];

            // Höchste laufende Artikelnummern pro Jahr ermitteln
            const yearMax = {};
            existing.forEach(p => {
                const m = (p.artikelNr || '').match(/^(\d{4})-(\d+)$/);
                if (m) {
                    const y = m[1], n = parseInt(m[2]);
                    if (!yearMax[y] || yearMax[y] < n) yearMax[y] = n;
                }
            });

            const year     = String(new Date(datum).getFullYear());
            if (!yearMax[year]) yearMax[year] = 0;

            const newRecords = [];

            // Versandkosten gleichmäßig auf alle Stück verteilen
            const totalPieces   = validRows.reduce((s, r) => s + (parseInt(r.anzahl) || 1), 0);
            const versandPerStk = totalPieces > 0 ? versandGesamt / totalPieces : 0;

            validRows.forEach(row => {
                const anzahl      = parseInt(row.anzahl) || 1;
                const nettoPerStk = parseFloat(row.einkaufspreis) || 0;
                // Brutto pro Stück = (Netto + Versandanteil) × (1 + MwSt/100)
                const bruttoPerStk = Math.round(
                    (nettoPerStk + versandPerStk) * (1 + mwstSatz / 100) * 100
                ) / 100;
                const foto  = _bulkPhotos[row.id] || null;
                const marke = row.marke.trim();
                if (marke) Store.addBrand(marke);

                const manualNr = (row.artikelNr || '').trim();
                for (let j = 0; j < anzahl; j++) {
                    let artikelNr;
                    if (manualNr) {
                        artikelNr = anzahl > 1 ? `${manualNr}-${j + 1}` : manualNr;
                    } else {
                        yearMax[year]++;
                        artikelNr = `${year}-${String(yearMax[year]).padStart(3, '0')}`;
                    }
                    const record = {
                        datum,
                        marke,
                        artikeltyp:         row.artikeltyp,
                        groesse:            row.groesse,
                        beschreibung:       row.beschreibung,
                        einkaufspreis:      bruttoPerStk,      // Brutto (was ins Lager kommt)
                        einkaufspreis_netto: nettoPerStk,      // Netto gespeichert für Transparenz
                        mwst_satz:          mwstSatz,
                        // gleicher Satz als ustSatz fuer Vorsteuer/UVA (EinkaufUst); eigener %-Wert ausser 19/7/0 bleibt unklar
                        ustSatz:            EinkaufUst.norm(mwstSatz),
                        versandanteil:      Math.round(versandPerStk * 100) / 100,
                        anzahl:             1,
                        einkaufsquelle:     quelle,
                        warenkategorie:     kategorie,
                        zielgruppe,
                        haendler,
                        farben,
                        status:             'verfuegbar',
                        sessionId,
                        artikelNr,
                        lagerort:           { bereich: loB, regal: loR, fach: loF }
                    };
                    if (foto) record.foto = foto;
                    // EINDEUTIGE ID vergeben (sonst kollidieren UI-Selektionen)
                    record.id = Store.generateId();
                    record.createdAt = new Date().toISOString();
                    if (Store._stampRecord) Store._stampRecord(record);
                    newRecords.push(record);
                }
            });

            // Einmaliger Batch-Write — wartet auf echte IDB-Bestätigung
            if (saveBtn) saveBtn.textContent = 'Schreibe in Datenbank…';
            await Store.setAsync('purchases', [...existing, ...newRecords]);

            // GoBD (§146 Abs. 4 AO, Rz. 64): Store.setAsync() ist ein reiner Schreibpfad ohne
            // Protokollierung — anders als Store.savePurchase(). Ohne diesen Block entstanden hier
            // beliebig viele Einkäufe (= Betriebsausgaben) OHNE eine Zeile im Änderungsprotokoll.
            // In einer Betriebsprüfung ist genau das die Lücke, die auffällt: die Hash-Kette ist
            // intakt, das Protokoll wirkt vollständig, zeigt aber die Massenvorgänge nicht.
            // Fund D2, Steuer-Delta-Audit 2026-08-11.
            if (Store._addAuditEntriesBatch && newRecords.length) {
                Store._addAuditEntriesBatch(newRecords.map(function (r) {
                    return {
                        action: 'erstellt', entityType: 'einkauf', entityId: r.id,
                        oldValues: null, newValues: r,
                        details: 'Einkauf erstellt (Sammel-Erfassung Lager, ' + newRecords.length + ' Artikel)'
                    };
                }));
            }

            Store.addEinkaufsquelle(quelle);
            localStorage.setItem('lager_last_quelle', quelle);

            App.closeModal();
            const mwstInfo  = mwstSatz > 0    ? ` · MwSt ${mwstSatz}%` : '';
            const versandInfo = versandGesamt > 0 ? ` · Versand ${Utils.formatCurrency(versandGesamt)}` : '';
            Utils.showToast(
                `${totalToCreate} Artikel persistiert${validRows.length > 1 ? ` (${validRows.length} Typen)` : ''}${mwstInfo}${versandInfo} · Brutto-EK gespeichert`,
                'success'
            );
            Lager._filters.status = 'verfuegbar';
            renderPage();
            document.getElementById('mainContent').scrollTop = 0;

        } catch(err) {
            console.error('[Bulk] Speicherfehler:', err);
            Utils.showToast('Speichern fehlgeschlagen: ' + (err.message || err.name || err), 'error');
            if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Alle anlegen'; }
        }
    }, 20);
}

// ── Excel-Import ──────────────────────────────────────────────────────────
const ExcelImport = {
    _rows: [],          // geparste Zeilen aus der Excel-Datei
    _columns: [],       // Spalten-Namen (Header)
    _mapping: {},       // Field → ColumnName

    // Erkennt automatisch welche Spalte zu welchem Feld gehört (deutsch + englisch)
    // Fragezeichen werden ignoriert ("was?" → "was", "wo?" → "wo")
    _autoDetect(columns) {
        const lc = c => (c || '').toString().trim().toLowerCase().replace(/\?/g, '');
        const find = (...names) => columns.find(c => names.includes(lc(c))) || '';
        // Zweite Stufe nur fuer die Beschreibung: Kopfzeilen wie "Artikel und Beschreibung"
        // (Kundentabelle 2026-10-20) trafen keinen exakten Namen, die Spalte blieb
        // unzugeordnet und jede Zeile kam ohne Beschreibung an.
        const findTeil = (...teile) => columns.find(c => teile.some(t => lc(c).includes(t))) || '';
        return {
            datum:        find('kaufdatum', 'datum', 'date', 'einkaufsdatum', 'kauf'),
            artikelNr:    find('artikelnummer', 'artikelnr', 'artikel-nr', 'artikel-nr.', 'art.-nr.', 'art-nr', 'artnr', 'sku', 'item number', 'item no', 'nummer', 'produktnr', 'produktnr.', 'produktnummer'),
            marke:        find('marke', 'brand', 'hersteller'),
            artikeltyp:   find('typ', 'artikeltyp', 'kategorie', 'type', 'category'),
            groesse:      find('größe', 'groesse', 'size', 'gr', 'gr.', 'gröse'),
            beschreibung: find('beschreibung', 'description', 'modell', 'name', 'titel', 'title', 'was', 'artikel', 'item', 'produkt', 'bezeichnung')
                          || findTeil('beschreibung', 'bezeichnung'),
            einkaufspreis:find('ek', 'ek-preis', 'einkauf', 'einkaufspreis', 'einkaufskosten', 'preis', 'price', 'cost', 'kaufpreis'),
            quelle:       find('wo', 'quelle', 'source', 'einkaufsquelle', 'händler', 'haendler', 'shop', 'laden'),
            anzahl:       find('anzahl', 'menge', 'quantity', 'qty', 'stück', 'stueck'),
            // Pflichtfeld seit 2026-11-28; fehlt die Spalte, kommt jede Zeile als „unklar“ mit Hinweis
            ustSatz:      find('ust-satz', 'ustsatz', 'ust', 'ust %', 'ust-satz %', 'mwst', 'mwst-satz', 'mwstsatz', 'mwst %', 'steuersatz', 'vat', 'vat rate', 'tax rate'),
            verkaufspreis:find('verkauf', 'verkaufspreis', 'vk', 'vk-preis', 'sale', 'sold', 'erlös', 'erloes', 'umsatz'),
            verkaufsdatum:find('verkaufsdatum', 'verkaufdatum', 'vk-datum', 'sale date', 'saledate', 'sold date'),
            verkaufswo:   find('wo2', 'wohin', 'sold to'),
            // Einzeilen-Format: eigene Spalten fuer Plattform, Gebuehr in EUR und Kaeufer
            verkaufsplattform: find('plattform', 'verkaufsplattform', 'platform'),
            gebuehrEur:   find('gebühr eur', 'gebuehr eur', 'gebühr (eur)', 'gebühr (€)', 'gebühr €', 'plattformgebühr eur', 'plattformgebühr (€)', 'fee eur'),
            kaeufer:      find('käufer', 'kaeufer', 'buyer'),
            // Optionale Ausgaben-/Einnahmen-Posten für die EÜR (€ bzw. %) — nur bei passender Spalte
            versandKaeufer:    find('versand käufer', 'versandkäufer', 'versandkosten käufer', 'versand vom käufer', 'shipping charged'),
            versandVerkaeufer: find('versand', 'porto', 'shipping', 'versandkosten', 'versandkosten verkäufer', 'versand verkäufer'),
            gebuehrProzent:    find('gebühr %', 'gebuehr %', 'provision %', 'fee %', 'plattformgebühr %', 'gebührprozent'),
            // Lagerort, Warenkategorie, Tags, Notizen ("kategorie" bleibt beim Artikeltyp)
            lagerBereich:   find('lagerbereich', 'lagerort', 'bereich', 'lager', 'standort'),
            lagerRegal:     find('regal', 'lagerregal'),
            lagerFach:      find('fach', 'lagerfach'),
            warenkategorie: find('warenkategorie'),
            tags:           find('tags', 'schlagworte', 'schlagwörter', 'stichworte', 'stichwörter'),
            notizen:        find('notizen', 'notiz', 'bemerkung', 'bemerkungen', 'kommentar', 'anmerkung')
        };
    },

    // Findet die echte Header-Zeile (manche Exporte haben Titel-/Legenden-Zeilen darüber).
    // aoa = Array-of-Arrays inkl. Leerzeilen, damit der Index der Tabellenzeile entspricht.
    _findHeaderRow(aoa) {
        const KW = new Set(['marke','brand','hersteller','typ','artikeltyp','kategorie','type','category',
            'größe','groesse','size','beschreibung','description','modell','name','titel','title','was','artikel','bezeichnung',
            'ek','ek-preis','einkauf','einkaufspreis','preis','price','cost','kaufpreis',
            'wo','quelle','source','datum','kaufdatum','date','anzahl','menge','quantity','qty','stück','stueck',
            'artikelnummer','artikelnr','artikel-nr','artikel-nr.','art.-nr.','art-nr','artnr','sku']);
        const clean = c => (c == null ? '' : String(c)).trim().toLowerCase().replace(/\?/g, '');
        const limit = Math.min(aoa.length, 30);
        let best = -1;
        for (let i = 0; i < limit; i++) {
            const cells = (aoa[i] || []).map(clean).filter(Boolean);
            if (cells.length < 2) continue;
            if (cells.some(c => KW.has(c))) return i;          // erste Zeile mit bekanntem Header-Stichwort
            if (best === -1 && cells.length >= 3) best = i;     // Fallback: erste „volle“ Zeile
        }
        return best === -1 ? 0 : best;
    },

    open() {
        // Kein `typeof XLSX`-Guard mehr: die Bibliothek wird seit der Lazy-Load-Umstellung
        // (Utils.ensureXlsx) erst in _handleFile() nachgeladen. Der alte Guard schlug daher
        // beim Oeffnen IMMER zu und der Dialog liess sich gar nicht mehr aufrufen.
        // `_wb` muss mit zurueckgesetzt werden: bleibt die Mappe des vorigen Aufrufs stehen,
        // laedt ein Blattwechsel Daten aus einer Datei, die gar nicht mehr gewaehlt ist.
        this._rows = []; this._columns = []; this._mapping = {}; this._wb = null;

        const body = `
            <div style="display:flex;flex-direction:column;gap:14px;">
                <div style="background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.3);border-radius:8px;padding:12px 16px;font-size:13px;color:var(--text-secondary);">
                    <div style="font-weight:700;color:var(--info);margin-bottom:4px;">Excel-Import</div>
                    <div>Lade eine <strong>.xlsx, .xls oder .csv</strong>-Datei mit deinen Artikeln hoch. Spalten werden automatisch erkannt — du kannst sie zuordnen.
                    Einkauf und Verkauf stehen in <strong>einer Zeile</strong>: ist ein Verkaufspreis eingetragen, gilt der Artikel als verkauft.
                    <a href="#" id="excelVorlageLink">CSV-Vorlage herunterladen</a>
                    Hast du eine eigene <strong>Artikelnummer</strong>-Spalte, wird sie übernommen; sonst vergibt Stackr automatisch fortlaufende Nummern.</div>
                </div>

                <div>
                    <label class="form-label">Datei wählen *</label>
                    <input type="file" class="form-input" id="excelFileInput" accept=".xlsx,.xls,.csv">
                </div>

                <div id="excelSheetSection" style="display:none;">
                    <label class="form-label" for="excelSheetSelect">Tabellenblatt</label>
                    <select class="form-input" id="excelSheetSelect"></select>
                    <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">
                        Stackr wählt das erste Blatt, das wie eine Tabelle aussieht — Anleitungs- und
                        Deckblätter werden übersprungen. Stimmt die Wahl nicht, stell sie hier um.
                    </div>
                </div>

                <div id="excelMappingSection" style="display:none;">
                    <div style="font-weight:700;font-size:13px;margin-bottom:8px;">Spalten-Zuordnung</div>
                    <div id="excelMappingFields"></div>
                </div>

                <div id="excelPreviewSection" style="display:none;">
                    <div style="font-weight:700;font-size:13px;margin-bottom:8px;">Vorschau (erste 10 Zeilen)</div>
                    <div id="excelPreview" style="max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:6px;"></div>
                </div>

                <div id="excelCommonFields" style="display:none;background:var(--bg-secondary);border-radius:8px;padding:12px;">
                    <div style="font-weight:700;font-size:13px;margin-bottom:8px;">Gemeinsame Felder für alle importierten Artikel</div>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="form-label">Datum *</label>
                            <input type="date" class="form-input" id="excelDatum" value="${new Date().toLocaleDateString('sv-SE')}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">Einkaufsquelle</label>
                            <select class="form-select" id="excelQuelle">
                                ${Store.getEinkaufsquellen().map(q => `<option value="${Utils.escapeHtml(q)}">${Utils.escapeHtml(q)}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const footer = `
            <button class="btn" data-action="close-modal">Abbrechen</button>
            <button class="btn btn-primary" id="excelImportBtn" disabled style="min-width:200px;">Importieren</button>
        `;

        App.showModal('Excel-Import', body, footer);

        document.getElementById('excelFileInput').addEventListener('change', e => this._handleFile(e.target.files[0]));
        document.getElementById('excelVorlageLink').addEventListener('click', e => {
            e.preventDefault();
            Utils.downloadFile(LagerImport.vorlageCsv(), 'stackr-lager-vorlage.csv', 'text/csv;charset=utf-8');
        });
        // Datum bestimmt den Dublettenabgleich und die Periodensperre bei Zeilen ohne eigenes Datum.
        document.getElementById('excelDatum').addEventListener('change', () => { if (this._rows.length) this._renderPreview(); });
        document.getElementById('excelImportBtn').addEventListener('click', () => this._import());
    },

    _handleFile(file) {
        if (!file) return;
        // Excel-Bibliothek erst hier nachladen (929 KB) — s. Utils.ensureXlsx.
        Utils.ensureXlsx().then(() => this._handleFileParsed(file))
            .catch(err => Utils.showToast(err.message, 'error'));
    },

    _handleFileParsed(file) {
        const reader = new FileReader();
        reader.onerror = () => Utils.showToast('Datei konnte nicht gelesen werden', 'error');
        reader.onload = (e) => {
            try {
                const wb = XLSX.read(e.target.result, { type: 'array', codepage: ImportKern.csvCodepage(e.target.result) });
                // Mappe merken, damit ein Blattwechsel die Datei nicht neu einlesen muss.
                this._wb = wb;

                // Blattauswahl anbieten, sobald es mehr als eines gibt. Vorher nahm der Import
                // fest SheetNames[0] — an einer echten Datei war das die "ANLEITUNG", und der
                // Toast meldete gruen "17 Zeilen geladen" ueber Fliesstext (Live-Test 1).
                const sel = document.getElementById('excelSheetSelect');
                const vorgabe = Utils.waehleDatenblatt(wb);
                if (sel) {
                    sel.innerHTML = wb.SheetNames
                        .map(n => `<option value="${Utils.escapeHtml(n)}">${Utils.escapeHtml(n)}</option>`).join('');
                    sel.value = vorgabe;
                    sel.onchange = () => this._ladeBlatt(sel.value);
                    document.getElementById('excelSheetSection').style.display =
                        wb.SheetNames.length > 1 ? '' : 'none';
                }
                this._ladeBlatt(vorgabe);
            } catch (err) {
                console.error('[ExcelImport] Parse-Fehler:', err);
                Utils.showToast('Datei konnte nicht gelesen werden: ' + err.message, 'error');
            }
        };
        reader.readAsArrayBuffer(file);
    },

    /** Liest EIN Blatt der gemerkten Mappe ein. Aus _handleFileParsed herausgeloest, damit
     *  ein Blattwechsel im Auswahlfeld nicht die ganze Datei neu einlesen muss. */
    _ladeBlatt(sheetName) {
        const sheet = this._wb && this._wb.Sheets[sheetName];
        if (!sheet) return;
        // 1) Rohe Zeilen lesen, um die echte Header-Zeile zu finden (Leerzeilen behalten → Index = Tabellenzeile)
        const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
        const leer = () => {
            // Der Dialog muss zurueckfallen, sonst steht die Zuordnung des VORIGEN Blattes
            // noch da und der Import-Knopf bleibt aktiv — man importierte sonst das alte Blatt.
            this._rows = []; this._columns = []; this._mapping = {};
            ['excelMappingSection', 'excelPreviewSection', 'excelCommonFields']
                .forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
            const btn = document.getElementById('excelImportBtn');
            if (btn) btn.disabled = true;
            Utils.showToast(`Blatt „${sheetName}“ enthält keine Tabelle`, 'warning');
        };
        if (aoa.length === 0) return leer();
        const hdrIdx = this._findHeaderRow(aoa);
        // 2) Ab erkannter Header-Zeile als Objekte lesen
        const alleZeilen = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false, range: hdrIdx });
        // Vollstaendig leere Zeilen raus. Excel dehnt den benutzten Bereich weit ueber die
        // letzte gefuellte Zeile hinaus: die gemessene Datei meldete "1001 Zeilen geladen" bei
        // 189 echten. Angelegt wurden sie nie (_import verwirft sie mangels Preis), aber die
        // Zahl im Toast war falsch — und ein Zaehler, der luegt, ist genau der Fehler, der
        // beim Buchungen-Import so lange unbemerkt blieb.
        const json = alleZeilen.filter(r => Object.values(r).some(v => String(v == null ? '' : v).trim() !== ''));
        if (json.length === 0) return leer();
        this._rows = json;
        // Zeilennummern wie in der Datei (fuer Meldungen); passt die Zahl nicht, zaehlt LagerImport selbst.
        const nummern = ImportKern.zeilennummern(aoa, hdrIdx);
        this._nummern = nummern.length === json.length ? nummern : null;
        // Nur echte Spalten — leere __EMPTY-Platzhalter (z. B. erste Leerspalte) raus
        this._columns = Object.keys(json[0]).filter(k => k && !/^__EMPTY/.test(k));
        this._mapping = this._autoDetect(this._columns);
        this._renderMapping();
        this._renderPreview();
        document.getElementById('excelMappingSection').style.display = '';
        document.getElementById('excelPreviewSection').style.display = '';
        document.getElementById('excelCommonFields').style.display = '';
        document.getElementById('excelImportBtn').disabled = false;
        Utils.showToast(`${json.length} Zeilen geladen aus ${sheetName}`, 'success');
    },

    _renderMapping() {
        const fields = [
            { key: 'datum',         label: 'Kaufdatum',      required: false },
            { key: 'artikelNr',     label: 'Artikelnummer',  required: false },
            { key: 'marke',         label: 'Marke',          required: false },
            { key: 'artikeltyp',    label: 'Artikeltyp',     required: false },
            { key: 'groesse',       label: 'Größe',          required: false },
            { key: 'beschreibung',  label: 'Beschreibung',   required: false },
            { key: 'einkaufspreis', label: 'EK-Preis *',     required: true  },
            { key: 'quelle',        label: 'Einkaufsquelle', required: false },
            { key: 'anzahl',        label: 'Anzahl',         required: false },
            { key: 'verkaufspreis', label: 'Verkaufspreis',  required: false },
            { key: 'verkaufsdatum', label: 'Verkaufsdatum',  required: false },
            { key: 'verkaufswo',    label: 'Verkauft an / wo',required: false },
            { key: 'verkaufsplattform', label: 'Verkaufsplattform',  required: false },
            { key: 'kaeufer',           label: 'Käufer',             required: false },
            { key: 'gebuehrEur',        label: 'Plattformgebühr (€)', required: false },
            { key: 'versandKaeufer',    label: 'Versand v. Käufer (€)',  required: false },
            { key: 'versandVerkaeufer', label: 'Versandkosten (€)',      required: false },
            { key: 'gebuehrProzent',    label: 'Plattformgebühr (%)',    required: false },
            { key: 'lagerBereich',      label: 'Lagerort: Bereich',      required: false },
            { key: 'lagerRegal',        label: 'Lagerort: Regal',        required: false },
            { key: 'lagerFach',         label: 'Lagerort: Fach',         required: false },
            { key: 'warenkategorie',    label: 'Warenkategorie',         required: false },
            { key: 'tags',              label: 'Tags (Komma-getrennt)',  required: false },
            { key: 'notizen',           label: 'Notizen',                required: false },
            { key: 'ustSatz',           label: 'USt-Satz (19/7/0)',      required: false }
        ];
        const opts = ['<option value="">— nicht zuordnen —</option>',
                      ...this._columns.map(c => `<option value="${Utils.escapeHtml(c)}">${Utils.escapeHtml(c)}</option>`)].join('');

        const html = `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                ${fields.map(f => `
                    <div>
                        <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:3px;">${f.label}</label>
                        <select class="form-select" data-field="${f.key}" style="font-size:12px;padding:5px 8px;">
                            ${opts.replace(`value="${Utils.escapeHtml(this._mapping[f.key] || '')}"`,
                                           `value="${Utils.escapeHtml(this._mapping[f.key] || '')}" selected`)}
                        </select>
                    </div>
                `).join('')}
            </div>
        `;
        document.getElementById('excelMappingFields').innerHTML = html;

        // Mapping-Änderungen tracken
        document.querySelectorAll('[data-field]').forEach(sel => {
            sel.addEventListener('change', () => {
                this._mapping[sel.dataset.field] = sel.value;
                // Warnung und Dublettenpruefung haengen am Mapping — nach dem Umstellen neu rechnen.
                this._renderPreview();
            });
        });
    },

    // Sammelt Artikelnummern-Konflikte der zugeordneten Spalte: schon im Lager vergeben oder
    // innerhalb der Datei doppelt. Bis 2026-08-13 gab es überhaupt keine Duplikatprüfung —
    // der Verkäufe-Import ordnet Artikel über genau diese Nummer zu, bei Duplikaten gewinnt
    // dort still der zuletzt eingelesene Treffer.
    _artNrConflicts() {
        const col = this._mapping.artikelNr;
        if (!col) return { taken: 0, dupes: 0 };
        const existing = new Set(((Store.getAllPurchasesRaw && Store.getAllPurchasesRaw()) || [])
            .map(p => String((p && p.artikelNr) || '').trim()).filter(Boolean));
        const seen = new Set();
        let taken = 0, dupes = 0;
        this._rows.forEach(r => {
            const nr = String(r[col] == null ? '' : r[col]).trim();
            if (!nr) return;
            if (existing.has(nr)) taken++;
            if (seen.has(nr)) dupes++; else seen.add(nr);
        });
        return { taken, dupes };
    },

    // Pruefung der Zeilen (Pflichtfelder, Dubletten, festgeschriebene Periode) — Ergebnis in this._erg.
    _pruefe() {
        const el = id => document.getElementById(id);
        this._erg = LagerImport.einkaufsZeilen(this._rows, this._mapping, {
            datum: (el('excelDatum') || {}).value || new Date().toLocaleDateString('sv-SE'),
            quelle: (el('excelQuelle') || {}).value || '',
            nummern: this._nummern,
            bestand: Store.getAllPurchasesRaw ? Store.getAllPurchasesRaw() : [],
            gesperrt: d => Store.isPeriodLocked(d),
            ustPflicht: d => EinkaufUst.pflicht(d)
        });
        return this._erg;
    },

    _renderPreview() {
        const rows = this._rows.slice(0, 10);
        const c = this._artNrConflicts();
        const erg = this._mapping.einkaufspreis ? this._pruefe() : null;
        const warn = (c.taken + c.dupes) > 0
            ? `<div style="background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.35);border-radius:8px;padding:10px 12px;font-size:12px;line-height:1.5;margin-bottom:8px;">
                   <strong>${c.taken + c.dupes} Artikelnummern kollidieren</strong>
                   (${c.taken} bereits im Lager vergeben, ${c.dupes} doppelt in dieser Datei).
                   Sie bekommen beim Import automatisch ein Suffix (-2, -3, …) und bleiben damit eindeutig —
                   es geht nichts verloren und nichts wird überschrieben.
               </div>`
            : '';
        const html = (erg ? LagerImport.vorschauHtml(erg) : '') + warn + `
            <div style="overflow-x:auto;">
            <table style="width:100%;border-collapse:collapse;font-size:11px;">
                <thead style="background:var(--bg-secondary);position:sticky;top:0;">
                    <tr>${this._columns.map(c => `<th style="padding:5px 8px;text-align:left;border-bottom:1px solid var(--border);font-weight:600;">${Utils.escapeHtml(c)}</th>`).join('')}</tr>
                </thead>
                <tbody>
                    ${rows.map(r => `<tr>${this._columns.map(c => `<td style="padding:4px 8px;border-bottom:1px solid var(--border);">${Utils.escapeHtml(String(r[c] || ''))}</td>`).join('')}</tr>`).join('')}
                </tbody>
            </table>
            </div>
            ${this._rows.length > 10 ? `<div style="padding:8px;text-align:center;font-size:11px;color:var(--text-muted);background:var(--bg-secondary);">… und ${this._rows.length - 10} weitere Zeilen</div>` : ''}
        `;
        document.getElementById('excelPreview').innerHTML = html;
        if (erg) LagerImport.verdrahte(document.getElementById('excelPreview'), erg);
    },

    async _import() {
        const datum = document.getElementById('excelDatum').value;
        const quelle = document.getElementById('excelQuelle').value || '';
        const btn = document.getElementById('excelImportBtn');

        if (!datum) { Utils.showToast('Bitte Datum angeben', 'warning'); return; }
        if (!this._mapping.einkaufspreis) {
            Utils.showToast('Bitte mindestens "EK-Preis" zuordnen', 'warning');
            return;
        }

        // Geprueft wird in _pruefe(): Pflichtfelder, Dubletten (vorab abgewaehlt), festgeschriebene Perioden.
        const erg = this._erg || this._pruefe();
        const validRows = LagerImport.ausgewaehlt(erg).map(z => z.row);
        const skipped = erg.fehler.length;
        const dublettenOffen = erg.zeilen.filter(z => z.dublette && !z.importieren).length;

        if (validRows.length === 0) {
            Utils.showToast(erg.zeilen.length ? 'Nichts zu importieren: alle Zeilen sind Dubletten (Haken in der Vorschau setzen, um sie trotzdem zu importieren)' : 'Keine gültigen Zeilen gefunden (EK-Preis + Marke/Beschreibung erforderlich)', 'warning');
            return;
        }

        const totalToCreate = validRows.reduce((s, r) => s + r.anzahl, 0);
        const soldToCreate  = validRows.filter(r => r.verkauft).reduce((s, r) => s + r.anzahl, 0);
        if (!confirm(`${validRows.length} Excel-Zeilen → ${totalToCreate} einzelne Artikel werden angelegt.${soldToCreate > 0 ? `\n\nDavon ${soldToCreate} direkt als „verkauft" markiert (mit Verkaufspreis + Verkaufsdatum).` : ''}${skipped > 0 ? `\n\n${skipped} Zeilen übersprungen (Grund je Zeile in der Vorschau).` : ''}${dublettenOffen > 0 ? `\n${dublettenOffen} Dubletten nicht importiert (bereits im Lager).` : ''}\n\nFortfahren?`)) return;

        btn.disabled = true;
        btn.textContent = 'Importiere…';

        try {
            const sessionId = 'xlsx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
            const existing = Store.getAllPurchasesRaw ? Store.getAllPurchasesRaw() : [];

            const yearMax = {};
            existing.forEach(p => {
                const m = (p.artikelNr || '').match(/^(\d{4})-(\d+)$/);
                if (m) {
                    const y = m[1], n = parseInt(m[2]);
                    if (!yearMax[y] || yearMax[y] < n) yearMax[y] = n;
                }
            });
            // Jede bereits vergebene Nummer — auch frei gewählte, die nicht dem JJJJ-NNN-Muster
            // folgen. Kollidiert eine Nummer aus der Datei, bekommt sie ein Suffix, statt ein
            // zweites Mal zu existieren (der Verkäufe-Import ordnet Artikel darüber zu).
            const usedNrs = new Set(existing.map(p => String((p && p.artikelNr) || '').trim()).filter(Boolean));
            const uniqueNr = wunsch => {
                let nr = wunsch, i = 2;
                while (usedNrs.has(nr)) { nr = wunsch + '-' + i; i++; }
                usedNrs.add(nr);
                return nr;
            };
            const newRecords = [];
            const newSales   = [];
            const existingSales = Store.getAllSalesRaw ? Store.getAllSalesRaw() : [];
            validRows.forEach(row => {
                if (row.marke) Store.addBrand(row.marke);
                if (row.warenkategorie && Store.addWarenkategorie) Store.addWarenkategorie(row.warenkategorie);
                const ry = String(new Date(row.datum).getFullYear());   // Artikel-Nr. pro Jahr fortlaufend
                if (!yearMax[ry]) yearMax[ry] = 0;
                const unitIds = [];
                for (let j = 0; j < row.anzahl; j++) {
                    // Eigene Nummer aus der Tabelle hat Vorrang; bei Menge > 1 zählt ein Suffix
                    // hoch, genau wie bei der Bulk-Anlage. Ohne eigene Nummer bleibt es beim
                    // automatischen JJJJ-NNN.
                    let artNr;
                    if (row.artikelNr) {
                        artNr = uniqueNr(row.anzahl > 1 ? row.artikelNr + '-' + (j + 1) : row.artikelNr);
                    } else {
                        do { yearMax[ry]++; artNr = `${ry}-${String(yearMax[ry]).padStart(3, '0')}`; }
                        while (usedNrs.has(artNr));
                        usedNrs.add(artNr);
                    }
                    const record = {
                        datum:         row.datum,
                        marke:         row.marke,
                        artikeltyp:    row.artikeltyp,
                        groesse:       row.groesse,
                        beschreibung:  row.beschreibung,
                        einkaufspreis: row.einkaufspreis,
                        anzahl:        1,
                        einkaufsquelle: row.einkaufsquelle,
                        status:        row.verkauft ? 'verkauft' : 'verfuegbar',
                        sessionId,
                        artikelNr:     artNr,
                        lagerort:      Object.assign({}, row.lagerort),
                        warenkategorie: row.warenkategorie,
                        tags:          row.tags.slice(),
                        notizen:       row.notizen
                    };
                    if (row.ustSatz !== undefined) record.ustSatz = row.ustSatz;
                    // EINDEUTIGE ID vergeben (sonst kollidieren UI-Selektionen)
                    record.id = Store.generateId();
                    record.createdAt = new Date().toISOString();
                    if (Store._stampRecord) Store._stampRecord(record);
                    newRecords.push(record);
                    unitIds.push(record.id);
                }

                // Verkauft? → verlinkten Verkaufs-Datensatz anlegen (Preis = Gesamterlös der Zeile)
                if (row.verkauft) {
                    const sale = {
                        datum:            row.verkaufsdatum || row.datum,
                        verkaufsplattform: row.verkaufsplattform || row.verkaufswo || 'Sonstiges',
                        verkaufspreis:    row.verkaufspreis,
                        versandkostenKaeufer:    row.versandKaeufer,
                        plattformgebuehrProzent: row.gebuehrProzent,
                        versandkostenVerkaufer:  row.versandVerkaeufer,
                        kaeufer:          row.kaeufer || row.verkaufswo || '',
                        notizen:          'Excel-Import',
                        marke:            row.marke,
                        artikeltyp:       row.artikeltyp,
                        groesse:          row.groesse,
                        beschreibung:     row.beschreibung,
                        sessionId
                    };
                    if (unitIds.length === 1) sale.purchaseId = unitIds[0];
                    else                      sale.purchaseIds = unitIds;
                    sale.id = Store.generateId();
                    sale.createdAt = new Date().toISOString();
                    if (Store._stampRecord) Store._stampRecord(sale);
                    newSales.push(sale);
                    const plattform = row.verkaufsplattform || row.verkaufswo;
                    if (plattform) Store.addPlatform && Store.addPlatform(plattform);
                }
            });

            await Store.setAsync('purchases', [...existing, ...newRecords]);
            if (newSales.length) await Store.setAsync('sales', [...existingSales, ...newSales]);
            [...new Set(validRows.map(r => r.einkaufsquelle).filter(Boolean))].forEach(q => Store.addEinkaufsquelle(q));

            // GoBD (Rz.64): jeden importierten Datensatz einzeln & unveränderlich protokollieren (Hash-Chain, eine Schreiboperation)
            if (Store._addAuditEntriesBatch) {
                const auditItems = [];
                newRecords.forEach(r => auditItems.push({
                    action: 'erstellt', entityType: 'einkauf', entityId: r.id,
                    oldValues: null, newValues: r,
                    details: `Einkauf erstellt (Excel-Import ${sessionId})`
                }));
                newSales.forEach(s => auditItems.push({
                    action: 'erstellt', entityType: 'verkauf', entityId: s.id,
                    oldValues: null, newValues: s,
                    details: `Verkauf erstellt (Excel-Import ${sessionId})`
                }));
                Store._addAuditEntriesBatch(auditItems);
            }

            const bericht = erg.fehler.length > 0 || dublettenOffen > 0 || LagerImport.hinweise(erg).length > 0;
            if (bericht) LagerImport.zeigeBericht('Import-Ergebnis', erg, `${totalToCreate} Artikel importiert${soldToCreate > 0 ? ` (${soldToCreate} als verkauft)` : ''}`);
            else App.closeModal();
            Utils.showToast(`${totalToCreate} Artikel aus Excel importiert${soldToCreate > 0 ? ` · ${soldToCreate} als verkauft` : ''}${skipped > 0 ? ` · ${skipped} übersprungen` : ''}`, 'success');
            Lager._filters.status = '';
            renderPage();
            document.getElementById('mainContent').scrollTop = 0;

            // §19 UStG: nach Import mit Verkäufen Umsatzgrenze prüfen (Bulk umgeht sonst saveSale-Check)
            if (newSales.length && window.App && typeof App._checkUstThreshold === 'function') {
                setTimeout(() => App._checkUstThreshold(), 400);
            }

        } catch (err) {
            console.error('[ExcelImport] Speicherfehler:', err);
            Utils.showToast('Import fehlgeschlagen: ' + err.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Importieren';
        }
    }
};
window.ExcelImport = ExcelImport;

// ── Verkäufe-Import (CSV von Vinted, eBay, etc.) ──────────────────────────
const SalesImport = {
    _rows: [],
    _columns: [],
    _mapping: {},
    _platform: 'Vinted',

    // Plattform-spezifische Auto-Detection (Vinted/eBay/generisch)
    // Spaltennamen aus docs/IMPORT-FORMATE.md gelten auf jeder Plattform; Plattform-Treffer haben Vorrang.
    _autoDetect(columns, platform) {
        const m = this._autoDetectPlattform(columns, platform);
        const lc = c => (c || '').toString().trim().toLowerCase();
        const find = (...names) => columns.find(c => names.includes(lc(c))) || '';
        const doku = { gebuehr: find('gebühr (€)', 'gebühr eur', 'gebühr'), versandKaeufer: find('versand käufer'), versandVk: find('versand verkäufer'), kaeufer: find('käufer') };
        Object.keys(doku).forEach(k => { if (!m[k]) m[k] = doku[k]; });
        return m;
    },

    _autoDetectPlattform(columns, platform) {
        const lc = c => (c || '').toString().trim().toLowerCase();
        const find = (...names) => columns.find(c => names.includes(lc(c))) || '';

        if (platform === 'Vinted') {
            return {
                datum:          find('date', 'datum', 'sale date', 'sold on', 'verkaufsdatum', 'order date'),
                beschreibung:   find('item title', 'titel', 'title', 'item', 'artikel'),
                preis:          find('item price', 'price', 'preis', 'sold for', 'item value'),
                gebuehr:        find('buyer protection fee', 'protection fee', 'fee', 'gebühr', 'commission'),
                versandKaeufer: find('postage', 'shipping', 'versand', 'porto', 'shipping cost'),
                versandVk:      find('seller postage', 'meine versandkosten', 'shipping cost (seller)'),
                kaeufer:        find('buyer', 'käufer', 'username', 'buyer username')
            };
        }
        if (platform === 'eBay') {
            return {
                datum:          find('sale date', 'sold date', 'order date', 'datum'),
                beschreibung:   find('item title', 'item', 'titel', 'title'),
                preis:          find('sold for', 'item price', 'sale price', 'price'),
                gebuehr:        find('final value fee', 'ebay fee', 'gebühr', 'fees', 'fee'),
                versandKaeufer: find('shipping and handling', 'shipping', 'versand', 'porto'),
                versandVk:      find('shipping cost', 'meine versandkosten'),
                kaeufer:        find('buyer username', 'buyer', 'käufer', 'username')
            };
        }
        // Generic
        return {
            datum:          find('datum', 'date', 'sale date'),
            beschreibung:   find('artikel', 'item', 'beschreibung', 'title', 'titel'),
            preis:          find('preis', 'price', 'verkaufspreis', 'amount'),
            gebuehr:        find('gebühr', 'fee', 'fees', 'commission'),
            versandKaeufer: find('versand', 'shipping', 'porto'),
            versandVk:      find('versand verkäufer', 'shipping cost (seller)'),
            kaeufer:        find('käufer', 'buyer', 'username')
        };
    },

    open() {
        // s. ExcelImport.open(): Guard entfernt, XLSX kommt lazy in _handleFile().
        this._rows = []; this._columns = []; this._mapping = {}; this._platform = 'Vinted';

        const body = `
            <div style="display:flex;flex-direction:column;gap:14px;">
                <div style="background:rgba(34,197,94,.08);border:1px solid rgba(34,197,94,.3);border-radius:8px;padding:12px 16px;font-size:13px;color:var(--text-secondary);">
                    <div style="font-weight:700;color:var(--success);margin-bottom:4px;">Verkäufe-Import</div>
                    <div>Lade die <strong>Verkaufshistorie</strong> deiner Plattform als CSV/Excel-Datei hoch. Die Verkäufe werden direkt in Buchungen gespeichert. <br>
                    <strong>Tipp:</strong> Wenn die Artikel-Nr. (<code>2026-042</code> oder deine eigene, z.&nbsp;B. <code>SV-1042</code>) im Titel steht, wird der Verkauf automatisch dem Lager-Artikel zugeordnet.</div>
                </div>

                <div class="form-row">
                    <div class="form-group">
                        <label class="form-label">Plattform *</label>
                        <select class="form-select" id="salesPlatform">
                            <option value="Vinted" selected>Vinted</option>
                            <option value="eBay">eBay</option>
                            <option value="Mercari">Mercari</option>
                            <option value="Etsy">Etsy</option>
                            <option value="Depop">Depop</option>
                            <option value="Sonstige">Sonstige</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label class="form-label">Eigene Plattform</label>
                        <input type="text" class="form-input" id="salesCustomPlatform" placeholder="(falls Sonstige)" disabled>
                    </div>
                </div>

                <div>
                    <label class="form-label">Datei wählen *</label>
                    <input type="file" class="form-input" id="salesFileInput" accept=".csv,.xlsx,.xls">
                </div>

                <div id="salesMappingSection" style="display:none;">
                    <div style="font-weight:700;font-size:13px;margin-bottom:8px;">Spalten-Zuordnung</div>
                    <div id="salesMappingFields"></div>
                </div>

                <div id="salesPreviewSection" style="display:none;">
                    <div style="font-weight:700;font-size:13px;margin-bottom:8px;">Vorschau (erste 8 Zeilen — geparst)</div>
                    <div id="salesPreview" style="max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:6px;"></div>
                    <div id="salesStats" style="margin-top:8px;font-size:12px;color:var(--text-secondary);"></div>
                </div>
            </div>
        `;

        const footer = `
            <button class="btn" data-action="close-modal">Abbrechen</button>
            <button class="btn btn-primary" id="salesImportBtn" disabled style="min-width:200px;">Importieren</button>
        `;

        App.showModal('Verkäufe-Import (CSV)', body, footer);

        // Plattform-Wechsel
        document.getElementById('salesPlatform').addEventListener('change', (e) => {
            this._platform = e.target.value;
            const customField = document.getElementById('salesCustomPlatform');
            customField.disabled = e.target.value !== 'Sonstige';
            if (this._columns.length > 0) {
                this._mapping = this._autoDetect(this._columns, this._platform);
                this._renderMapping();
                this._renderPreview();
            }
        });

        document.getElementById('salesFileInput').addEventListener('change', e => this._handleFile(e.target.files[0]));
        document.getElementById('salesImportBtn').addEventListener('click', () => this._import());
    },

    _handleFile(file) {
        if (!file) return;
        // Excel-Bibliothek erst hier nachladen (929 KB) — s. Utils.ensureXlsx.
        Utils.ensureXlsx().then(() => this._handleFileParsed(file))
            .catch(err => Utils.showToast(err.message, 'error'));
    },

    _handleFileParsed(file) {
        const reader = new FileReader();
        reader.onerror = () => Utils.showToast('Datei konnte nicht gelesen werden', 'error');
        reader.onload = (e) => {
            try {
                const wb = XLSX.read(e.target.result, { type: 'array', codepage: ImportKern.csvCodepage(e.target.result) });
                // Nicht mehr fest SheetNames[0] — s. Utils.waehleDatenblatt.
                const sheetName = Utils.waehleDatenblatt(wb);
                const sheet = wb.Sheets[sheetName];
                const json = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
                if (json.length === 0) {
                    Utils.showToast('Datei enthält keine Daten', 'warning');
                    return;
                }
                this._rows = json;
                // Zeilennummern wie in der Datei (Kopfzeile = Zeile 1); passt die Zahl nicht, zaehlt LagerImport selbst.
                const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
                const nummern = ImportKern.zeilennummern(aoa, 0);
                this._nummern = nummern.length === json.length ? nummern : null;
                this._columns = Object.keys(json[0]);
                this._mapping = this._autoDetect(this._columns, this._platform);
                this._renderMapping();
                this._renderPreview();
                document.getElementById('salesMappingSection').style.display = '';
                document.getElementById('salesPreviewSection').style.display = '';
                document.getElementById('salesImportBtn').disabled = false;
                Utils.showToast(`${json.length} Zeilen geladen`, 'success');
            } catch (err) {
                console.error('[SalesImport] Parse-Fehler:', err);
                Utils.showToast('Datei konnte nicht gelesen werden: ' + err.message, 'error');
            }
        };
        reader.readAsArrayBuffer(file);
    },

    _renderMapping() {
        const fields = [
            { key: 'datum',          label: 'Datum *',                req: true  },
            { key: 'beschreibung',   label: 'Artikel / Titel',        req: false },
            { key: 'preis',          label: 'Verkaufspreis (€) *',    req: true  },
            { key: 'gebuehr',        label: 'Plattform-Gebühr (€)',   req: false },
            { key: 'versandKaeufer', label: 'Versand Käufer (€)',     req: false },
            { key: 'versandVk',      label: 'Versand Verkäufer (€)',  req: false },
            { key: 'kaeufer',        label: 'Käufer / Username',      req: false }
        ];
        const optHtml = (selected) =>
            ['<option value="">— nicht zuordnen —</option>',
             ...this._columns.map(c => `<option value="${Utils.escapeHtml(c)}" ${c === selected ? 'selected' : ''}>${Utils.escapeHtml(c)}</option>`)
            ].join('');

        const html = `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                ${fields.map(f => `
                    <div>
                        <label style="font-size:11px;color:var(--text-secondary);display:block;margin-bottom:3px;">${f.label}</label>
                        <select class="form-select sales-map" data-field="${f.key}" style="font-size:12px;padding:5px 8px;">
                            ${optHtml(this._mapping[f.key])}
                        </select>
                    </div>
                `).join('')}
            </div>
        `;
        document.getElementById('salesMappingFields').innerHTML = html;
        document.querySelectorAll('.sales-map').forEach(sel => {
            sel.addEventListener('change', () => {
                this._mapping[sel.dataset.field] = sel.value;
                this._renderPreview();
            });
        });
    },

    // Findet die Artikelnummer im Verkaufstitel. Die alte reine Regex /\d{4}-\d{3,}/ kannte nur
    // automatisch vergebene Nummern — seit der Excel-Import eigene Nummern übernimmt (z. B.
    // "SV-1042"), muss auch dagegen abgeglichen werden. Längste Nummer zuerst, damit
    // "2026-0421" nicht von "2026-042" geschlagen wird; Treffer nur an Wortgrenzen.
    _makeArtNrMatcher(artNrMap) {
        const known = Object.keys(artNrMap).sort((a, b) => b.length - a.length);
        const regex = /\b\d{4}-\d{3,}\b/;
        return titel => {
            const t = String(titel || '').toUpperCase();
            const m = t.match(regex);
            if (m && artNrMap[m[0]]) return m[0];
            for (let i = 0; i < known.length; i++) {
                const nr = known[i];
                if (nr.length < 3) continue;            // zu kurz → zu viele Zufallstreffer
                const at = t.indexOf(nr);
                if (at === -1) continue;
                const before = at === 0 ? '' : t[at - 1];
                const after  = t[at + nr.length] || '';
                if (/[A-Z0-9]/.test(before) || /[A-Z0-9]/.test(after)) continue;
                return nr;
            }
            return null;
        };
    },

    _plattform() {
        if (this._platform !== 'Sonstige') return this._platform;
        const custom = ((document.getElementById('salesCustomPlatform') || {}).value || '').trim();
        return custom || 'Sonstige';
    },

    // Pruefung der Zeilen (Pflichtfelder, Dubletten, festgeschriebene Periode) — Ergebnis in this._erg.
    _pruefe() {
        const purchases = Store.getPurchases(true);
        const artNrMap = {};
        purchases.forEach(p => { if (p.artikelNr && !p.storniert) artNrMap[String(p.artikelNr).toUpperCase()] = p; });
        this._erg = LagerImport.verkaufsZeilen(this._rows, this._mapping, {
            plattform: this._plattform(),
            nummern: this._nummern,
            purchases: Store.getAllPurchasesRaw ? Store.getAllPurchasesRaw() : purchases,
            sales: Store.getAllSalesRaw ? Store.getAllSalesRaw() : [],
            gesperrt: d => Store.isPeriodLocked(d),
            // Entscheidung des Users: Liegt nur die PERIODE fest, darf der Lagerstatus trotzdem auf
            // 'verkauft' (Betrag/Datum bleiben). Storniert, gegengebucht oder manuell gesperrt bleibt gesperrt:
            // isLocked ohne Datum prueft genau diese Faelle, aber nicht die Periode.
            einkaufGesperrt: p => Store.isLocked(Object.assign({}, p, { datum: '', anschaffungsdatum: '' })),
            findArtNr: this._makeArtNrMatcher(artNrMap),
            artNrMap
        });
        return this._erg;
    },

    // Geparste Vorschau mit erkannter Artikel-Nr-Zuordnung
    _renderPreview() {
        const purchases = Store.getPurchases ? Store.getPurchases(true) : [];
        const artNrMap = {};
        purchases.forEach(p => { if (p.artikelNr) artNrMap[String(p.artikelNr).toUpperCase()] = p; });
        const findArtNr = this._makeArtNrMatcher(artNrMap);

        const get = (row, field) => {
            const col = this._mapping[field];
            return col ? row[col] : '';
        };

        const parsed = this._rows.slice(0, 8).map(r => {
            const datum = ImportKern.datum(get(r, 'datum'));
            const beschr = String(get(r, 'beschreibung') || '').trim();
            const preis = ImportKern.zahl(get(r, 'preis'));
            const gebuehr = ImportKern.zahl(get(r, 'gebuehr'));
            const vsk = ImportKern.zahl(get(r, 'versandKaeufer'));
            const vskVk = ImportKern.zahl(get(r, 'versandVk'));
            const kaeufer = String(get(r, 'kaeufer') || '').trim();

            const matchNr = findArtNr(beschr);

            return { datum, beschr, preis, gebuehr, vsk, vskVk, kaeufer, matchNr };
        });

        const fmt = v => Utils.formatCurrency(v);
        const html = `
            <div style="overflow-x:auto;">
            <table style="width:100%;border-collapse:collapse;font-size:11px;">
                <thead style="background:var(--bg-secondary);position:sticky;top:0;">
                    <tr>
                        <th style="padding:5px 8px;text-align:left;border-bottom:1px solid var(--border);font-weight:600;">Datum</th>
                        <th style="padding:5px 8px;text-align:left;border-bottom:1px solid var(--border);font-weight:600;">Artikel</th>
                        <th style="padding:5px 8px;text-align:right;border-bottom:1px solid var(--border);font-weight:600;">Preis</th>
                        <th style="padding:5px 8px;text-align:right;border-bottom:1px solid var(--border);font-weight:600;">Gebühr</th>
                        <th style="padding:5px 8px;text-align:right;border-bottom:1px solid var(--border);font-weight:600;">Versand K.</th>
                        <th style="padding:5px 8px;text-align:left;border-bottom:1px solid var(--border);font-weight:600;">Käufer</th>
                        <th style="padding:5px 8px;text-align:left;border-bottom:1px solid var(--border);font-weight:600;">Lager-Match</th>
                    </tr>
                </thead>
                <tbody>
                    ${parsed.map(p => `
                        <tr>
                            <td style="padding:4px 8px;border-bottom:1px solid var(--border);${p.datum ? '' : 'color:var(--danger);'}">${p.datum || 'ungültig'}</td>
                            <td style="padding:4px 8px;border-bottom:1px solid var(--border);max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${Utils.escapeHtml(p.beschr)}">${Utils.escapeHtml(p.beschr || '—')}</td>
                            <td style="padding:4px 8px;border-bottom:1px solid var(--border);text-align:right;${p.preis > 0 ? '' : 'color:var(--danger);'}">${p.preis > 0 ? fmt(p.preis) : '0'}</td>
                            <td style="padding:4px 8px;border-bottom:1px solid var(--border);text-align:right;">${p.gebuehr > 0 ? fmt(p.gebuehr) : '—'}</td>
                            <td style="padding:4px 8px;border-bottom:1px solid var(--border);text-align:right;">${p.vsk > 0 ? fmt(p.vsk) : '—'}</td>
                            <td style="padding:4px 8px;border-bottom:1px solid var(--border);">${Utils.escapeHtml(p.kaeufer || '—')}</td>
                            <td style="padding:4px 8px;border-bottom:1px solid var(--border);">${p.matchNr ? `<span class="badge badge-success" style="font-size:9px;">✓ ${p.matchNr}</span>` : '<span style="color:var(--text-muted);">—</span>'}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
            </div>
            ${this._rows.length > 8 ? `<div style="padding:8px;text-align:center;font-size:11px;color:var(--text-muted);background:var(--bg-secondary);">… und ${this._rows.length - 8} weitere Zeilen</div>` : ''}
        `;
        document.getElementById('salesPreview').innerHTML = html;

        // Statistik, Dubletten und uebersprungene Zeilen
        const erg = (this._mapping.datum && this._mapping.preis) ? this._pruefe() : null;
        const stats = document.getElementById('salesStats');
        if (!erg) { stats.innerHTML = ''; return; }
        const totalMatched = erg.zeilen.filter(z => z.purchase).length;
        const gesperrtN = erg.zeilen.filter(z => z.statusGesperrt).length;
        stats.innerHTML = LagerImport.vorschauHtml(erg) +
            `<div><strong>${totalMatched}</strong> automatisch dem Lager zugeordnet</div>` +
            (gesperrtN ? `<div style="color:var(--warning);">${gesperrtN} davon mit gesperrtem Einkauf (gegengebucht/manuell gesperrt): Status bleibt unverändert (GoBD).</div>` : '');
        LagerImport.verdrahte(stats, erg);
    },

    async _import() {
        const get = (row, field) => {
            const col = this._mapping[field];
            return col ? row[col] : '';
        };

        const plattform = this._plattform();

        if (!this._mapping.datum || !this._mapping.preis) {
            Utils.showToast('Bitte Datum und Verkaufspreis zuordnen', 'warning');
            return;
        }

        // Geprueft wird in _pruefe(): Pflichtfelder, Dubletten (vorab abgewaehlt), festgeschriebene Perioden.
        const erg = this._erg || this._pruefe();
        const gewaehlt = LagerImport.ausgewaehlt(erg);
        const skipped = erg.fehler.length;
        const dublettenOffen = erg.zeilen.filter(z => z.dublette && !z.importieren).length;
        const newSales = [];
        const updatedPurchases = new Set(); // IDs deren Status auf 'verkauft' gesetzt wird
        let matched = 0;
        gewaehlt.forEach(z => {
            const sale = z.sale;
            sale.id = 'sale_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
            if (Store._stampRecord) Store._stampRecord(sale);
            newSales.push(sale);
            if (z.purchase) {
                matched++;
                if (!z.statusGesperrt) updatedPurchases.add(z.purchase.id);
            }
        });

        if (newSales.length === 0) {
            Utils.showToast(erg.zeilen.length ? 'Nichts zu importieren: alle Zeilen sind Dubletten (Haken in der Vorschau setzen, um sie trotzdem zu importieren)' : 'Keine gültigen Verkäufe zum Importieren', 'warning');
            return;
        }

        const total = newSales.length;
        if (!confirm(`${total} Verkäufe werden gebucht (${matched} mit Lager-Match, ${total - matched} manuell).${skipped > 0 ? `\n${skipped} Zeilen übersprungen (Grund je Zeile in der Vorschau).` : ''}${dublettenOffen > 0 ? `\n${dublettenOffen} Dubletten nicht importiert (bereits gebucht).` : ''}\n\nFortfahren?`)) return;

        const btn = document.getElementById('salesImportBtn');
        btn.disabled = true;
        btn.textContent = 'Importiere…';

        try {
            // Verkäufe persistieren
            const existingSales = Store.get('sales') || [];
            await Store.setAsync('sales', [...existingSales, ...newSales]);

            // GoBD (§146 Abs. 4 AO, Rz. 64) — Fund D2, Steuer-Delta-Audit 2026-08-11.
            // setAsync() protokolliert nicht. Hier entstehen Betriebs-EINNAHMEN, also der
            // steuerlich empfindlichste Datentyp überhaupt; ohne Protokolleintrag fehlten im
            // Änderungsprotokoll genau die umsatzstärksten Vorgänge.
            const auditItems = newSales.map(function (s) {
                return {
                    action: 'erstellt', entityType: 'verkauf', entityId: s.id,
                    oldValues: null, newValues: s,
                    details: 'Verkauf erstellt (Verkaufs-Import, ' + newSales.length + ' Zeilen)'
                };
            });

            // Status der gematchten Artikel auf 'verkauft' setzen
            if (updatedPurchases.size > 0) {
                const allPurchases = Store.getPurchases(true);
                allPurchases.forEach(p => {
                    if (updatedPurchases.has(p.id)) {
                        // Vorher-Wert für das Protokoll festhalten, bevor er überschrieben wird —
                        // ein Statuswechsel ohne oldValues ist im Protokoll nicht nachvollziehbar.
                        const vorher = { id: p.id, status: p.status };
                        p.status = 'verkauft';
                        if (Store._stampRecord) Store._stampRecord(p);
                        auditItems.push({
                            action: 'status_geaendert', entityType: 'einkauf', entityId: p.id,
                            oldValues: vorher, newValues: { id: p.id, status: 'verkauft' },
                            details: 'Status → verkauft (Massen-Statuswechsel aus Verkaufs-Import)' +
                                (Store.isPeriodLocked(p.datum) ? ' — Einkauf in festgeschriebener Periode, nur der Status wurde geändert' : '')
                        });
                    }
                });
                await Store.setAsync('purchases', allPurchases);
            }
            // Ein Batch-Aufruf für beides: die Hash-Kette bleibt gültig (jeder prevHash =
            // checksum des Vorgängers), und es entsteht nur EINE Schreiboperation.
            if (Store._addAuditEntriesBatch && auditItems.length) Store._addAuditEntriesBatch(auditItems);

            if (skipped > 0 || dublettenOffen > 0) LagerImport.zeigeBericht('Import-Ergebnis', erg, `${total} Verkäufe importiert (${matched} mit Lager-Match)`);
            else App.closeModal();
            Utils.showToast(`${total} Verkäufe importiert · ${matched} Lager-Artikel als verkauft markiert`, 'success');
            renderPage();
        } catch (err) {
            console.error('[SalesImport] Fehler:', err);
            Utils.showToast('Import fehlgeschlagen: ' + err.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Importieren';
        }
    }
};
window.SalesImport = SalesImport;

// ── Start ─────────────────────────────────────────────────────────────────
async function lagerBoot() {
    // Company-Prefix setzen — muss VOR initMainIDB und renderPage passieren,
    // damit alle Store-Zugriffe die richtigen company-namespaced Keys nutzen
    const activeCompanyId = localStorage.getItem('oyi_active_company') || '';
    Store.setCompany(activeCompanyId);

    await Store.initMainIDB();
    renderPage();

    // Wrap modal-trigger so they auto-close Buchungen-Tab if open
    const wrap = (fn) => () => { ensureLagerTab(); fn(); };

    document.getElementById('neuArtikelBtn').addEventListener('click', openNeuArtikelModal); // header bleibt direkt
    document.getElementById('sidebarNeuArtikel').addEventListener('click', wrap(openNeuArtikelModal));

    document.getElementById('bulkEinkaufBtn').addEventListener('click', openBulkArtikelModal); // header
    document.getElementById('sidebarBulkEinkauf').addEventListener('click', wrap(openBulkArtikelModal));

    document.getElementById('lagerExportBtn').addEventListener('click', () => Lager.openExportModal());
    document.getElementById('lagerKategorienBtn').addEventListener('click', openKategorienModal);
    document.getElementById('lagerStatusBtn').addEventListener('click', openStatusModal);

    document.getElementById('sidebarExcelImport').addEventListener('click', wrap(() => ExcelImport.open()));
    const salesBtn = document.getElementById('sidebarSalesImport');
    if (salesBtn) salesBtn.addEventListener('click', wrap(() => SalesImport.open()));

    // Speicher-Status (Browser-Quota) anzeigen
    if (navigator.storage && navigator.storage.estimate) {
        navigator.storage.estimate().then(est => {
            const el = document.getElementById('storageStatus');
            if (!el || !est.quota) return;
            const used = (est.usage  / 1024 / 1024).toFixed(1);
            const tot  = (est.quota  / 1024 / 1024).toFixed(0);
            const pct  = (est.usage / est.quota * 100).toFixed(1);
            const color = pct > 80 ? 'var(--danger)' : pct > 50 ? 'var(--warning)' : 'var(--text-muted)';
            el.innerHTML = `<span style="color:${color};">${used} / ${tot} MB (${pct}%)</span>`;
        }).catch(() => {});
    }

    // Zurück-Button in Buchungen-Ansicht
    document.getElementById('buchZurueckBtn').addEventListener('click', () => {
        LagerPage.switchTab('lager');
        renderPage();
    });
}

// Whop-Gate: erst nach gültiger Membership booten (standalone-Seite hatte bisher keinen Check)
if (typeof AuthUI !== 'undefined' && AuthUI.boot) {
    App._continueAfterAuth = lagerBoot;
    AuthUI.boot();
} else {
    lagerBoot();
}


// ── data-action-Registrierung (CSP: keine Inline-Handler) ──
if (window.Actions) Actions.register({
    'lgp-tab':              function (tab) { LagerPage.switchTab(tab); },
    'lgp-plattform':        function () { LagerPage._onPlattformChange(); },
    'lgp-calc-netto':       function () { LagerPage._calcNetto(); },
    'lgp-foto':             function () { document.getElementById('neuFotoInput').click(); },
    'lgp-bulk-summary':     function () { _updateBulkSummary(); },
    'lgp-bulk-mwst':        function (satz) { _setBulkMwst(satz); },
    'lgp-bulk-mwst-custom': function () { _onBulkMwstCustom(); },
    'lgp-bulk-dup':         function (id) { _bulkDuplicateRow(id); },
    'lgp-bulk-del':         function (id) { _bulkDeleteRow(id); }
});
