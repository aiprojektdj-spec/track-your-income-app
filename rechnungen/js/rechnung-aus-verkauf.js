// ============================================
// RechAusVerkauf — Rechnung aus gebuchtem Verkauf oder Lagerartikel
//
// Die Einnahme steht schon (Verkauf). Der Beleg traegt verkaufIds; beim Fertigstellen wird er direkt
// "bezahlt" und der Verkauf bekommt _invoiceId + _verknuepft: dadurch zaehlen EUeR/USt ihn weiter
// genau einmal, und Store.createSaleFromInvoice bucht fuer diesen Beleg nichts mehr.
// Ausloeser: jedes Element mit data-rechnung-aus="verkauf|lager" (data-id) oder "lager-auswahl".
// ============================================
var RechAusVerkauf = (function () {
    function nein(text) { return { ok: false, fehler: text }; }
    function heute() { return new Date().toLocaleDateString('sv-SE'); }
    function alle() { return Store.getRechInvoices().concat(Store.getRechEntwuerfe()); }
    function aktiv(s) { return !!s && !s.storniert && !s.gegengebucht; }
    function einkaufIds(s) { return s.purchaseIds || (s.purchaseId ? [s.purchaseId] : []); }
    function istKlein() { return Store.getSettings().ustMode === 'klein'; }
    function name(d) { return d.nummer ? 'Rechnung ' + d.nummer : 'einen Rechnungsentwurf'; }
    function offeneBelege(ausserId) {
        return alle().filter(function (d) {
            return d.id !== ausserId && !d.geloescht && d.status !== 'storniert' && !d._storniert && d.typ === 'rechnung';
        });
    }

    // Warum darf zu diesem Verkauf keine (weitere) Rechnung entstehen? null = frei
    function sperrgrund(sale, ausserId) {
        if (!aktiv(sale)) return 'Der Verkauf ist storniert.';
        if (sale._typ === 'gutschrift' || !((parseFloat(sale.verkaufspreis) || 0) > 0)) return 'Zu diesem Eintrag kann keine Rechnung erstellt werden.';
        var beleg = offeneBelege(ausserId).find(function (d) {
            return d.id === sale._invoiceId || (d.verkaufIds || []).indexOf(sale.id) >= 0;
        });
        if (beleg) return 'Zu diesem Verkauf gibt es schon ' + name(beleg) + '.';
        if (sale._invoiceId && sale._invoiceId !== ausserId && !alle().some(function (d) { return d.id === sale._invoiceId; })) {
            return 'Dieser Verkauf stammt aus einer Rechnung.';
        }
        return null;
    }

    function kundeZu(sale) {
        var n = String(sale.kaeufer || '').trim().toLowerCase();
        if (!n) return '';
        var k = Store.getRechCustomers().find(function (c) {
            return [c.firma, c.ansprechpartner].some(function (v) { return String(v || '').trim().toLowerCase() === n; });
        });
        return k ? k.id : '';
    }

    // Positionen mit dem gebuchten Bruttobetrag (je Steuersatz); null = nicht automatisch moeglich
    function positionenAus(sale, klein) {
        var teile = [sale.marke, sale.artikeltyp, sale.beschreibung, sale.groesse ? '(Gr. ' + sale.groesse + ')' : '']
            .filter(function (v) { return v && v !== 'Rechnung'; });
        var basis = { beschreibung: teile.join(' ') || 'Verkauf', menge: 1, einheit: 'Stück', lagerArtikelId: null };
        var waren = einkaufIds(sale).map(function (id) {
            return Store.getPurchases(true).find(function (p) { return p.id === id; });
        }).filter(Boolean);
        var diff = klein ? 0 : waren.filter(function (p) { return p.differenzbesteuert; }).length;
        if (diff && diff !== waren.length) return null;
        return Store.salePerRate(sale, 19).map(function (r) {
            var brutto = RechnungSummen.r2(r.brutto);
            if (diff) return Object.assign({}, basis, { einzelpreis: brutto, mwstSatz: null, differenzbesteuert: true, warenart: waren[0].warenart || 'gebraucht' });
            var satz = klein ? 0 : r.satz;
            return Object.assign({}, basis, { einzelpreis: RechnungSummen.r2(brutto / (1 + satz / 100)), mwstSatz: satz });
        });
    }

    function ausVerkaeufen(sales) {
        var klein = istKlein(), positionen = [];
        for (var i = 0; i < sales.length; i++) {
            var grund = sperrgrund(sales[i], '');
            if (grund) return nein(grund);
            var p = positionenAus(sales[i], klein);
            if (!p) return nein('Differenz- und regelbesteuerte Artikel in einem Paket: bitte die Rechnung von Hand erstellen.');
            positionen = positionen.concat(p);
        }
        var kunden = sales.map(kundeZu);
        return RechFormular.speichereEntwurf({
            typ: 'rechnung',
            kundeId: kunden.every(function (k) { return k === kunden[0]; }) ? kunden[0] : '',
            verkaufIds: sales.map(function (s) { return s.id; }),
            positionen: positionen,
            datum: heute(),
            datumsOption: 'lieferdatum',
            lieferdatum: sales.map(function (s) { return s.datum; }).sort().pop(),
            zahlungsbedingungen: 'Der Betrag wurde bereits bezahlt.',
            verkaufsplattform: sales[0].verkaufsplattform || ''
        });
    }

    function ausLager(artikel) {
        var klein = istKlein();
        var belegt = artikel.map(function (a) {
            return offeneBelege('').find(function (d) { return (d.positionen || []).some(function (p) { return p.lagerArtikelId === a.id; }); });
        }).filter(Boolean)[0];
        if (belegt) return nein('Ein Artikel steht schon auf: ' + name(belegt) + '.');
        return RechFormular.speichereEntwurf({
            typ: 'rechnung', kundeId: '', datum: heute(),
            positionen: artikel.map(function (a) {
                var text = [a.artikelNr ? '[' + a.artikelNr + ']' : '', a.marke, a.artikeltyp, a.beschreibung, a.groesse ? '(Gr. ' + a.groesse + ')' : ''].filter(Boolean).join(' ');
                var p = { beschreibung: text || 'Artikel', menge: 1, einheit: 'Stück', einzelpreis: '', lagerArtikelId: a.id, mwstSatz: klein ? 0 : 19 };
                if (a.differenzbesteuert && !klein) { p.differenzbesteuert = true; p.mwstSatz = null; p.warenart = a.warenart || 'gebraucht'; }
                return p;
            })
        });
    }

    // ids: Verkaufs-IDs oder Lager-Artikel-IDs -> { ok, fehler?, dokument? } (Entwurf ohne Nummer)
    function entwurfAus(ids) {
        var sales = Store.getSales(true), purchases = Store.getPurchases(true);
        var verkaeufe = [], frei = [];
        ids = ids || [];
        for (var i = 0; i < ids.length; i++) {
            var id = ids[i];
            var sale = sales.find(function (s) { return s.id === id; });
            if (!sale) {
                var art = purchases.find(function (p) { return p.id === id; });
                if (!art || art.storniert) return nein('Artikel oder Verkauf nicht gefunden.');
                sale = sales.find(function (s) { return aktiv(s) && einkaufIds(s).indexOf(id) >= 0; });
                if (!sale) {
                    if (art.status !== 'verfuegbar') return nein('Ein Artikel ist weder verfügbar noch als Verkauf gebucht.');
                    frei.push(art);
                    continue;
                }
            }
            if (verkaeufe.indexOf(sale) < 0) verkaeufe.push(sale);
        }
        if (verkaeufe.length && frei.length) return nein('Bitte verkaufte und noch verfügbare Artikel getrennt abrechnen.');
        if (verkaeufe.length) return ausVerkaeufen(verkaeufe);
        if (frei.length) return ausLager(frei);
        return nein('Bitte zuerst einen Artikel oder Verkauf auswählen.');
    }

    function verkaeufeVon(dok) {
        var sales = Store.getSales(true);
        return (dok.verkaufIds || []).map(function (id) { return sales.find(function (s) { return s.id === id; }); });
    }

    // Vor dem Nummernzug (RechFormular): null = in Ordnung, sonst Fehlertext
    function pruefeVerknuepfung(dok, klein) {
        var sales = verkaeufeVon(dok);
        for (var i = 0; i < sales.length; i++) {
            var grund = sales[i] ? sperrgrund(sales[i], dok.id) : 'Der zugehörige Verkauf wurde gelöscht.';
            if (grund) return grund;
        }
        var summen = RechnungSummen.berechne(dok.positionen, klein);
        var ohneSatz = klein || (dok.positionen || []).some(function (p) { return p.differenzbesteuert; });
        var soll = {}, ist = ohneSatz ? { alle: summen.brutto } : summen.bruttoJeSatz;
        sales.forEach(function (s) {
            Store.salePerRate(s, 19).forEach(function (r) {
                var k = ohneSatz ? 'alle' : r.satz;
                soll[k] = (soll[k] || 0) + r.brutto;
            });
        });
        // Rundung: netto/brutto trifft nicht jeden Centbetrag
        var spiel = 0.01 * sales.length + 0.001;
        var passt = Object.keys(Object.assign({}, soll, ist)).every(function (k) { return Math.abs((soll[k] || 0) - (ist[k] || 0)) <= spiel; });
        return passt ? null : 'Betrag oder Steuersatz weichen vom gebuchten Verkauf ab. Die Rechnung muss zum Verkauf passen.';
    }

    function zahlDatum(dok) {
        return verkaeufeVon(dok).filter(Boolean).map(function (s) { return s.datum; }).sort().pop() || heute();
    }

    // Nach dem Fertigstellen: Verkauf an den Beleg haengen. Betrag und Datum bleiben unangetastet.
    function verknuepfe(dok) {
        var ids = dok.verkaufIds || [];
        var sales = Store.getAllSalesRaw();
        sales.forEach(function (s) {
            if (ids.indexOf(s.id) < 0) return;
            var alt = Object.assign({}, s);
            s._invoiceId = dok.id;
            s._verknuepft = true;
            Store._stampRecord(s);
            Store._addAuditEntry('bearbeitet', 'verkauf', s.id, alt, s, 'Mit Rechnung ' + (dok.nummer || '') + ' verknüpft');
        });
        Store.set('sales', sales);
    }

    function verknuepfte(invoiceId) {
        return Store.getSales(true).filter(function (s) { return s._invoiceId === invoiceId && s._verknuepft && !s.storniert; });
    }
    function istVerknuepft(invoiceId) { return verknuepfte(invoiceId).length > 0; }

    // "Bezahlt" bei verknuepftem Beleg: nur Status, keine Buchung
    function bezahltSetzen(inv) {
        var datum = verknuepfte(inv.id).map(function (s) { return s.datum; }).sort().pop();
        return !!Store.saveRechInvoice(Object.assign({}, inv, { status: 'bezahlt', bezahltAm: datum || heute() }));
    }

    // ---- Oberflaeche ----
    function oeffne(dok) {
        if (typeof RechApp === 'undefined') {
            // eigenstaendige Lager-Seite: der Entwurf steht oben in der Rechnungsliste
            setTimeout(function () { location.href = '../rechnungen/index.html'; }, 400);
            return;
        }
        var app = typeof App !== 'undefined' && App.pages && App.pages.rechnungen ? App : null;
        if (app && app.currentPage !== 'rechnungen') {
            app.navigate('rechnungen');
            if (app.currentPage !== 'rechnungen') return;
            // nach dem Rendern durch App (ebenfalls requestAnimationFrame), sonst ueberschreibt mount() die Seite
            requestAnimationFrame(function () { RechApp.navigate('beleg-neu', { entwurfId: dok.id }); });
            return;
        }
        RechApp.navigate('beleg-neu', { entwurfId: dok.id });
    }

    function klick(e) {
        var el = e.target.closest ? e.target.closest('[data-rechnung-aus]') : null;
        if (!el) return;
        e.preventDefault();
        var auswahl = el.getAttribute('data-rechnung-aus') === 'lager-auswahl';
        var r = entwurfAus(auswahl ? Array.from(Lager._selected) : [el.getAttribute('data-id')]);
        if (!r.ok) { Utils.showToast(r.fehler, 'error'); return; }
        if (auswahl) Lager._selected.clear();
        if (typeof App !== 'undefined' && App.closeModal) App.closeModal();
        Utils.showToast('Rechnungsentwurf angelegt.', 'success');
        oeffne(r.dokument);
    }
    if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', klick);

    return { entwurfAus: entwurfAus, pruefeVerknuepfung: pruefeVerknuepfung, zahlDatum: zahlDatum, verknuepfe: verknuepfe,
        istVerknuepft: istVerknuepft, bezahltSetzen: bezahltSetzen };
})();
if (typeof window !== 'undefined') window.RechAusVerkauf = RechAusVerkauf;
