// ============================================
// RechAusVerkauf — Rechnung aus gebuchtem Verkauf oder Lagerartikel
//
// Die Einnahme steht schon (Verkauf). Der Verkauf bleibt die einzige Buchung und Steuerquelle; die
// Rechnung ist nur das Dokument. Der Bezug steht allein am Beleg (ausVerkaufIds): an Verkauf und Lager
// wird nichts geschrieben. Alle Auswertungen lassen Belege mit ausVerkaufIds aus.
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

    function warenZu(sale) {
        var alleWaren = Store.getPurchases(true);
        return einkaufIds(sale).map(function (id) { return alleWaren.find(function (p) { return p.id === id; }); }).filter(Boolean);
    }
    function klein(sale) {
        var e = Store.getSettings();
        return (typeof SteuerStatus !== 'undefined' ? SteuerStatus.fuerVorgang(sale, e) : (sale.ustBehandlung || e.ustMode)) === 'klein';
    }
    // Wie der Verkauf besteuert ist; { fehler } wenn daraus kein eindeutig richtiger Beleg wird
    function behandlung(sale) {
        var b = { klein: klein(sale), diff: false, ausfuhr: false };
        if (b.klein) return b;
        var waren = warenZu(sale);
        var diff = waren.filter(function (p) { return p.differenzbesteuert; }).length;
        if (diff && diff !== waren.length) return { fehler: 'Differenz- und regelbesteuerte Artikel in einem Paket: bitte die Rechnung von Hand erstellen.' };
        b.diff = !!diff;
        var land = sale.land;
        if (!land || land === 'DE') return b;
        if (Utils.istDrittland(land)) {
            b.ausfuhr = !!sale.ausfuhrnachweis; // ohne Nachweis deutsche Steuer wie in der Voranmeldung
            if (b.ausfuhr && b.diff) return { fehler: 'Ausfuhr mit Differenzbesteuerung: bitte die Rechnung von Hand erstellen.' };
            return b;
        }
        if (typeof OSS === 'undefined' || !OSS._ueberSchwelleIds) return { fehler: 'Verkauf ins EU-Ausland: Die OSS-Schwelle kann hier nicht geprüft werden. Bitte die Rechnung in der Haupt-App erstellen.' };
        if (OSS._ueberSchwelleIds(parseInt(String(sale.datum).slice(0, 4), 10)).has(sale.id)) {
            return { fehler: 'OSS-Verkauf (Steuersatz des Ziellandes): bitte die Rechnung von Hand erstellen.' };
        }
        return b;
    }

    // Steht ein gestellter, nicht stornierter Beleg zum Verkauf? Dann darf der Verkauf nicht storniert,
    // gelöscht, retourniert oder im Betrag geändert werden. Entwürfe zählen nicht. Braucht nur Store.
    var SPERRTEXT = 'Zu diesem Verkauf gibt es eine Rechnung. Storniere zuerst die Rechnung.';
    function verkaufGesperrt(saleId) {
        var da = (Store.getRechInvoices() || []).some(function (d) {
            return d.typ === 'rechnung' && d.status !== 'storniert' && !d._storniert && !d.geloescht
                && (d.ausVerkaufIds || []).indexOf(saleId) >= 0;
        });
        return da ? SPERRTEXT : '';
    }

    // Bearbeiten: gesperrt ist nur, was der Beleg spiegelt (Betrag, Datum, Land, Artikel).
    // Gebühren, Kosten, Notizen usw. bleiben änderbar.
    function kern(s) {
        return JSON.stringify([Number(s.verkaufspreis) || 0, Number(s.versandkostenKaeufer) || 0, s.datum || '',
            s.land || 'DE', !!s.ausfuhrnachweis, einkaufIds(s)]);
    }
    function aenderungGesperrt(alt, neu) {
        return kern(alt) === kern(neu) ? '' : verkaufGesperrt(alt.id);
    }

    // Warum darf zu diesem Verkauf keine (weitere) Rechnung entstehen? null = frei
    function sperrgrund(sale, ausserId) {
        if (!aktiv(sale)) return 'Der Verkauf ist storniert.';
        if (sale._invoiceId) return 'Dieser Verkauf stammt aus einer Rechnung.';
        if (sale._typ === 'gutschrift' || !((parseFloat(sale.verkaufspreis) || 0) > 0)) return 'Zu diesem Eintrag kann keine Rechnung erstellt werden.';
        if ((Store.getRetouren ? Store.getRetouren() : []).some(function (r) { return r.saleId === sale.id; })) {
            return 'Zu diesem Verkauf gibt es eine Retoure oder Erstattung.';
        }
        var waren = einkaufIds(sale);
        var beleg = offeneBelege(ausserId).find(function (d) {
            return (d.ausVerkaufIds || []).indexOf(sale.id) >= 0
                || (d.positionen || []).some(function (p) { return p.lagerArtikelId && waren.indexOf(p.lagerArtikelId) >= 0; });
        });
        if (beleg) return 'Zu diesem Verkauf gibt es schon ' + name(beleg) + '.';
        return behandlung(sale).fehler || null;
    }

    function kundeZu(sale) {
        var n = String(sale.kaeufer || '').trim().toLowerCase();
        if (!n) return '';
        var k = Store.getRechCustomers().find(function (c) {
            return [c.firma, c.ansprechpartner].some(function (v) { return String(v || '').trim().toLowerCase() === n; });
        });
        return k ? k.id : '';
    }

    // Positionen mit dem gebuchten Bruttobetrag (je Steuersatz)
    function positionenAus(sale, b) {
        var teile = [sale.marke, sale.artikeltyp, sale.beschreibung, sale.groesse ? '(Gr. ' + sale.groesse + ')' : ''].filter(Boolean);
        var basis = { beschreibung: teile.join(' ') || 'Verkauf', menge: 1, einheit: 'Stück', lagerArtikelId: null };
        var ware = warenZu(sale)[0] || {};
        return Store.salePerRate(sale, 19).map(function (r) {
            var brutto = RechnungSummen.r2(r.brutto);
            if (b.diff) return Object.assign({}, basis, { einzelpreis: brutto, mwstSatz: null, differenzbesteuert: true, warenart: ware.warenart || 'gebraucht' });
            var satz = b.klein || b.ausfuhr ? 0 : r.satz;
            return Object.assign({}, basis, { einzelpreis: RechnungSummen.r2(brutto / (1 + satz / 100)), mwstSatz: satz });
        });
    }

    function gleich(a, b) { return a.klein === b.klein && a.diff === b.diff && a.ausfuhr === b.ausfuhr; }

    // Liefer-/Leistungszeitpunkt = Verkaufsdatum (bei mehreren Verkaeufen der Zeitraum)
    function leistung(sales) {
        var tage = sales.map(function (s) { return s.datum; }).sort();
        var von = tage[0], bis = tage[tage.length - 1];
        return von === bis
            ? { datumsOption: 'lieferdatum', lieferdatum: von, lieferVon: '', lieferBis: '' }
            : { datumsOption: 'lieferzeitraum', lieferdatum: '', lieferVon: von, lieferBis: bis };
    }

    function ausVerkaeufen(sales, opts) {
        // Gibt es schon einen automatischen Entwurf zu diesem Verkauf: den liefern statt "gibt es schon"
        if (sales.length === 1 && !(opts && opts.id)) {
            var da = Store.getRechEntwuerfe().find(function (d) { return d.id === 'auto-' + sales[0].id && !d.geloescht; });
            if (da) return { ok: true, dokument: da, vorhanden: true };
        }
        var positionen = [], erste = null;
        for (var i = 0; i < sales.length; i++) {
            var grund = sperrgrund(sales[i], '');
            if (grund) return nein(grund);
            var b = behandlung(sales[i]);
            if (erste && !gleich(erste, b)) return nein('Die Verkäufe sind unterschiedlich besteuert. Bitte getrennte Rechnungen erstellen.');
            erste = b;
            positionen = positionen.concat(positionenAus(sales[i], b));
        }
        var kunden = sales.map(kundeZu);
        // Feste ID nur fuer automatische Entwuerfe (RechAutoEntwurf)
        var fest = opts && opts.id ? { id: opts.id, autoEntwurf: true } : {};
        return RechFormular.speichereEntwurf(Object.assign(fest, {
            typ: 'rechnung',
            kundeId: kunden.every(function (k) { return k === kunden[0]; }) ? kunden[0] : '',
            ausVerkaufIds: sales.map(function (s) { return s.id; }),
            isKlein: erste.klein,
            positionen: positionen,
            datum: heute(),
            steuerbefreiung: erste.ausfuhr ? 'Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1a, § 6 UStG)' : undefined,
            zahlungsbedingungen: 'Der Betrag wurde bereits bezahlt.',
            verkaufsplattform: sales[0].verkaufsplattform || ''
        }, leistung(sales)));
    }

    function ausLager(artikel) {
        var kleinHeute = istKlein();
        var belegt = artikel.map(function (a) {
            return offeneBelege('').find(function (d) { return (d.positionen || []).some(function (p) { return p.lagerArtikelId === a.id; }); });
        }).filter(Boolean)[0];
        if (belegt) return nein('Ein Artikel steht schon auf: ' + name(belegt) + '.');
        return RechFormular.speichereEntwurf({
            typ: 'rechnung', kundeId: '', datum: heute(),
            positionen: artikel.map(function (a) {
                var text = [a.artikelNr ? '[' + a.artikelNr + ']' : '', a.marke, a.artikeltyp, a.beschreibung, a.groesse ? '(Gr. ' + a.groesse + ')' : ''].filter(Boolean).join(' ');
                var p = { beschreibung: text || 'Artikel', menge: 1, einheit: 'Stück', einzelpreis: '', lagerArtikelId: a.id, mwstSatz: kleinHeute ? 0 : 19 };
                if (a.differenzbesteuert && !kleinHeute) { p.differenzbesteuert = true; p.mwstSatz = null; p.warenart = a.warenart || 'gebraucht'; }
                return p;
            })
        });
    }

    // ids: Verkaufs-IDs oder Lager-Artikel-IDs -> { ok, fehler?, dokument? } (Entwurf ohne Nummer)
    function entwurfAus(ids, opts) {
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
        if (verkaeufe.length) return ausVerkaeufen(verkaeufe, opts);
        if (frei.length) return ausLager(frei);
        return nein('Bitte zuerst einen Artikel oder Verkauf auswählen.');
    }

    function verkaeufeVon(dok) {
        var sales = Store.getSales(true);
        return (dok.ausVerkaufIds || []).map(function (id) { return sales.find(function (s) { return s.id === id; }); });
    }
    function kleinBei(dok) {
        var s = verkaeufeVon(dok).filter(Boolean)[0];
        return s ? klein(s) : !!dok.isKlein;
    }

    // Vor dem Nummernzug (RechFormular): Der Beleg muss den Verkauf spiegeln. null = in Ordnung
    function pruefeVerknuepfung(dok) {
        if (dok.typ !== 'rechnung') return 'Zu einem Verkauf kann nur eine Rechnung erstellt werden.';
        var sales = verkaeufeVon(dok), erste = null;
        for (var i = 0; i < sales.length; i++) {
            var grund = sales[i] ? sperrgrund(sales[i], dok.id) : 'Der zugehörige Verkauf wurde gelöscht.';
            if (grund) return grund;
            var b = behandlung(sales[i]);
            if (erste && !gleich(erste, b)) return 'Die Verkäufe sind unterschiedlich besteuert.';
            erste = b;
        }
        var soll = leistung(sales);
        if (['datumsOption', 'lieferdatum', 'lieferVon', 'lieferBis'].some(function (k) { return (dok[k] || '') !== soll[k]; })) {
            return 'Das Liefer-/Leistungsdatum muss das Verkaufsdatum sein.';
        }
        var pos = dok.positionen || [];
        if (pos.some(function (p) { return p.lagerArtikelId; })) return 'Zusätzliche Lagerartikel gehören auf eine eigene Rechnung.';
        if (pos.some(function (p) { return !!p.differenzbesteuert !== erste.diff; })) return 'Die Besteuerung der Positionen weicht vom Verkauf ab (§ 25a).';
        if (erste.ausfuhr) {
            var kunde = Store.getRechCustomers().find(function (c) { return c.id === dok.kundeId; }) || {};
            if (!Utils.istDrittland(kunde.land)) return 'Ausfuhr: Der Kunde braucht eine Anschrift außerhalb der EU.';
        }
        var summen = RechnungSummen.berechne(pos, erste.klein);
        var ohneSatz = erste.klein || erste.diff;
        var erwartet = {}, ist = ohneSatz ? { alle: summen.brutto } : summen.bruttoJeSatz;
        sales.forEach(function (s) {
            Store.salePerRate(s, 19).forEach(function (r) {
                var k = ohneSatz ? 'alle' : (erste.ausfuhr ? 0 : r.satz);
                erwartet[k] = (erwartet[k] || 0) + r.brutto;
            });
        });
        // Rundung: netto/brutto trifft nicht jeden Centbetrag
        var spiel = 0.01 * sales.length + 0.001;
        var passt = Object.keys(Object.assign({}, erwartet, ist)).every(function (k) { return Math.abs((erwartet[k] || 0) - (ist[k] || 0)) <= spiel; });
        return passt ? null : 'Betrag oder Steuersatz weichen vom gebuchten Verkauf ab. Die Rechnung muss zum Verkauf passen.';
    }

    function zahlDatum(dok) {
        return verkaeufeVon(dok).filter(Boolean).map(function (s) { return s.datum; }).sort().pop() || heute();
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
        Utils.showToast(r.vorhanden ? 'Rechnungsentwurf geöffnet.' : 'Rechnungsentwurf angelegt.', 'success');
        oeffne(r.dokument);
    }
    if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', klick);

    return { entwurfAus: entwurfAus, pruefeVerknuepfung: pruefeVerknuepfung, zahlDatum: zahlDatum, kleinBei: kleinBei, verkaufGesperrt: verkaufGesperrt, aenderungGesperrt: aenderungGesperrt };
})();
if (typeof window !== 'undefined') window.RechAusVerkauf = RechAusVerkauf;
