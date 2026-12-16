var RechApp = (function() {

    var currentPage = 'dokumente';
    var currentParams = {};

    var pageMap = {
        'rech-dashboard':    RechDashboard,
        'beleg-neu':         RechFormularUi,   // neues Formular (Entwurf/Fertigstellen), ab Task 5b
        'rechnung-neu':      RechFormularUi,
        'angebot-neu':       RechFormularUi,
        'rechnung-edit':     Rechnung,
        'dokumente':         RechListe,
        'einstellungen':     RechEinstellungen,
        'erechnung-empfang': ERechnungImport,
        'kunden':            Kunden,
        'produkte':          Produkte,
        'mahnungen':         Mahnungen,
        'protokoll':         RechProtokoll,
        'testrechnung':      TestRechnung,
        'unternehmensdaten': Unternehmensdaten,
        'wiederkehrend':     Wiederkehrend,
    };

    // Embedded-Modus (in app.html eingebettet als Finanzen-Sub-Tab):
    // RechApp-Nav wird zweite Sub-Nav-Zeile (#rechSubnav) statt eigener Sidebar.
    // Drei Reiter; alle anderen Seiten stehen versteckt in der Leiste, weil redesign-shell
    // die aktive Unterseite dort abliest. "Neu" sitzt als ein Knopf in der Liste.
    var NAV_PAGES = [
        { page:'dokumente',         icon:'ti-folder',           label:'Rechnungen' },
        { page:'kunden',            icon:'ti-users',            label:'Kunden' },
        { page:'einstellungen',     icon:'ti-settings',         label:'Einstellungen' },
        { page:'rech-dashboard',    icon:'ti-layout-dashboard', label:'Dashboard',          versteckt:true },
        { page:'rechnung-neu',      icon:'ti-plus',             label:'Neue Rechnung',      versteckt:true },
        { page:'angebot-neu',       icon:'ti-file-text',        label:'Neues Angebot',      versteckt:true },
        { page:'erechnung-empfang', icon:'ti-file-download',    label:'E-Rechnung',         versteckt:true },
        { page:'produkte',          icon:'ti-package',          label:'Produkte',           versteckt:true },
        { page:'mahnungen',         icon:'ti-alert-triangle',   label:'Mahnungen',          versteckt:true },
        { page:'wiederkehrend',     icon:'ti-repeat',           label:'Wiederkehrend',      versteckt:true },
        { page:'protokoll',         icon:'ti-notebook',         label:'Protokoll',          versteckt:true },
        { page:'unternehmensdaten', icon:'ti-building',         label:'Unternehmensdaten',  versteckt:true },
        { page:'testrechnung',      icon:'ti-flask',            label:'Testrechnung',       versteckt:true },
    ];

    function renderSubnav() {
        var el = document.getElementById('rechSubnav');
        if (!el) return;
        el.innerHTML =
            '<div class="module-subnav-inner">' +
                '<div class="module-subnav-title"><i class="ti ti-file-invoice"></i> Rechnungen</div>' +
                '<div class="module-subnav-tabs">' +
                NAV_PAGES.map(function (p) {
                    return '<button class="msub-tab' + (p.page === currentPage ? ' active' : '') + '" type="button" ' +
                        'data-rech-page="' + p.page + '" data-action="rech-navigate"' + (p.versteckt ? ' hidden' : '') + '>' +
                        '<i class="ti ' + p.icon + '"></i><span>' + p.label + '</span></button>';
                }).join('') +
                '</div>' +
            '</div>';
    }

    // Einstieg aus der Haupt-App (statt boot()): Daten-Setup ohne Standalone-Sidebar.
    function mount() {
        if (typeof CompanyManager !== 'undefined') {
            var activeId = CompanyManager.getActiveId();
            if (activeId) Store.setCompany(activeId);
        }
        if (Store.autoSyncInvoices) Store.autoSyncInvoices();
        checkOverdueInvoices();
        if (typeof Wiederkehrend !== 'undefined') {
            setTimeout(function () { Wiederkehrend.processDueRules(); }, 500);
        }
        renderSubnav();
        navigate('dokumente');
    }

    // ── Unsaved-Changes-Tracking (Muster aus js/app.js) ────────────────────────
    // Ausgerechnet hier liegt das laengste Formular der App (Rechnung mit n Positionen),
    // und ausgerechnet hier gab es bis 2026-08-11 keine Warnung: ein Fehlklick auf die
    // Sub-Nav loeschte alles. Nur echte Eingabefelder zaehlen, SELECTs nicht — die sind
    // ueberwiegend Filter-Controls ohne Speicherbedarf.
    var _formDirty = false;

    function _bindDirtyTracking() {
        var content = document.getElementById('content');
        if (!content || content.dataset.dirtyBound) return;
        content.dataset.dirtyBound = '1';
        var mark = function (e) {
            if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) _formDirty = true;
        };
        content.addEventListener('input', mark);
        content.addEventListener('change', mark);
    }

    function markClean() { _formDirty = false; }

    // Verlassen-Haken: eine Seite kann eine Aufraeumfunktion hinterlegen, die laeuft, wenn der
    // Nutzer sie verlaesst, OHNE ueber "Abbrechen" oder "Speichern" zu gehen. Gebraucht fuer die
    // Lager-Verknuepfungen der Rechnungsmaske: die schreiben sofort in den Store, obwohl die
    // Rechnung noch gar nicht gespeichert ist — wer einfach wegnavigiert, liess den Artikel als
    // verkauft zurueck, ohne dass ihm ein Umsatz gegenuebersteht (01-AUFGABEN.md 1.5).
    // Nur EIN Haken: es ist immer genau eine Seite offen.
    var _leaveHook = null;
    function onLeave(fn) { _leaveHook = fn || null; }
    function _runLeaveHook() {
        if (!_leaveHook) return;
        var fn = _leaveHook;
        _leaveHook = null;   // vor dem Aufruf loeschen, damit ein navigate() darin nicht erneut ausloest
        try { fn(); } catch (e) { /* Aufraeumen darf das Navigieren nie blockieren */ }
    }
    // Tab schliessen / Reload / Sprung aus der Rechnungs-App heraus (Top-Nav ist ein echter
    // Seitenwechsel, kein navigate()). Best effort: der Store schreibt synchron in den Cache und
    // den localStorage-Spiegel, die IndexedDB-Spiegelung kann dabei verloren gehen.
    window.addEventListener('beforeunload', _runLeaveHook);

    // Vierter Weg, und der einzige, den RechApp nicht selbst sieht: die Rechnungs-App laeuft
    // auch EINGEBETTET in app.html als Finanzen-Sub-Tab (js/app.js, pageMap.rechnungen ->
    // RechApp.mount()). Daneben steht die Sidebar von app.html, und die wechselt clientseitig
    // ueber App.navigate() — kein Unload, also kein beforeunload, und RechApp.navigate() laeuft
    // dabei auch nicht. Ohne diesen Ausgang blieb dort genau der Zustand aus 01-AUFGABEN.md 1.5
    // stehen: Lagerartikel verkauft, keine Rechnung, kein Umsatz (Fund 1.6).
    // Der Wirt ruft das; mehrfaches Aufrufen ist harmlos, _runLeaveHook loescht sich selbst.
    function runLeaveHook() { _runLeaveHook(); }

    function navigate(page, params) {
        params = params || {};

        if (_formDirty && page !== currentPage) {
            if (!confirm('Du hast ungespeicherte Eingaben. Seite trotzdem verlassen?')) return;
        }
        _formDirty = false;
        // Erst NACH der Rueckfrage: bleibt der Nutzer auf der Seite, darf nichts aufgeraeumt werden.
        if (page !== currentPage) _runLeaveHook();

        // Vom Formular zur Liste: alter Filterstand darf den neuen Beleg nicht verstecken
        if (page === 'dokumente' && ['beleg-neu', 'rechnung-neu', 'angebot-neu', 'rechnung-edit'].indexOf(currentPage) !== -1) RechListe.zuruecksetzen();

        currentPage = page;
        currentParams = params;

        var module = pageMap[page];
        if (!module) {
            document.getElementById('content').innerHTML = '<div class="empty-state">Seite nicht gefunden.</div>';
            return;
        }

        // Set params based on page
        var renderParams = Object.assign({}, params);
        if (page === 'rechnung-neu') {
            renderParams.typ = 'rechnung';
        } else if (page === 'beleg-neu') {
            renderParams.typ = renderParams.typ || 'rechnung';
        } else if (page === 'angebot-neu') {
            renderParams.typ = 'angebot';
        }

        // Reset views if needed
        if (page === 'kunden' && Kunden.resetView && !params.keepView) {
            Kunden.resetView();
        }

        var content = document.getElementById('content');
        content.innerHTML = module.render(renderParams);
        module.init(renderParams);
        _bindDirtyTracking();
        // Ein frisch gerendertes Formular ist noch sauber — Feldinitialisierung in init()
        // darf nicht als Nutzereingabe zaehlen.
        _formDirty = false;

        // Update sidebar active state
        document.querySelectorAll('.sidebar-link').forEach(function(link) {
            link.classList.remove('active');
            var linkPage = link.getAttribute('data-page');
            if (linkPage === page) {
                link.classList.add('active');
            }
            // Highlight parent for edit pages
            if (page === 'rechnung-edit' && linkPage === 'dokumente') {
                link.classList.add('active');
            }
        });

        // Embedded-Strip Active-State (#rechSubnav) — nur im eingebetteten Modus vorhanden
        document.querySelectorAll('#rechSubnav [data-rech-page]').forEach(function (b) {
            var p = b.getAttribute('data-rech-page');
            b.classList.toggle('active', p === page || (page === 'rechnung-edit' && p === 'dokumente'));
        });

        // Close mobile menu
        closeMobileMenu();

        // Scroll to top
        content.scrollTop = 0;
        window.scrollTo(0, 0);
    }

    var _modalTrigger = null;

    function _modalFocusables(modal) {
        return Array.prototype.slice.call(
            modal.querySelectorAll('button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])')
        ).filter(function(el) { return el.offsetParent !== null || el === document.activeElement; });
    }

    function showModal(title, bodyHtml, footerHtml) {
        var modal = document.getElementById('modal');
        var overlay = document.getElementById('modalOverlay');
        if (overlay && !overlay.classList.contains('active')) {
            _modalTrigger = document.activeElement;
        }

        var html = '<div class="modal-header">';
        html += '<h3 id="modalTitle">' + title + '</h3>';
        html += '<button class="modal-close" id="modalCloseBtn" aria-label="Schließen">&times;</button>';
        html += '</div>';
        html += '<div class="modal-body">' + bodyHtml + '</div>';
        if (footerHtml) {
            html += '<div class="modal-footer">' + footerHtml + '</div>';
        }

        modal.innerHTML = html;
        overlay.classList.add('active');

        document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
        overlay.addEventListener('click', function(e) {
            if (e.target === overlay) closeModal();
        });

        var focusables = _modalFocusables(modal);
        if (focusables.length) focusables[0].focus();
    }

    function closeModal() {
        var overlay = document.getElementById('modalOverlay');
        if (overlay) overlay.classList.remove('active');
        document.getElementById('modal').innerHTML = '';
        if (_modalTrigger && typeof _modalTrigger.focus === 'function') {
            _modalTrigger.focus();
        }
        _modalTrigger = null;
    }

    // Fokus-Trap (Tab bleibt im Modal) + ESC schließt (WCAG 2.4.3/2.1.2)
    document.addEventListener('keydown', function(e) {
        var overlay = document.getElementById('modalOverlay');
        var modalOpen = overlay && overlay.classList.contains('active');
        if (!modalOpen) return;
        var modal = document.getElementById('modal');
        if (e.key === 'Tab') {
            var focusables = _modalFocusables(modal);
            if (!focusables.length) return;
            var first = focusables[0], last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        } else if (e.key === 'Escape') {
            closeModal();
        }
    });

    function closeMobileMenu() {
        var sidebar = document.getElementById('sidebar');
        var overlay = document.getElementById('mobileOverlay');
        if (sidebar) sidebar.classList.remove('sidebar-open');
        if (overlay) overlay.classList.remove('active');
    }

    function checkOverdueInvoices() {
        var invoices = Store.getRechInvoices();
        var today = Utils.todayISO();
        var changed = false;
        invoices.forEach(function(inv) {
            // 'versendet' zaehlt hier mit (nicht nur 'offen'): der Normalfall ist Rechnung
            // erstellt -> verschickt -> bezahlt. Ohne diesen Zweig blieb eine verschickte,
            // ueberfaellige Rechnung fuer immer auf 'versendet' stehen und tauchte nie im
            // Mahnwesen auf (gefunden vom legal-reviewer-Agent, 2026-07-25).
            if ((inv.status === 'offen' || inv.status === 'versendet') && inv.faelligkeit && inv.faelligkeit < today && inv.typ === 'rechnung') {
                inv.status = 'ueberfaellig';
                Store.saveRechInvoice(inv);
                changed = true;
            }
        });
        return changed;
    }

    function showAgbModal(onAccept) {
        var overlay = document.getElementById('modalOverlay');
        var modal = document.getElementById('modal');
        modal.innerHTML = `
            <div class="agb-modal-header">
                <div style="font-size:28px;margin-bottom:8px;color:var(--accent);"><i class="ti ti-clipboard-text"></i></div>
                <h2 style="margin:0 0 4px 0;font-size:20px;">Wichtige Hinweise zur Nutzung</h2>
                <p style="margin:0;color:var(--text-secondary);font-size:13px;">Kurzfassung — es gelten die vollständigen AGB</p>
            </div>
            <div class="agb-scroll-box">
                <p style="margin-top:0;">Es gelten die <strong><a href="../agb.html" target="_blank" rel="noopener">Allgemeinen Geschäftsbedingungen</a></strong>
                und die <a href="../datenschutz.html" target="_blank" rel="noopener">Datenschutzerklärung</a>. Dort stehen
                unter anderem Widerrufsrecht, Zahlungsbedingungen und Kündigung. Diese Übersicht ersetzt sie nicht,
                sondern hebt drei Punkte hervor, die im Alltag am häufigsten zu Missverständnissen führen:</p>

                <h3>Kein steuerlicher oder rechtlicher Rat</h3>
                <p>Stackr ersetzt <strong>keinen Steuerberater</strong>. Alle Auswertungen — EÜR, Umsatzsteuer,
                Gewinn, Margen — sind <strong>unverbindliche Hilfsmittel</strong> und vor der Abgabe an das Finanzamt
                fachlich zu prüfen. Die GoBD-Funktionen (Protokoll, Storno, Prüfsummen) unterstützen dabei,
                garantieren die steuerrechtliche Vollständigkeit aber nicht.</p>

                <h3>Nutzung auf eigenes Risiko</h3>
                <p>Die Software wird ohne Gewährleistung für Fehlerfreiheit bereitgestellt. Der Umfang der Haftung
                ergibt sich aus den AGB; die gesetzlich zwingende Haftung (Vorsatz, grobe Fahrlässigkeit, Körper-
                und Gesundheitsschäden) bleibt davon unberührt.</p>

                <h3>Die Sicherung deiner Daten liegt bei dir</h3>
                <p>Die Buchhaltungsdaten liegen <strong>lokal in deinem Browser</strong> (IndexedDB /
                localStorage). Wird der Browser-Speicher gelöscht, sind sie weg. Lege regelmäßig ein
                verschlüsseltes Backup an oder aktiviere Cloud-Sync — beides unter „Backup &amp; Daten".</p>
            </div>
            <div class="agb-modal-footer">
                <label class="agb-checkbox-label">
                    <input type="checkbox" id="agbCheckbox">
                    <span>Ich habe die <a href="../agb.html" target="_blank" rel="noopener">AGB</a> und die
                    <a href="../datenschutz.html" target="_blank" rel="noopener">Datenschutzerklärung</a> gelesen und akzeptiere sie.</span>
                </label>
                <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px;">
                    <button class="btn btn-danger" id="agbDeclineBtn">Ablehnen</button>
                    <button class="btn btn-primary" id="agbAcceptBtn" disabled>Akzeptieren &amp; Starten</button>
                </div>
            </div>
        `;
        overlay.classList.add('active');

        document.getElementById('agbCheckbox').addEventListener('change', function() {
            document.getElementById('agbAcceptBtn').disabled = !this.checked;
        });
        document.getElementById('agbAcceptBtn').addEventListener('click', function() {
            Utils.setAgbAccepted();
            overlay.classList.remove('active');
            onAccept();
        });
        document.getElementById('agbDeclineBtn').addEventListener('click', function() {
            overlay.classList.remove('active');
            document.getElementById('content').innerHTML = `
                <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:80vh;text-align:center;padding:40px;">
                    <h2>Nutzung nicht möglich</h2>
                    <p style="color:var(--text-secondary);">Die Nutzung ist nur nach Akzeptanz der AGB möglich.</p>
                    <button class="btn btn-primary" style="margin-top:24px;" data-action="reload">Seite neu laden</button>
                </div>`;
        });
    }

    function initApp() {
        // AGB-Pruefung (geteilte Akzeptanz mit dem Hauptmodul ueber localStorage).
        // Utils.agbAccepted() prueft den STAND, nicht nur das Vorhandensein (Fund L2).
        if (!Utils.agbAccepted()) {
            showAgbModal(function() { initApp(); });
            return;
        }

        // Bezahlte Rechnungen automatisch synchronisieren
        Store.autoSyncInvoices();

        // Theme: zentral in js/theme.js (System/Hell/Dunkel, Schluessel oyi_theme).
        // Hier stand bis 2026-08-15 ein eigener Zwei-Zustands-Umschalter auf dem
        // Schluessel 'app_theme'. Er war wirkungslos — die CSS kannte data-theme
        // gar nicht — und wuerde sich jetzt mit dem zentralen Modul beissen.
        if (typeof Theme !== 'undefined') Theme.mount();

        // Check overdue invoices on load
        checkOverdueInvoices();

        // Auto-process due recurring invoices
        if (typeof Wiederkehrend !== 'undefined') {
            setTimeout(function() { Wiederkehrend.processDueRules(); }, 500);
        }

        // Sidebar navigation
        document.querySelectorAll('.sidebar-link').forEach(function(link) {
            link.addEventListener('click', function() {
                var page = this.getAttribute('data-page');
                if (page) navigate(page);
            });
        });

        // Mobile menu — Toggle-Button selbst wird global von page-shell.js (#sidebarToggleBtn)
        // gesteuert; hier nur noch das Schließen per Overlay-Klick (legacy #mobileMenuBtn entfernt,
        // war ein zweiter, redundanter Toggle-Mechanismus, Fund 24 Vollaudit 2026-07-23).
        var mobileOverlay = document.getElementById('mobileOverlay');

        if (mobileOverlay) {
            mobileOverlay.addEventListener('click', closeMobileMenu);
        }

        // Start ist die Rechnungsliste
        navigate('dokumente');
    }

    // Initialize on DOM ready — IndexedDB MUSS vor allem anderen fertig sein,
    // sonst sind _cache leer und alle Daten gehen nach Reload verloren.
    // initWithRecovery() erkennt Datenverlust und stellt automatisch wieder her.
    function boot() {
        // Aktive Firma setzen — MUSS vor initWithRecovery() passieren,
        // damit der richtige namespace-Prefix für alle Datenzugriffe gilt.
        if (typeof CompanyManager !== 'undefined') {
            var activeId = CompanyManager.getActiveId();
            if (activeId) Store.setCompany(activeId);
        }

        Store.initWithRecovery().then(({ lossDetected, recovered }) => {
            initApp();
            if (lossDetected && recovered) {
                setTimeout(() => {
                    const ts = recovered.ts ? new Date(recovered.ts).toLocaleString('de-DE') : '';
                    Utils.showToast(
                        `Daten aus Backup (${recovered.source}${ts ? ' · ' + ts : ''}) wiederhergestellt`,
                        'warning'
                    );
                }, 1000);
            } else if (lossDetected && !recovered) {
                setTimeout(() => {
                    Utils.showToast('Datenverlust erkannt — kein Backup gefunden. Bitte Hauptapp öffnen.', 'error');
                }, 1000);
            }
        });

        // Session-Ende: Datei-Backup erzwingen
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden' && Store.getFsBackupFolderName()) {
                Store.writeFileSystemBackup('session_end_rech');
            }
        });
    }

    // Eingebettet in Haupt-App (app.html hat #moduleSubnav) → NICHT auto-booten;
    // Haupt-App ruft RechApp.mount(). Standalone-Seite → boot() wie gehabt.
    var EMBEDDED = !!document.getElementById('moduleSubnav');
    if (!EMBEDDED) {
        // Whop-Gate: erst nach gültiger Membership booten (standalone-Seite hatte bisher keinen Check)
        if (typeof AuthUI !== 'undefined' && AuthUI.boot) {
            window.App = window.App || {};
            App._continueAfterAuth = boot;
            AuthUI.boot();
        } else {
            // Fail-Closed statt Fail-Open: AuthUI-Script konnte nicht laden (Netzwerk/CDN-Fehler)
            // -> NICHT ungeprüft booten (Fund 21, Vollaudit 2026-07-23), sondern Fehler anzeigen.
            var showGateError = function () {
                document.body.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;text-align:center;padding:40px;font-family:sans-serif;">' +
                    '<h2>Anmeldung konnte nicht geladen werden</h2>' +
                    '<p style="color:#888;max-width:420px;">Ein Skript zur Zugriffsprüfung ist nicht geladen. Bitte Seite neu laden oder Internetverbindung prüfen.</p>' +
                    '<button onclick="location.reload()" style="margin-top:20px;padding:10px 20px;border-radius:8px;border:none;background:#4f46e5;color:#fff;cursor:pointer;">Seite neu laden</button>' +
                    '</div>';
            };
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', showGateError);
            } else {
                showGateError();
            }
        }
    }

    return {
        navigate: navigate,
        showModal: showModal,
        closeModal: closeModal,
        markClean: markClean,
        onLeave: onLeave,
        runLeaveHook: runLeaveHook,
        mount: mount
    };
})();

// ── Delegierte Handler: data-action/data-uppercase statt Inline-Attribute (CSP) ──
// Dokument-weit, überlebt innerHTML-Rerenders der Modals/Subnav.
document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    switch (el.dataset.action) {
        case 'rech-close-modal': RechApp.closeModal(); break;
        case 'rech-navigate':    RechApp.navigate(el.getAttribute('data-rech-page')); break;
        case 'reload':           location.reload(); break;
    }
});
document.addEventListener('input', function (e) {
    var el = e.target;
    if (el.matches && el.matches('input[data-uppercase]')) el.value = el.value.toUpperCase();
});
