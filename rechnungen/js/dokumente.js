var Dokumente = (function() {

    // Ein Rechenweg für alle Ausgaben (js/rechnung-summen.js, Audit 2026-10-13 L5)
    function calcBrutto(invoice) {
        return RechnungSummen.fuerRechnung(invoice, Store.getSettings()).brutto;
    }

    // Teilzahlungen (Fund 9, Vollaudit 2026-07-23): additiv, ändert bewusst NICHT den
    // bestehenden Status-Enum (offen/bezahlt/ueberfaellig/storniert/versendet) — eine
    // Rechnung mit Teilzahlung bleibt "offen"/"ueberfaellig" (zählt weiter korrekt in
    // Dashboard/Mahnwesen als ausstehend), zeigt aber zusätzlich den Restbetrag an.
    function teilzahlungSumme(invoice) {
        var sum = 0;
        (invoice.teilzahlungen || []).forEach(function(t) { sum += t.betrag || 0; });
        return sum;
    }

    function restbetrag(invoice) {
        return Math.max(0, calcBrutto(invoice) - teilzahlungSumme(invoice));
    }

    // Frühere v1-Einschränkung ENTFERNT (Fund D1, Steuer-Delta-Audit 2026-08-11):
    // Teilzahlungen auf Rechnungen mit gemischten 7%/19%-Positionen wurden hier abgelehnt, weil
    // Store.createSaleFromInvoice() einer Teilzahlung angeblich nur EINEN Steuersatz mitgeben
    // konnte. Das stimmt nicht mehr — die Funktion teilt den Teilbetrag satzgenau auf
    // (sale.steuersaetze), und Store.salePerRate() macht diese Aufteilung für alle Auswertungen
    // lesbar (UVA, EÜR/Gewinn, GbR).
    //
    // Die Sperre verursachte genau den Fehler, den sie verhindern sollte: der Rat "bitte
    // Schlusszahlung abwarten" führt dazu, dass ein im Dezember zugeflossener Teilbetrag erst im
    // Januar erfasst wird — ein Verstoß gegen das Zuflussprinzip des §11 EStG.

    function showPreview(id) {
        var invoices = Store.getRechInvoices();
        var inv = invoices.find(function(i) { return i.id === id; });
        if (!inv) return;

        var overlay = document.getElementById('modalOverlay');
        var modal = document.getElementById('modal');

        modal.innerHTML = Rechnung.generatePreviewHtml(inv);
        modal.style.padding = '0';
        modal.style.overflow = 'auto';
        modal.style.maxHeight = '90vh';

        var toolbar = document.createElement('div');
        toolbar.style.cssText = 'position:fixed;top:14px;right:14px;z-index:10001;display:flex;gap:8px;align-items:center;';

        var printBtn = document.createElement('button');
        printBtn.innerHTML = '&#x1F4BE; PDF / Drucken';
        printBtn.style.cssText = 'background:#4f46e5;color:#fff;border:none;border-radius:8px;padding:8px 16px;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3);';

        var closeBtn = document.createElement('button');
        closeBtn.innerHTML = '&times;';
        closeBtn.style.cssText = 'background:rgba(0,0,0,.55);color:#fff;border:none;border-radius:50%;width:36px;height:36px;font-size:22px;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,.3);';

        toolbar.appendChild(printBtn);
        toolbar.appendChild(closeBtn);
        // Im <dialog> selbst: der Dialog liegt im Top-Layer und deckt sonst alles ausserhalb ab (Klick ging ins Leere).
        overlay.appendChild(toolbar);

        overlay.classList.add('active');

        function closePreview() {
            overlay.classList.remove('active');
            modal.innerHTML = '';
            modal.style.padding = '';
            modal.style.overflow = '';
            modal.style.maxHeight = '';
            if (toolbar.parentNode) toolbar.parentNode.removeChild(toolbar);
            overlay.removeEventListener('click', overlayHandler);
        }
        function overlayHandler(e) { if (e.target === overlay) closePreview(); }

        printBtn.addEventListener('click', function() { Rechnung.printInvoiceWindow(Rechnung.generatePreviewHtml(inv), false); });
        closeBtn.addEventListener('click', closePreview);
        overlay.addEventListener('click', overlayHandler);
    }

    function showStornoModal(id) {
        var invoices = Store.getRechInvoices();
        var inv = invoices.find(function(i) { return i.id === id; });
        if (!inv) return;

        var previewNr = Store.peekStornoNumber();

        var body = '<div style="margin-bottom:12px;">';
        body += '<p style="color:var(--text-secondary);font-size:13px;">Rechnung <strong>' + Utils.escapeHtml(inv.nummer || '') + '</strong> stornieren.</p>';
        body += '<p style="color:var(--text-secondary);font-size:13px;margin-top:6px;">Es wird automatisch eine Stornorechnung <strong>' + Utils.escapeHtml(previewNr) + '</strong> mit negativen Betr\u00E4gen erstellt. Die urspr\u00FCngliche Rechnung wird als <em>storniert</em> markiert.</p>';
        body += '</div>';

        body += '<div class="form-group"><label class="form-label" for="stornoGrund">Stornogrund <span style="color:var(--danger,#dc2626)">*</span></label>';
        body += '<select class="form-select" id="stornoGrund">';
        body += '<option value="">-- Bitte w\u00E4hlen --</option>';
        body += '<option value="fehler">Falsche Angaben / Tippfehler</option>';
        body += '<option value="doppelt">Doppelt ausgestellt</option>';
        body += '<option value="auftrag">Auftrag storniert</option>';
        body += '<option value="ware_zurueck">Ware zur\u00FCckgegeben</option>';
        body += '<option value="einigung">Einigung mit Kunde</option>';
        body += '<option value="sonstiges">Sonstiges</option>';
        body += '</select></div>';

        body += '<div class="form-group" id="stornoFreitextGroup" style="display:none;"><label class="form-label" for="stornoFreitext">Freitext Begr\u00FCndung</label>';
        body += '<input class="form-input" type="text" id="stornoFreitext" maxlength="300" placeholder="Bitte Grund eingeben..."></div>';

        // Geld und Ware sind eigene Sachverhalte (Audit 2026-10-13, L1): ein eingegangener Betrag
        // bleibt eingegangen; nur eine tatsächliche Rückzahlung wird mit Datum gebucht.
        var stornoZahl = (typeof StornoVorgang !== 'undefined') ? StornoVorgang.bezahlt(id) : { offen: 0 };
        var stornoInv = Store.getRechInvoices().find(function(i) { return i.id === id; }) || {};
        var stornoArtikel = (typeof StornoVorgang !== 'undefined') ? StornoVorgang.artikel(stornoInv) : [];
        if (stornoZahl.offen > 0) {
            body += '<fieldset class="form-group" style="border:1px solid var(--border);border-radius:6px;padding:10px 14px;"><legend style="font-size:13px;padding:0 4px;">Bereits gezahlt: ' + Utils.formatCurrency(stornoZahl.offen) + '</legend>';
            body += '<label style="display:flex;gap:8px;align-items:center;font-size:13px;"><input type="checkbox" id="stornoErstattet"> Betrag wurde (teilweise) zur\u00FCckgezahlt</label>';
            body += '<div id="stornoErstattungFelder" style="display:none;margin-top:8px;"><div class="form-row">';
            body += '<div class="form-group"><label class="form-label" for="stornoErstattBetrag">R\u00FCckzahlung (\u20AC)</label><input class="form-input" type="number" step="0.01" min="0.01" max="' + stornoZahl.offen.toFixed(2) + '" id="stornoErstattBetrag" value="' + stornoZahl.offen.toFixed(2) + '"></div>';
            body += '<div class="form-group"><label class="form-label" for="stornoErstattDatum">Datum der R\u00FCckzahlung</label><input class="form-input" type="date" id="stornoErstattDatum" value="' + Utils.todayISO() + '"></div>';
            body += '</div></div>';
            body += '<div class="form-hint">Ohne R\u00FCckzahlung bleibt der Zahlungseingang als Einnahme stehen. Eine sp\u00E4tere R\u00FCckzahlung kannst du unter Retouren nachtragen.</div></fieldset>';
        }
        if (stornoArtikel.length) {
            body += '<div class="form-group"><label style="display:flex;gap:8px;align-items:center;font-size:13px;"><input type="checkbox" id="stornoWareZurueck" checked> ' + stornoArtikel.length + ' verkn\u00FCpfte(r) Lagerartikel wieder verf\u00FCgbar (Ware zur\u00FCck oder nie geliefert)</label></div>';
        }

        body += '<div style="background:rgba(220,38,38,0.08);border:1px solid rgba(220,38,38,0.3);border-radius:6px;padding:10px 14px;margin-top:8px;font-size:12px;color:#b91c1c;">';
        body += '\u26A0\uFE0F Diese Aktion kann nicht r\u00FCckg\u00E4ngig gemacht werden (GoBD-Konformit\u00E4t).';
        body += '</div>';

        var footer = '<button class="btn btn-danger" id="confirmStorno">Stornorechnung erstellen</button> <button class="btn" data-action="rech-close-modal">Abbrechen</button>';

        RechApp.showModal('Rechnung stornieren', body, footer);

        document.getElementById('stornoGrund').addEventListener('change', function() {
            document.getElementById('stornoFreitextGroup').style.display = this.value === 'sonstiges' ? '' : 'none';
        });
        var erstattetBox = document.getElementById('stornoErstattet');
        if (erstattetBox) erstattetBox.addEventListener('change', function() {
            document.getElementById('stornoErstattungFelder').style.display = this.checked ? '' : 'none';
        });

        document.getElementById('confirmStorno').addEventListener('click', async function() {
            var grund = document.getElementById('stornoGrund').value;
            if (!grund) {
                Utils.showToast('Bitte einen Stornogrund ausw\u00E4hlen.', 'error');
                return;
            }
            var grundText = '';
            if (grund === 'sonstiges') {
                grundText = (document.getElementById('stornoFreitext').value || '').trim();
                if (!grundText) {
                    Utils.showToast('Bitte einen Freitext-Grund eingeben.', 'error');
                    return;
                }
            }
            if (this.disabled) return;
            this.disabled = true;
            var erstBox = document.getElementById('stornoErstattet');
            var wareBox = document.getElementById('stornoWareZurueck');
            var res = await StornoVorgang.ausfuehren({
                invoiceId: id, grund: grund, grundText: grundText,
                erstattung: (erstBox && erstBox.checked) ? {
                    betrag: document.getElementById('stornoErstattBetrag').value,
                    datum: document.getElementById('stornoErstattDatum').value
                } : null,
                wareZurueck: !!(wareBox && wareBox.checked)
            });
            if (!res.ok) {
                this.disabled = false;
                Utils.showToast(res.fehler, 'error');
                return;
            }
            if (res.hinweise.length) Utils.showToast('Stornorechnung erstellt. ' + res.hinweise.join(' '), 'warning');
            else Utils.showToast('Stornorechnung erstellt.', 'success');
            RechApp.closeModal();
            RechApp.navigate('dokumente');
        });
    }

    function showSendModal(id) {
        var invoices = Store.getRechInvoices();
        var inv = invoices.find(function(i) { return i.id === id; });
        if (!inv) return;
        var settings = Store.getSettings();
        var customers = Store.getRechCustomers();
        var kunde = customers.find(function(c) { return c.id === inv.kundeId; });
        var kundeEmail = kunde ? (kunde.email || '') : '';
        var brutto = calcBrutto(inv);

        var subject = 'Rechnung ' + (inv.nummer || '') + ' von ' + (settings.firmenname || '');
        var mailBody = 'Sehr geehrte Damen und Herren,\n\nbitte begleichen Sie beigef\u00FCgte Rechnung ' + (inv.nummer || '') + ' \u00FCber ' + Utils.formatCurrency(brutto) + '.\n\nF\u00E4lligkeitsdatum: ' + Utils.formatDate(inv.faelligkeit) + '\nIBAN: ' + (settings.iban || '-') + '\nVerwendungszweck: ' + (inv.nummer || '') + '\n\nMit freundlichen Gr\u00FC\u00DFen\n' + (settings.firmenname || '');
        var mailtoHref = 'mailto:' + encodeURIComponent(kundeEmail) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(mailBody);

        var alreadySent = inv.versendet;

        var body = '';
        if (alreadySent) {
            body += '<div style="background:rgba(16,185,129,0.1);border:1px solid rgba(16,185,129,0.3);border-radius:6px;padding:10px 14px;margin-bottom:14px;font-size:13px;color:#065f46;">';
            body += '\u2705 Diese Rechnung wurde bereits am ' + Utils.formatDate(inv.versandDatum) + ' als versendet markiert.';
            body += '</div>';
        }

        body += '<div style="font-size:13px;color:var(--text-secondary);margin-bottom:14px;">Rechnung <strong>' + Utils.escapeHtml(inv.nummer || '') + '</strong> \u2013 ' + Utils.formatCurrency(brutto) + '</div>';

        body += '<div style="display:flex;flex-direction:column;gap:10px;">';

        // Option A: PDF print
        body += '<div style="border:1px solid var(--border);border-radius:8px;padding:14px;">';
        body += '<div style="font-weight:600;margin-bottom:6px;">\uD83D\uDCE5 PDF herunterladen / drucken</div>';
        body += '<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">PDF in neuem Fenster \u00F6ffnen und speichern oder drucken.</div>';
        body += '<button class="btn btn-primary" id="sendOptPdf">PDF \u00F6ffnen</button>';
        body += '</div>';

        // Option B: mailto
        body += '<div style="border:1px solid var(--border);border-radius:8px;padding:14px;">';
        body += '<div style="font-weight:600;margin-bottom:6px;">\uD83D\uDCE7 Per E-Mail senden</div>';
        if (kundeEmail) {
            body += '<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">E-Mail-Client \u00F6ffnen mit vorausgef\u00FClltem Betreff und Text.</div>';
            body += '<a class="btn btn-success" href="' + mailtoHref + '" target="_blank" id="sendOptMail">E-Mail \u00F6ffnen</a>';
        } else {
            body += '<div style="font-size:12px;color:var(--text-muted);">Keine E-Mail-Adresse beim Kunden hinterlegt.</div>';
        }
        body += '</div>';

        // Option C: copy text
        body += '<div style="border:1px solid var(--border);border-radius:8px;padding:14px;">';
        body += '<div style="font-weight:600;margin-bottom:6px;">\uD83D\uDCCB Text kopieren</div>';
        body += '<textarea class="form-input" id="sendCopyText" rows="6" style="font-size:11px;font-family:monospace;" readonly>' + Utils.escapeHtml(mailBody) + '</textarea>';
        body += '<button class="btn" id="sendOptCopy" style="margin-top:8px;">In Zwischenablage kopieren</button>';
        body += '</div>';

        body += '</div>'; // options

        // Versand bestätigen
        body += '<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">';
        body += '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;">';
        body += '<input type="checkbox" id="sendConfirmCheck"' + (alreadySent ? ' checked disabled' : '') + '>';
        body += 'Ich habe die Rechnung versendet \u2013 als <em>Versendet</em> markieren';
        body += '</label>';
        body += '</div>';

        var footer = '<button class="btn btn-success" id="confirmSendStatus">Speichern &amp; Schlie\u00DFen</button> <button class="btn" data-action="rech-close-modal">Abbrechen</button>';

        RechApp.showModal('Rechnung versenden', body, footer);

        // Versand-Checkbox nach jeder Versandaktion automatisch vorbelegen — sonst bleibt der
        // Status trotz tatsächlichem Versand auf "Offen", wenn die separate Checkbox vergessen
        // wird (Fund 12, Vollaudit 2026-07-23). Nutzer kann sie weiterhin manuell abwählen.
        function markSendConfirmed() {
            var check = document.getElementById('sendConfirmCheck');
            if (check && !alreadySent) check.checked = true;
        }

        document.getElementById('sendOptPdf').addEventListener('click', function() {
            Rechnung.printInvoiceWindow(Rechnung.generatePreviewHtml(inv), false);
            markSendConfirmed();
        });

        var sendOptMailEl = document.getElementById('sendOptMail');
        if (sendOptMailEl) sendOptMailEl.addEventListener('click', markSendConfirmed);

        document.getElementById('sendOptCopy').addEventListener('click', function() {
            var ta = document.getElementById('sendCopyText');
            ta.select();
            try {
                navigator.clipboard.writeText(ta.value).catch(function() { document.execCommand('copy'); });
            } catch(e) { document.execCommand('copy'); }
            Utils.showToast('Text kopiert!', 'success');
            markSendConfirmed();
        });

        document.getElementById('confirmSendStatus').addEventListener('click', function() {
            if (document.getElementById('sendConfirmCheck').checked && !alreadySent) {
                var s14 = Store.getRechUnternehmen ? Store.getRechUnternehmen() : {};
                if (inv.typ === 'rechnung' && settings.land !== 'CH' && !s14.steuernummer && !s14.ustId) {
                    Utils.showToast('Steuernummer/USt-IdNr. fehlt – §14 UStG Pflichtangabe. Bitte in Einstellungen ergänzen.', 'error');
                    return;
                }
                Store.setVersandStatus(id);
                Utils.showToast('Als versendet markiert.', 'success');
            }
            RechApp.closeModal();
            RechApp.navigate('dokumente');
        });
    }

    // vorgabeDatum: aus der Teilzahlungserfassung übernommenes Zahlungsdatum (Audit 2026-10-13,
    // L2). Vorher ging es beim Übergang zur Schlusszahlung verloren und `bezahltAm` wurde
    // stillschweigend "heute" — ein Zufluss vom 31.12. landete so im Folgejahr.
    function showBezahltModal(inv, vorgabeDatum) {
        if (typeof RechAusVerkauf !== 'undefined' && RechAusVerkauf.istVerknuepft(inv.id)) {
            if (RechAusVerkauf.bezahltSetzen(inv)) Utils.showToast('Als bezahlt markiert. Die Einnahme ist schon über den Verkauf gebucht.', 'success');
            RechApp.navigate('dokumente');
            return;
        }
        var platforms = Store.getPlatforms();
        var purchases = Store.getPurchases();
        var invPlattform = inv.verkaufsplattform || '';

        var platOptions = platforms.map(function(p) {
            return '<option value="' + Utils.escapeHtml(p) + '"' + (p === invPlattform ? ' selected' : '') + '>' + Utils.escapeHtml(p) + '</option>';
        }).join('');

        // Bereits in Positionen verknüpfte Lager-Artikel ermitteln — diese wurden beim
        // Verknüpfen in der Rechnung bereits als "verkauft" markiert (nicht erst hier),
        // daher hier bewusst ohne Status-Filter suchen.
        var posLinkedIds = (inv.positionen || [])
            .map(function(p) { return p.lagerArtikelId; })
            .filter(Boolean);
        var posLinkedArts = posLinkedIds.map(function(id) {
            return purchases.find(function(p) { return p.id === id; });
        }).filter(Boolean);

        var lagerOptions = '<option value="">-- Kein weiterer Lagerartikel --</option>';
        purchases.forEach(function(p) {
            if (p.status === 'verfuegbar' && posLinkedIds.indexOf(p.id) === -1) {
                lagerOptions += '<option value="' + p.id + '">' + Utils.escapeHtml((p.marke || '') + ' ' + (p.artikeltyp || '') + ' ' + (p.beschreibung || '')) + ' (' + Utils.formatCurrency(p.einkaufspreis) + ')</option>';
            }
        });

        var body = '<div class="form-group"><p style="color:var(--text-secondary);font-size:13px;margin-bottom:12px;">Rechnung <strong>' + Utils.escapeHtml(inv.nummer || '') + '</strong> als bezahlt markieren und automatisch als Verkauf im Reselling-Tool eintragen.</p></div>';

        // Verknüpfte Artikel aus Positionen anzeigen
        if (posLinkedArts.length > 0) {
            body += '<div style="background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.3);border-radius:8px;padding:10px 14px;margin-bottom:14px;">';
            body += '<div style="font-weight:600;font-size:12px;color:#065f46;margin-bottom:6px;">' + posLinkedArts.length + ' Lagerartikel aus Positionen sind bereits als <em>Verkauft</em> markiert (Verkaufsdatum wird auf das Zahlungsdatum aktualisiert):</div>';
            posLinkedArts.forEach(function(a) {
                body += '<div style="font-size:12px;color:var(--text-secondary);margin-top:3px;">• <span style="font-family:monospace;color:var(--accent);">' + Utils.escapeHtml(a.artikelNr || '—') + '</span> ' + Utils.escapeHtml((a.marke || '') + ' ' + (a.artikeltyp || '') + (a.beschreibung ? ' – ' + a.beschreibung : '')) + ' (' + Utils.formatCurrency(a.einkaufspreis) + ')</div>';
            });
            body += '</div>';
        }

        body += '<div class="form-group"><label class="form-label" for="bezahltDatum">Zahlungsdatum (Geldeingang)</label>';
        body += '<input class="form-input" type="date" id="bezahltDatum" max="' + Utils.todayISO() + '" value="' + Utils.escapeHtml(vorgabeDatum || Utils.todayISO()) + '" aria-describedby="bezahltDatumHint">';
        body += '<div class="form-hint" id="bezahltDatumHint">Bestimmt das Jahr der Einnahme (§11 EStG) — bitte das Datum des tatsächlichen Geldeingangs.</div></div>';

        body += '<div class="form-group"><label class="form-label" for="bezahltPlattform">Verkaufsplattform</label>';
        body += '<select class="form-select" id="bezahltPlattform">' + platOptions + '</select></div>';

        body += '<div class="form-group"><label class="form-label" for="bezahltEkTyp">Einkaufspreis (fuer Marge)</label>';
        body += '<select class="form-select" id="bezahltEkTyp">';
        if (posLinkedArts.length > 0) {
            body += '<option value="keine" selected>Automatisch aus Lager-Verknüpfung</option>';
        } else {
            body += '<option value="keine">Kein EK eintragen</option>';
        }
        body += '<option value="lager">Weiteren Lagerartikel verknüpfen</option>';
        body += '<option value="manuell">Manuell eingeben</option>';
        body += '</select></div>';

        body += '<div class="form-group" id="bezahltLagerGroup" style="display:none;"><label class="form-label" for="bezahltPurchaseId">Lagerartikel auswaehlen</label>';
        body += '<select class="form-select" id="bezahltPurchaseId">' + lagerOptions + '</select></div>';

        body += '<div class="form-group" id="bezahltManualGroup" style="display:none;"><label class="form-label" for="bezahltManualEK">Einkaufspreis (\u20AC)</label>';
        body += '<input type="number" step="0.01" min="0" max="99999999" class="form-input" id="bezahltManualEK" placeholder="0,00"></div>';

        var footer = '<button class="btn btn-success" id="confirmBezahlt">Bezahlt markieren &amp; Verkauf eintragen</button> <button class="btn" data-action="rech-close-modal">Abbrechen</button>';

        RechApp.showModal('Als bezahlt markieren', body, footer);

        document.getElementById('bezahltEkTyp').addEventListener('change', function() {
            document.getElementById('bezahltLagerGroup').style.display = this.value === 'lager' ? '' : 'none';
            document.getElementById('bezahltManualGroup').style.display = this.value === 'manuell' ? '' : 'none';
        });

        document.getElementById('confirmBezahlt').addEventListener('click', function() {
            if (this.disabled) return; // Doppelklick: kein zweiter Verkauf
            var zahlDatum = (document.getElementById('bezahltDatum') || {}).value || '';
            if (!/^\d{4}-\d{2}-\d{2}$/.test(zahlDatum)) {
                Utils.showToast('Bitte das Zahlungsdatum angeben.', 'error');
                return;
            }
            if (zahlDatum > Utils.todayISO()) {
                Utils.showToast('Das Zahlungsdatum liegt in der Zukunft.', 'error');
                return;
            }
            this.disabled = true;
            var platform = document.getElementById('bezahltPlattform').value;
            var ekTyp = document.getElementById('bezahltEkTyp').value;
            var purchaseId = ekTyp === 'lager' ? document.getElementById('bezahltPurchaseId').value : null;
            var manualEK = ekTyp === 'manuell' ? document.getElementById('bezahltManualEK').value : null;

            // Lagerartikel aus Positionen automatisch als verkauft markieren
            posLinkedArts.forEach(function(art) {
                var updated = Object.assign({}, art, { status: 'verkauft', verkaufsdatum: zahlDatum });
                Store.savePurchase(updated);
            });

            inv.status = 'bezahlt';
            inv.bezahltAm = zahlDatum;
            inv.verkaufsplattform = platform;
            Store.saveRechInvoice(inv);

            // EK aus erstem verknüpften Positions-Artikel nehmen, falls kein manueller EK
            var ekPurchaseId = purchaseId;
            if (!ekPurchaseId && posLinkedArts.length > 0 && !manualEK) {
                ekPurchaseId = posLinkedArts[0].id;
            }
            var sale = Store.createSaleFromInvoice(inv, platform, ekPurchaseId || null, manualEK);
            if (!sale || !sale.id) {
                // Rechnung ist bezahlt, der Verkauf aber nicht angelegt (z. B. Buchungslimit) —
                // die EÜR zählt die Rechnung dann zum Zahlungsdatum, bis sie synchronisiert wird.
                Utils.showToast('Als bezahlt markiert, aber kein Verkauf angelegt — bitte in der EÜR synchronisieren.', 'warning');
                RechApp.closeModal();
                RechApp.navigate('dokumente');
                return;
            }

            var msg = 'Als bezahlt markiert und Verkauf eingetragen!';
            if (posLinkedArts.length > 0) msg += ' ' + posLinkedArts.length + ' Lagerartikel als verkauft markiert.';
            Utils.showToast(msg, 'success');
            RechApp.closeModal();
            RechApp.navigate('dokumente');
        });
    }

    // Baut aus einem bestehenden Dokument eine neue Kopie (neue Nummer/ID, heutiges Datum,
    // Status "offen"). Mahnungen/Teilzahlungen/Eigenbeleg-Verknüpfungen werden NICHT übernommen
    // (gehören zum Original). Lager-Verknüpfungen werden gekappt, sonst würde ein bereits
    // verkaufter Artikel auf der Kopie erneut als verfügbar/verkauft geführt.
    // Für: Fund 22 (Duplizieren) und Fund 15 (Angebot→Rechnung), Vollaudit 2026-07-23.
    async function buildDocumentCopy(orig, targetTyp) {
        var nummer = await Store.nextRechInvoiceNumber(targetTyp);
        var heute = Utils.todayISO();
        var faelligkeit = '';
        if (orig.datumsOption === 'faelligkeit') {
            var d = new Date(heute);
            d.setDate(d.getDate() + 14);
            faelligkeit = d.toLocaleDateString('sv-SE');
        }
        return {
            id: Store.generateId(),
            typ: targetTyp,
            isKlein: orig.isKlein,
            nummer: nummer,
            datum: heute,
            faelligkeit: faelligkeit,
            datumsOption: orig.datumsOption,
            lieferdatum: orig.lieferdatum,
            lieferVon: orig.lieferVon,
            lieferBis: orig.lieferBis,
            kundeId: orig.kundeId,
            positionen: (orig.positionen || []).map(function(p) {
                var c = Object.assign({}, p);
                c.lagerArtikelId = null;
                return c;
            }),
            zahlungsbedingungen: orig.zahlungsbedingungen,
            notizen: orig.notizen,
            verkaufsplattform: orig.verkaufsplattform,
            status: 'offen',
            mahnungen: [],
            teilzahlungen: [],
            verknuepfteEigenbelege: [],
            createdAt: new Date().toISOString()
        };
    }

    async function duplicateInvoice(id) {
        var invoices = Store.getRechInvoices();
        var orig = invoices.find(function(i) { return i.id === id; });
        if (!orig) return;

        var copy = await buildDocumentCopy(orig, orig.typ);
        Store.saveRechInvoice(copy);
        Utils.showToast((orig.typ === 'angebot' ? 'Angebot' : 'Rechnung') + ' ' + copy.nummer + ' als Kopie erstellt', 'success');
        RechApp.navigate('rechnung-edit', { invoiceId: copy.id });
    }

    // Angebot → Rechnung, 1-Klick (Fund 15). Angebot bleibt bestehen, bekommt aber einen
    // Verweis auf die erzeugte Rechnung (_convertedToInvoiceId) für die Anzeige.
    async function convertAngebotToRechnung(id) {
        var invoices = Store.getRechInvoices();
        var orig = invoices.find(function(i) { return i.id === id; });
        if (!orig || orig.typ !== 'angebot') return;

        var rechnung = await buildDocumentCopy(orig, 'rechnung');
        Store.saveRechInvoice(rechnung);

        orig._convertedToInvoiceId = rechnung.id;
        Store.saveRechInvoice(orig);

        Utils.showToast('Rechnung ' + rechnung.nummer + ' aus Angebot erstellt', 'success');
        RechApp.navigate('rechnung-edit', { invoiceId: rechnung.id });
    }

    function showTeilzahlungModal(id) {
        var invoices = Store.getRechInvoices();
        var inv = invoices.find(function(i) { return i.id === id; });
        if (!inv) return;
        if (typeof RechAusVerkauf !== 'undefined' && RechAusVerkauf.istVerknuepft(id)) { showBezahltModal(inv); return; }

        var brutto = calcBrutto(inv);
        var bezahltBisher = teilzahlungSumme(inv);
        var rest = restbetrag(inv);

        var body = '<div class="form-group"><p style="color:var(--text-secondary);font-size:13px;">Rechnung <strong>' + Utils.escapeHtml(inv.nummer || '') + '</strong> — Gesamtbetrag ' + Utils.formatCurrency(brutto) + '</p></div>';
        if (bezahltBisher > 0) {
            body += '<div class="form-group"><p style="color:var(--text-secondary);font-size:13px;">Bisher gezahlt: ' + Utils.formatCurrency(bezahltBisher) + ' — Rest: <strong>' + Utils.formatCurrency(rest) + '</strong></p></div>';
        }
        body += '<div class="form-group"><label class="form-label" for="teilzBetrag">Zahlungseingang (€)</label>';
        body += '<input class="form-input" type="number" step="0.01" min="0.01" max="' + rest.toFixed(2) + '" id="teilzBetrag" placeholder="0,00"></div>';
        body += '<div class="form-group"><label class="form-label" for="teilzDatum">Zahlungsdatum</label>';
        body += '<input class="form-input" type="date" id="teilzDatum" value="' + Utils.todayISO() + '"></div>';

        var footer = '<button class="btn btn-success" id="confirmTeilzahlung">Zahlungseingang erfassen</button> <button class="btn" data-action="rech-close-modal">Abbrechen</button>';
        RechApp.showModal('Teilzahlung erfassen', body, footer);

        document.getElementById('confirmTeilzahlung').addEventListener('click', function() {
            var betrag = parseFloat(document.getElementById('teilzBetrag').value);
            var datum = document.getElementById('teilzDatum').value || Utils.todayISO();
            if (!betrag || betrag <= 0) {
                Utils.showToast('Bitte einen gültigen Betrag angeben.', 'warning');
                return;
            }
            if (betrag >= rest - 0.001) {
                // Restschuld gedeckt: statt Sackgasse direkt in den bestehenden Bezahlt-Flow
                // (inkl. Lager-Sync/EK-Erfassung) überleiten, keine zweite Statuslogik pflegen.
                RechApp.closeModal();
                showBezahltModal(inv, datum);
                Utils.showToast('Restbetrag gedeckt — bitte Zahlung final bestätigen.', 'info');
                return;
            }
            // addRechTeilzahlung() statt saveRechInvoice(): eigener Save-Pfad, der NICHT durch
            // die §14-Inhaltssperre blockiert wird (die Sperre gilt für Rechnungsinhalte, eine
            // Teilzahlung ändert nur die Zahlungsverfolgung) — sonst wäre die Erfassung bei
            // status 'versendet' (Normalfall) dauerhaft unmöglich.
            var saved = Store.addRechTeilzahlung(inv.id, betrag, datum);
            if (!saved) {
                Utils.showToast('Konnte nicht gespeichert werden — Rechnung ist bereits bezahlt oder storniert.', 'error');
                return;
            }
            inv.teilzahlungen = saved.teilzahlungen;
            if (saved._teilzahlungSaleBooked === false) {
                Utils.showToast('Teilzahlung erfasst, aber Buchungslimit erreicht — dieser Zahlungseingang zählt erst bei der Schlusszahlung als Einnahme. Für sofortige Verbuchung zum richtigen Zufluss-Datum bitte auf Pro upgraden.', 'warning');
            } else {
                Utils.showToast('Teilzahlung erfasst — Rest: ' + Utils.formatCurrency(restbetrag(inv)), 'success');
            }
            RechApp.closeModal();
            RechApp.navigate('dokumente');
        });
    }

    // Einziger Einstieg fuer die Zeilenaktionen der Liste (rechnung-liste.js)
    function aktion(name, id) {
        if (name === 'weiter') { RechApp.navigate('beleg-neu', { entwurfId: id }); return; }
        if (name === 'entwurfLoeschen') {
            if (!confirm('Entwurf löschen? Er hat noch keine Nummer, es entsteht keine Lücke.')) return;
            var r = RechFormular.entwurfLoeschen(id);
            if (!r.ok) { Utils.showToast(r.fehler, 'error'); return; }
            Utils.showToast('Entwurf gelöscht', 'success');
            RechApp.navigate('dokumente');
            return;
        }

        var inv = Store.getRechInvoices().find(function(i) { return i.id === id; });
        if (!inv) return;

        switch (name) {
            case 'vorschau': showPreview(id); break;
            case 'pdf': RechTeilen.herunterladen(inv); break;
            case 'teilen': RechTeilen.teile(inv); break;
            case 'versendetZurueck': RechTeilen.meldeUndZeichne(RechTeilen.versendetZuruecknehmen(id)); break;
            case 'bezahltZurueck': RechTeilen.meldeUndZeichne(RechTeilen.bezahltZuruecknehmen(id)); break;
            case 'bearbeiten':
                if (inv.status === 'bezahlt' || inv.status === 'storniert' || inv.status === 'versendet') {
                    var statusLabel = { bezahlt:'Bezahlt', storniert:'Storniert', versendet:'Versendet' }[inv.status] || inv.status;
                    alert('Dieses Dokument ist gesperrt.\n\nStatus: ' + statusLabel + '\nGrund: GoBD §146 – Buchungen müssen unveränderlich sein.\n\nFür Korrekturen: Dokument stornieren und neu ausstellen.');
                    return;
                }
                RechApp.navigate('rechnung-edit', { invoiceId: id });
                break;
            case 'duplizieren': duplicateInvoice(id); break;
            case 'umwandeln':
                if (!confirm('Angebot in eine neue Rechnung umwandeln?')) return;
                convertAngebotToRechnung(id);
                break;
            case 'teilzahlung': showTeilzahlungModal(id); break;
            case 'bezahlt':
                if (inv.typ === 'rechnung') {
                    showBezahltModal(inv);
                } else {
                    // Gutschrift: das Auszahlungsdatum bestimmt bei Ist-Versteuerung den Zeitraum
                    // der Korrektur — abfragen statt "heute" (Steuer-Audit 2026-10-18, U12)
                    var d = prompt('Datum der Auszahlung (JJJJ-MM-TT):', Utils.todayISO());
                    if (d === null) return;
                    d = String(d).trim();
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { Utils.showToast('Bitte ein Datum im Format JJJJ-MM-TT eingeben', 'warning'); return; }
                    inv.status = 'bezahlt';
                    inv.bezahltAm = d;
                    Store.saveRechInvoice(inv);
                    Utils.showToast('Als bezahlt markiert', 'success');
                    RechApp.navigate('dokumente');
                }
                break;
            case 'mahnung': RechApp.navigate('mahnungen', { invoiceId: id }); break;
            case 'versenden': showSendModal(id); break;
            case 'storno':
                // Angebot: zurückziehen ohne Stornorechnung und ohne SR-Nummer (B8)
                if (inv.typ === 'angebot') {
                    if (!confirm('Angebot ' + (inv.nummer || '') + ' zurückziehen?')) return;
                    Store.stornoRechInvoice(id, 'Angebot zurückgezogen');
                    Utils.showToast('Angebot zurückgezogen', 'success');
                    RechApp.navigate('dokumente');
                    return;
                }
                showStornoModal(id);
                break;
            case 'xrechnung':
                if (typeof XRechnung !== 'undefined') XRechnung.download(inv);
                else Utils.showToast('XRechnung-Modul nicht geladen', 'error');
                break;
        }
    }

    return { aktion: aktion, showPreview: showPreview, showStornoModal: showStornoModal, showSendModal: showSendModal, showBezahltModal: showBezahltModal, showTeilzahlungModal: showTeilzahlungModal };
})();
