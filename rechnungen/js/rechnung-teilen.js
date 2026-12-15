// ============================================
// RechTeilen — PDF eines gespeicherten Belegs erzeugen, herunterladen oder teilen.
// Dazu: "versendet" nach dem Teilen setzen und "versendet"/"bezahlt" zuruecknehmen.
// ============================================
var RechTeilen = (function () {
    // Format je Beleg: RechErechnung.formatFuer. Bei 'zugferd' entsteht PDF/A-3 mit eingebetteter XML.
    // Fehlen Pflichtangaben (oder scheitert die Erzeugung), gibt es KEINE Datei, auch kein normales PDF:
    // der Nutzer sieht den Grund. Rueckgabe null = abgebrochen. 'xrechnung' (Leitweg-ID): PDF-Knopf bleibt normales PDF,
    // die XML liegt unter "Mehr".
    async function erzeuge(inv) {
        var vorlage = RechFormularUi.gewaehlteVorlage();
        var firma = RechFormularUi.firmaDaten();
        var kunde = Store.getRechCustomers().find(function (c) { return c.id === inv.kundeId; }) || null;
        var layout = RechLayout.bauen(inv, firma, kunde, { vorlage: vorlage, farbe: '', logo: firma.logoBase64 || '' });
        var name = String(inv.nummer || 'Beleg').replace(/[^A-Za-z0-9._-]+/g, '-') + '.pdf';
        // Aussteller (Adresse, Steuernummer, IBAN ...) steht in getRechUnternehmen: gleiche Zusammenfuehrung wie XRechnung.download
        var brutto = RechnungSummen.fuerRechnung(inv, Store.getSettings()).brutto;
        var bytes = null, zugferd = false;
        if (RechErechnung.formatFuer(inv, kunde, brutto) === 'zugferd') {
            try {
                bytes = await RechZugferd.erzeuge(layout, vorlage, { inv: inv, settings: XRechnung.mergeSettings(), kunde: kunde });
                zugferd = true;
            } catch (e) {
                var fehlt = e && e.fehlend && e.fehlend.length;
                var grund = fehlt ? 'Für eine E-Rechnung fehlen: ' + e.fehlend.join(', ') + '.' : 'Die E-Rechnung konnte technisch nicht erzeugt werden (' + ((e && e.message) || 'unbekannter Grund') + ').';
                Utils.showToast(grund + (fehlt ? ' Bitte ergänzen und erneut versuchen.' : ' Bitte erneut versuchen.'), 'error', 12000);
                return null;
            }
        }
        if (!bytes) bytes = await RechPdf.erzeuge(layout, vorlage);
        return { blob: new Blob([bytes], { type: 'application/pdf' }), name: name, zugferd: zugferd };
    }

    function speichere(pdf) {
        var url = URL.createObjectURL(pdf.blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = pdf.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    }

    function fehler() { Utils.showToast('PDF konnte nicht erzeugt werden.', 'error'); }

    async function herunterladen(inv) {
        try {
            var pdf = await erzeuge(inv);
            if (!pdf) return;
            speichere(pdf);
            if (pdf.zugferd) Utils.showToast('Als E-Rechnung (ZUGFeRD) gespeichert.', 'success');
        } catch (e) { fehler(); }
    }

    function mailLink(inv) {
        var kunde = Store.getRechCustomers().find(function (c) { return c.id === inv.kundeId; }) || {};
        var firma = RechFormularUi.firmaDaten().firmenname || '';
        var art = { angebot: 'Angebot', gutschrift: 'Gutschrift', stornorechnung: 'Stornorechnung' }[inv.typ] || 'Rechnung';
        var betreff = art + ' ' + (inv.nummer || '') + (firma ? ' von ' + firma : '');
        var text = 'Guten Tag,\n\nim Anhang: ' + art + ' ' + (inv.nummer || '') + '.\n'
            + '(Bitte vor dem Senden die heruntergeladene PDF-Datei anhängen.)\n\nMit freundlichen Grüßen\n' + firma;
        return 'mailto:' + encodeURIComponent(kunde.email || '') + '?subject=' + encodeURIComponent(betreff) + '&body=' + encodeURIComponent(text);
    }

    function oeffneMail(inv) {
        var a = document.createElement('a');
        a.href = mailLink(inv);
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    // Teilen ueber das System (Handy), sonst Download plus vorbereitete Mail
    async function teile(inv) {
        var pdf;
        try { pdf = await erzeuge(inv); } catch (e) { fehler(); return; }
        if (!pdf) return;
        var geteilt = false;
        try {
            var daten = { files: [new File([pdf.blob], pdf.name, { type: 'application/pdf' })], title: pdf.name };
            if (navigator.share && navigator.canShare && navigator.canShare(daten)) {
                await navigator.share(daten);
                geteilt = true;
            }
        } catch (e) {
            if (e && e.name === 'AbortError') return; // Nutzer hat abgebrochen
        }
        if (!geteilt) {
            speichere(pdf);
            oeffneMail(inv);
            Utils.showToast((pdf.zugferd ? 'Als E-Rechnung (ZUGFeRD) gespeichert. ' : 'PDF heruntergeladen. ') + 'Bitte an die E-Mail anhängen.', 'success');
        }
        // Am PC (oder wenn Teilen nicht erlaubt war) ist unbekannt, ob wirklich versendet wurde: nachfragen
        if (!geteilt && !(kannVersendet(inv.id) && confirm('Die Rechnung als versendet markieren?'))) return;
        if (alsVersendet(inv.id)) {
            neuZeichnen();
            zeigeRueckgaengig(inv.id);
        }
    }

    function nurLesen() { return !!(Store._isReadonlyCompany && Store._isReadonlyCompany()); }

    // Nur festgestellte Rechnungen/Gutschriften, unbezahlt oder Beleg zu einem Verkauf (dort ist
    // "versendet" nur ein Kennzeichen; Angebote waeren sonst nicht mehr umwandelbar)
    function kannVersendet(id) {
        var inv = Store.getRechInvoices().find(function (i) { return i.id === id; });
        if (!inv || inv.versendet || nurLesen() || (inv.typ !== 'rechnung' && inv.typ !== 'gutschrift')) return false;
        return ['offen', 'ueberfaellig'].indexOf(inv.status) >= 0 || (inv.status === 'bezahlt' && !!inv.ausVerkaufIds);
    }
    function alsVersendet(id) {
        if (!kannVersendet(id)) return false;
        Store.setVersandStatus(id);
        return true;
    }

    function nein(text) { return { ok: false, fehler: text }; }
    function beleg(id) {
        return nurLesen() ? null : Store.getRechInvoices().find(function (i) { return i.id === id; });
    }
    // Liegt der Beleg (Rechnungs- oder Lieferdatum) in einer gemeldeten/abgeschlossenen Periode?
    function festgeschrieben(inv) { return [inv.datum, inv.lieferdatum, inv.lieferBis].some(function (d) { return Store.isPeriodLocked(d); }); }
    function versendetZuruecknehmen(id) {
        var alt = beleg(id);
        if (!alt || !alt.versendet || alt.status === 'storniert') return nein('„Versendet“ kann hier nicht zurückgenommen werden.');
        if (!alt.ausVerkaufIds && festgeschrieben(alt)) return nein('Der Zeitraum ist festgeschrieben. Bitte nur per Storno korrigieren.');
        var inv = Object.assign({}, alt, { versendet: false, versandDatum: null });
        if (inv.status === 'versendet') inv.status = 'offen';
        Store.setRechStatus(inv, '„Versendet“ zurückgenommen');
        return { ok: true, text: '„Versendet“ zurückgenommen.' };
    }

    // Beim Bezahlen erzeugte Buchungen werden storniert (protokolliert, nie geloescht); in
    // festgeschriebenen Perioden wird abgelehnt. Teilzahlungen bleiben bestehen.
    function bezahltZuruecknehmen(id) {
        var alt = beleg(id);
        if (!alt || alt.status !== 'bezahlt' || (alt.typ !== 'rechnung' && alt.typ !== 'gutschrift')) return nein('„Bezahlt“ kann hier nicht zurückgenommen werden.');
        if (alt.ausVerkaufIds) return nein('Diese Rechnung gehört zu einem gebuchten Verkauf und ist damit bezahlt. Korrektur nur per Storno.');
        var inv = Object.assign({}, alt);
        delete inv.bezahltAm;
        delete inv.bezahltDurch;

        var sales = Store.getSales(true).filter(function (s) { return s._invoiceId === id && !s._teilzahlung && !s.storniert; });
        var ek = Store.getPurchases(true).filter(function (p) { return p._invoiceId === id && !p.storniert; });
        if (Store.isPeriodLocked(alt.bezahltAm || alt.datum) || (!alt.versendet && festgeschrieben(alt))
            || sales.concat(ek).some(function (r) { return Store.isLocked(r) || Store.isPeriodLocked(r.datum); })) {
            return nein('Die Zahlung liegt in einem festgeschriebenen Zeitraum. Bitte nur per Storno der Rechnung korrigieren.');
        }
        var salesIds = sales.map(function (s) { return s.id; });
        if ((Store.getRetouren ? Store.getRetouren() : []).some(function (r) { return salesIds.indexOf(r.saleId) >= 0; })) {
            return nein('Zu dieser Zahlung gibt es eine Erstattung. Bitte per Storno der Rechnung korrigieren.');
        }

        var grund = '„Bezahlt“ zurückgenommen (' + (alt.nummer || '') + ')';
        sales.forEach(function (s) { Store.stornoSale(s.id, grund, true); });
        // Verknuepfung loesen: sonst gaelte die Rechnung weiter als gebucht, wenn sie erneut bezahlt wird
        var alleSales = Store.getAllSalesRaw();
        alleSales.forEach(function (s) {
            if (salesIds.indexOf(s.id) < 0) return;
            s._invoiceIdZurueck = s._invoiceId;
            delete s._invoiceId;
            Store._stampRecord(s);
        });
        if (salesIds.length) Store.set('sales', alleSales);
        ek.forEach(function (p) { Store.stornoPurchase(p.id, grund); });
        // Der Storno gibt Lagerartikel frei; die auf der Rechnung stehenden bleiben verkauft
        var aufBeleg = (alt.positionen || []).map(function (p) { return p.lagerArtikelId; }).filter(Boolean);
        Store.getPurchases().filter(function (p) { return aufBeleg.indexOf(p.id) >= 0 && p.status === 'verfuegbar'; })
            .forEach(function (p) { Store.savePurchase(Object.assign({}, p, { status: 'verkauft' })); });

        inv.status = inv.versendet ? 'versendet' : 'offen';
        Store.setRechStatus(inv, grund);
        return { ok: true, text: sales.length ? '„Bezahlt“ zurückgenommen, die Einnahme wurde storniert.' : '„Bezahlt“ zurückgenommen.' };
    }

    function neuZeichnen() {
        if (typeof RechApp !== 'undefined' && document.getElementById('rechListe')) RechApp.navigate('dokumente');
    }
    function meldeUndZeichne(r) {
        Utils.showToast(r.ok ? r.text : r.fehler, r.ok ? 'success' : 'error');
        if (r.ok) neuZeichnen();
    }

    function zeigeRueckgaengig(id) {
        var alt = document.getElementById('rlRueckgaengig');
        if (alt) alt.remove();
        var box = document.createElement('div');
        box.id = 'rlRueckgaengig';
        box.className = 'rl-rueckgaengig';
        box.setAttribute('role', 'status');
        box.textContent = 'Als versendet markiert.';
        var knopf = document.createElement('button');
        knopf.type = 'button';
        knopf.className = 'btn';
        knopf.textContent = 'Rückgängig';
        knopf.addEventListener('click', function () { box.remove(); meldeUndZeichne(versendetZuruecknehmen(id)); });
        box.appendChild(knopf);
        document.body.appendChild(box);
        setTimeout(function () { box.remove(); }, 15000);
    }

    return { erzeuge: erzeuge, herunterladen: herunterladen, teile: teile, mailLink: mailLink, alsVersendet: alsVersendet,
        versendetZuruecknehmen: versendetZuruecknehmen, bezahltZuruecknehmen: bezahltZuruecknehmen, meldeUndZeichne: meldeUndZeichne };
})();
if (typeof window !== 'undefined') window.RechTeilen = RechTeilen;
