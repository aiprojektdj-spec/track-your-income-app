// ============================================
// USt-Voranmeldung (UVA)
// §18 UStG – Nur für Regelbesteuerung
// ============================================
const UstVoranmeldung = {
    _year:    new Date().getFullYear(),
    _quartal: Math.floor(new Date().getMonth() / 3), // 0-3, nur im Quartal-Modus genutzt
    _monat:   new Date().getMonth(),                 // 0-11, nur im Monat-Modus genutzt

    _isRegel() {
        return (Store.getSettings().ustMode || 'klein') === 'regel';
    },

    // Soll-Versteuerung (§13 UStG, Regelfall) = Leistungszeitpunkt zählt, egal ob bezahlt
    // (s. _steuerentstehung; Anzahlungen vor der Leistung zum Zahlungszeitpunkt).
    // Ist-Versteuerung (§20 UStG, nur bis 800k€ Vorjahresumsatz/Freiberufler) = Zahlungsdatum zählt.
    _isSoll() {
        return (Store.getSettings().ustVersteuerungsart || 'soll') !== 'ist';
    },

    // monatlich oder vierteljährlich — wie das Finanzamt es festgelegt hat. Die gesetzlichen
    // Regeln dazu stehen in _voranmeldungsRegeln()/_monatspflicht(); die Einstellung bleibt maßgeblich.
    _typ() {
        return (Store.getSettings().ustVaPeriodenTyp || 'quartal') === 'monat' ? 'monat' : 'quartal';
    },

    // §18 Abs.2 UStG je Besteuerungszeitraum (Audit 2026-10-13, T09):
    //  - monatlich, wenn die Steuer des Vorjahres MEHR als die Grenze beträgt:
    //    7.500 € (2009–2024), 9.000 € ab 2025
    //  - Befreiung möglich bis 1.000 € (2009–2024) bzw. 2.000 € ab 2025
    //  - Gründer: im Jahr der Aufnahme und im Folgejahr monatlich (Satz 4) — ausgesetzt für die
    //    Besteuerungszeiträume 2021 bis 2026 (Satz 6): dann gelten die normalen Grenzen mit der
    //    voraussichtlichen (Gründungsjahr) bzw. auf ein Jahr umgerechneten (Folgejahr) Steuer.
    _voranmeldungsRegeln(year) {
        return {
            monatAb: year >= 2025 ? 9000 : 7500,
            befreiungBis: year >= 2025 ? 2000 : 1000,
            gruenderMonatlich: !(year >= 2021 && year <= 2026)
        };
    },

    // Gesetzlicher Normalfall für `year`. pflicht: true/false, oder null, wenn er von der
    // voraussichtlichen Steuer des Gründungsjahres abhängt, die Stackr nicht kennt.
    _monatspflicht(year, vjZahllast, taetigkeitsbeginn) {
        const r = this._voranmeldungsRegeln(year);
        const tb = /^\d{4}-\d{2}-\d{2}$/.test(String(taetigkeitsbeginn || '')) ? taetigkeitsbeginn : '';
        const tbJahr = tb ? parseInt(tb.slice(0, 4), 10) : null;
        if (tbJahr === year || tbJahr === year - 1) {
            if (r.gruenderMonatlich) return { pflicht: true, grund: 'gruender', grenze: r.monatAb };
            if (tbJahr === year) return { pflicht: null, grund: 'schaetzung', grenze: r.monatAb };
            const monate = 12 - parseInt(tb.slice(5, 7), 10) + 1;
            const hochgerechnet = (parseFloat(vjZahllast) || 0) * 12 / monate;
            return { pflicht: hochgerechnet > r.monatAb, grund: 'hochrechnung', grenze: r.monatAb, wert: hochgerechnet };
        }
        return { pflicht: (parseFloat(vjZahllast) || 0) > r.monatAb, grund: 'vorjahr', grenze: r.monatAb, wert: parseFloat(vjZahllast) || 0 };
    },

    _idx() {
        return this._typ() === 'monat' ? this._monat : this._quartal;
    },

    // Tag, an dem die Steuer bei Sollbesteuerung entsteht (§13 Abs.1 Nr.1a S.1 UStG): mit Ablauf
    // des Voranmeldungszeitraums, in dem die Leistung ausgeführt wurde — nicht der, in dem die
    // Rechnung geschrieben wurde (Audit 2026-10-13, T04). Maßgeblich ist das auf der Rechnung
    // gewählte Datumsfeld; ohne Liefer-/Leistungsangabe gilt laut Rechnung "Leistungsdatum
    // entspricht Rechnungsdatum". Bei einem Leistungszeitraum ist die Leistung mit dessen Ende
    // ausgeführt.
    _steuerentstehung(inv) {
        if (!inv) return '';
        // Gutschrift/Stornorechnung berichtigen die Bemessungsgrundlage im Zeitraum der
        // Berichtigung (§17 Abs. 1 UStG) — das ursprüngliche Lieferdatum darf auf dem Dokument
        // stehen, verschiebt die Korrektur aber nicht in die bereits gemeldete Periode
        // (Steuer-Audit 2026-10-14/18, R-TAX-06: Q1/Q2 0/0 statt 19/−19 €).
        if (inv.typ === 'gutschrift' || inv.typ === 'stornorechnung') return inv.datum;
        if (inv.datumsOption === 'lieferdatum' && inv.lieferdatum) return inv.lieferdatum;
        if (inv.datumsOption === 'lieferzeitraum' && inv.lieferBis) return inv.lieferBis;
        return inv.datum;
    },

    // Berechnet Kennzahlen für einen Zeitraum
    _calcPeriode(startDate, endDate) {
        // Steuerstatus je Vorgang (T06): Vorgänge aus einer Kleinunternehmer-Zeit gehören nie in
        // die Voranmeldung, auch wenn die Firma heute regelbesteuert ist.
        const _settingsUva = Store.getSettings();
        const _regelUva = v => typeof SteuerStatus === 'undefined' || SteuerStatus.istRegel(v, _settingsUva);
        const purchases = Store.getPurchases().filter(p => Utils.isInPeriod(p.datum, startDate, endDate));
        const expenses  = Store.getExpenses().filter(e => Utils.isInPeriod(e.datum, startDate, endDate));
        const retouren  = Store.getRetouren().filter(r => Utils.isInPeriod(r.datum, startDate, endDate));

        // §25a UStG Differenzbesteuerung: Lookup für Sales→Purchase-Verknüpfung (Flag lebt am
        // Lager-Purchase, s. js/lager.js). Positionen/Sales mit differenzbesteuert=true werden unten
        // aus den normalen bruttoUmsatz19/7-Summen ausgeschlossen und stattdessen über die Marge
        // (SteuerBerechnung.margeEinzeldifferenz/margeGesamtdifferenz) in Kz. 81 eingerechnet.
        const purchasesById25a = {};
        Store.getPurchases(true).forEach(p => { purchasesById25a[p.id] = p; });
        // Sammelverkauf (mehrere Einkauf-IDs, s. purchaseIds): ALLE verknüpften Einkäufe berücksichtigen,
        // nicht nur den ersten — sonst fehlt bei Bündelverkäufen mit mehreren §25a-Artikeln der Großteil
        // des Einkaufspreises in der Margenermittlung.
        const _linkedPurchases25a = s => {
            const ids = (s.purchaseIds && s.purchaseIds.length) ? s.purchaseIds : (s.purchaseId ? [s.purchaseId] : []);
            return ids.map(id => purchasesById25a[id]).filter(Boolean);
        };
        const _istDiff25aSale = s => _linkedPurchases25a(s).some(p => p.differenzbesteuert);
        const _sumEk25a = s => _linkedPurchases25a(s).reduce((sum, p) => sum + (parseFloat(p.einkaufspreis) || 0), 0);
        // Gemeinsamer Schlüssel für Position UND zugehörige §17-Korrektur: die verknüpften
        // Lagerartikel. Nur darüber kann margeEinzeldifferenz() eine Retoure gegen genau die
        // Position verrechnen, zu der sie gehört — der Floor bei 0 bleibt dabei pro Position.
        // Sortiert, damit Sammelverkauf und Retoure darauf denselben Schlüssel ergeben.
        const _ref25a = ids => (ids || []).filter(Boolean).map(String).sort().join('|');
        const _refSale25a = s => _ref25a(_linkedPurchases25a(s).map(p => p.id));
        // §25a Abs. 3 Satz 3 UStG: Pauschalmarge von 30 % des Verkaufspreises, wenn der
        // Einkaufspreis eines KUNSTGEGENSTANDS (Anlage 2 Nr. 53) nicht ermittelbar oder
        // unbedeutend ist. Die Warenart wird mitgeprueft — fuer Sammlungsstuecke und
        // Antiquitaeten (Nr. 54) sieht Satz 3 keine Pauschale vor.
        const _istPauschal25a = p => !!(p && p.pauschalmarge && p.warenart === 'kunst');
        // BEWUSSTE GRENZE beim Sammelverkauf: die Pauschale bemisst sich am Verkaufspreis DES
        // Gegenstands. Haengen an einem Verkauf mehrere Lagerartikel, laesst sich der Erloes nicht
        // verlaesslich auf sie aufteilen — dann bleibt es bei vk-ek fuer den ganzen Verkauf, statt
        // 30 % auf einen Erloes anzusetzen, der zum groesseren Teil zu anderer Ware gehoert.
        // Greift also nur, wenn der Verkauf genau einen Artikel betrifft und der pauschal ist.
        const _saleIstPauschal25a = s => {
            const ps = _linkedPurchases25a(s);
            return ps.length === 1 && _istPauschal25a(ps[0]);
        };
        const diff25aPositionenRoh = [];

        // Brutto-Umsätze nach Steuersatz aufteilen (Feld: steuersatz, Default: 19 nur wenn nicht gesetzt)
        const _rate = item => {
            // Gemischte Rechnung (js/store.js createSaleFromInvoice): dominanten Satz (größter
            // Anteil) liefern — nur für Stellen relevant, die zwingend EINEN Satz brauchen
            // (z.B. Retouren-Zuordnung); die eigentliche Summenbildung nutzt _perRateGroups().
            if (item && item.steuersaetze && Object.keys(item.steuersaetze).length) {
                var keys = Object.keys(item.steuersaetze);
                var best = keys[0];
                keys.forEach(function (k) { if (Math.abs(item.steuersaetze[k]) > Math.abs(item.steuersaetze[best])) best = k; });
                return parseFloat(best);
            }
            const r = parseFloat(item.steuersatz);
            return isNaN(r) ? 19 : r;
        };
        const _brutto = item => (parseFloat(item.verkaufspreis) || 0) + (parseFloat(item.versandkostenKaeufer) || 0);
        // Liefert [{satz, brutto}] — bei einem Sale mit gemischten Sätzen (sale.steuersaetze,
        // s. store.js createSaleFromInvoice) satzgenau, sonst ein einzelner Eintrag über _rate()/_brutto().
        const _perRateGroups = item => {
            if (item && item.steuersaetze && Object.keys(item.steuersaetze).length) {
                return Object.keys(item.steuersaetze).map(function (k) { return { satz: parseFloat(k), brutto: item.steuersaetze[k] }; });
            }
            return [{ satz: _rate(item), brutto: _brutto(item) }];
        };

        let bruttoUmsatz19 = 0, bruttoUmsatz7 = 0;
        let nettoIgLieferung = 0, nettoIgLeistung = 0, nettoAusfuhr = 0;
        // Kz. 45 — nicht steuerbare Umsätze (Leistungsort im Ausland): B2B-Dienstleistungen an
        // Drittlandsunternehmer (§3a Abs. 2 UStG) und OSS-Fernverkäufe (§3c UStG). Fehlte bis zum
        // Steuer-Audit 2026-10-18 (U02/U03); die Drittland-Leistung stand fälschlich in Kz. 43.
        let nettoNichtSteuerbar = 0;

        // Marktplatz-Verkäufe mit erfasstem Land (sale.land), die NICHT in die deutsche
        // Umsatzsteuer gehören:
        // - EU-Privatkäufer ab Überschreiten der §3c-Schwelle → USt des Ziellandes, Meldung über
        //   OSS (js/oss.js entscheidet, §25a-Verkäufe sind dort schon ausgenommen).
        // - Drittland MIT Ausfuhrnachweis → steuerfreie Ausfuhrlieferung (§4 Nr. 1a, §6 UStG),
        //   Kz. 43 mit dem vollen Preis. Ohne Nachweis bleibt es bei deutscher USt — die Befreiung
        //   hängt am Beleg- und Buchnachweis (§6 Abs. 4 UStG, §§ 8 ff. UStDV).
        // Annahme: Das gilt auch für §25a-Ware — §25a Abs. 7 Nr. 3 schließt nur §3c und die
        // ig. Lieferung aus, nicht die Ausfuhrbefreiung.
        // Verkäufe aus Rechnungen (_invoiceId) laufen weiter über den Rechnungspfad unten.
        const _ossSaleIds = (typeof OSS !== 'undefined' && typeof OSS._ueberSchwelleIds === 'function')
            ? OSS._ueberSchwelleIds(parseInt(String(startDate).slice(0, 4), 10)) : new Set();
        const _istAusfuhrSale = s => !s._invoiceId && !!s.ausfuhrnachweis && Utils.istDrittland(s.land);
        const _nichtInDeUSt = s => !s._invoiceId && (_ossSaleIds.has(s.id) || _istAusfuhrSale(s));
        // Liefert true, wenn der Verkauf hier abschließend behandelt ist (Ausfuhr gezählt bzw. OSS).
        const _sonderfallSale = s => {
            if (_istAusfuhrSale(s)) { nettoAusfuhr += _brutto(s); return true; }
            return _ossSaleIds.has(s.id);
        };

        if (this._isSoll() && typeof Store.getRechInvoices === 'function') {
            // OSS (§3c UStG): sobald die EU-weite 10.000€-Jahresschwelle überschritten ist, ist für
            // EU-B2C-Fernverkäufe die USt des Ziellandes fällig statt deutscher USt — diese Rechnungen
            // dürfen dann nicht zusätzlich in die deutsche UVA einfließen (sonst Doppelbesteuerung).
            const customers  = (typeof Store.getRechCustomers === 'function') ? Store.getRechCustomers() : [];
            const euLaender  = (typeof Vorsteuer !== 'undefined') ? Vorsteuer.EU_LAENDER : [];
            const periodYear = parseInt(String(startDate).slice(0, 4), 10);
            // §3c Abs. 4 UStG: Schwellen-Überschreitung wirkt prospektiv ab dem Umsatz, der die
            // 10.000€ reißt — NICHT rückwirkend auf bereits getätigte Umsätze desselben Jahres.
            // Nur die Vorjahresschwelle (Satz 2) wirkt rückwirkend ab dem 1. Umsatz. Darum hier
            // pro Rechnung prüfen (chronologische Laufsumme), statt ein Jahres-Flag auf jede Periode
            // anzuwenden — sonst verschwinden früh im Jahr korrekt dt.-versteuerte Rechnungen aus der
            // UVA, sobald die Schwelle später im Jahr überschritten wird.
            const ossUeberInvoiceIds = (typeof OSS !== 'undefined') ? OSS._ueberSchwelleIds(periodYear) : null;

            // Soll: alle ausgestellten Rechnungen zum Rechnungsdatum, unabhängig vom Zahlungseingang.
            // Gutschriften (Kreditnoten) laufen mit umgekehrtem Vorzeichen mit — sie mindern die
            // Bemessungsgrundlage zum Gutschriftsdatum (§17 UStG Änderung der Bemessungsgrundlage).
            // Storno nach Modell 2 (js/storno-vorgang.js, Audit 2026-10-13 L1): die ursprünglich
            // ausgestellte Rechnung bleibt in ihrem Leistungszeitraum, die Stornorechnung mindert im
            // Zeitraum ihres Datums (§17 UStG). Ältere Stornos (ohne Modell) verschwinden wie bisher.
            const _warAusgestellt = st => st === 'versendet' || st === 'bezahlt';
            const sollInvoices = Store.getRechInvoices().filter(i => !i.ausVerkaufIds)
                .filter(i => ((i.typ === 'rechnung' || i.typ === 'gutschrift')
                        && (_warAusgestellt(i.status) || (i.status === 'storniert' && i.stornoModell === 2 && _warAusgestellt(i.statusVorStorno))))
                    || (i.typ === 'stornorechnung' && i.stornoModell === 2 && _warAusgestellt(i.originalStatus)));
            const sollInvById = {};
            sollInvoices.forEach(i => { sollInvById[i.id] = i; });
            // Anzahlungen (§13 Abs.1 Nr.1a S.4 UStG): wird vor Ausführung der Leistung gezahlt,
            // entsteht die Steuer für diesen Teil schon mit Ablauf des Zahlungszeitraums. Das gilt
            // für JEDE Zahlung zur Rechnung, auch die volle Vorauszahlung — bis zum Steuer-Audit
            // (R-TAX-07) zählten nur Teilzahlungen (_teilzahlung). Ob sie vor der Leistung lag,
            // entscheiden die Datumsvergleiche unten.
            const _anzahlungen = invId => Store.getSales().filter(s => s._invoiceId === invId);
            sollInvoices.forEach(i => {
                const sd = this._steuerentstehung(i);
                _anzahlungen(i.id).forEach(a => {
                    // In diesem Zeitraum gezahlt, Leistung erst später → hier versteuern
                    if (Utils.isInPeriod(a.datum, startDate, endDate) && sd > endDate) {
                        _perRateGroups(a).forEach(g => {
                            if (g.satz === 7) bruttoUmsatz7 += g.brutto;
                            else if (g.satz !== 0) bruttoUmsatz19 += g.brutto;
                        });
                    }
                });
            });
            sollInvoices
                .filter(i => Utils.isInPeriod(this._steuerentstehung(i), startDate, endDate))
                .forEach(i => {
                    // Kleinunternehmer-Rechnung (isKlein, sonst Status zum Leistungsdatum): nie
                    // USt-wirksam — auch nicht über einen als §25a markierten Lagerartikel
                    // (R-TAX-02: Q1 7,98 € statt 0 € nach späterem Wechsel zur Regelbesteuerung)
                    if (i.isKlein === true || (i.isKlein === undefined && !_regelUva({ datum: this._steuerentstehung(i) }))) return;
                    const sign = i.typ === 'gutschrift' ? -1 : 1;
                    // Stornorechnung: Positionen sind schon negativ gespeichert; für §25a zählt sie wie eine Gutschrift
                    const istStornoDoc = i.typ === 'stornorechnung';
                    // Im Leistungszeitraum: schon vorher als Anzahlung versteuerte Beträge abziehen
                    _anzahlungen(i.id).filter(a => a.datum < startDate).forEach(a => {
                        _perRateGroups(a).forEach(g => {
                            if (g.satz === 7) bruttoUmsatz7 -= g.brutto;
                            else if (g.satz !== 0) bruttoUmsatz19 -= g.brutto;
                        });
                    });
                    const kunde = customers.find(c => c.id === i.kundeId);
                    const kundeLand = kunde && kunde.land;
                    // ig. Lieferung/sonstige Leistung (§4 Nr.1b+§6a bzw. §3a Abs.2 UStG): B2B-Kunde
                    // in der EU mit gültiger USt-IdNr — igArt entscheidet Kz. 41 (Ware) vs. Kz. 21 (Dienstleistung).
                    // Pro Position (nicht pro Rechnung), da eine Rechnung Ware+Leistung an denselben
                    // EU-Kunden mischen kann. i.igArt bleibt als Fallback für alte Rechnungen vor diesem Fix.
                    const istIgLieferung = !!(kundeLand && kundeLand !== 'DE' && euLaender.indexOf(kundeLand) !== -1 && kunde.ustIdNr);
                    // Ausfuhrlieferung (§4 Nr.1a + §6 UStG): Kunde außerhalb EU (Drittland)
                    const istAusfuhr = !!(kundeLand && kundeLand !== 'DE' && euLaender.indexOf(kundeLand) === -1);

                    if (ossUeberInvoiceIds && ossUeberInvoiceIds.has(i.id)) {
                        const isEuB2C = kundeLand && kundeLand !== 'DE' && euLaender.indexOf(kundeLand) !== -1 && !kunde.ustIdNr;
                        if (isEuB2C) {
                            // OSS-pflichtig ab Schwellen-Überschreitung — Steuer über das BZSt-Portal,
                            // die Bemessungsgrundlage gehört aber als nicht steuerbar in Kz. 45 (U03)
                            (i.positionen || []).forEach(pos => {
                                if (pos.differenzbesteuert) return;
                                nettoNichtSteuerbar += sign * (parseFloat(pos.menge) || 0) * (parseFloat(pos.einzelpreis) || 0);
                            });
                            return;
                        }
                    }
                    (i.positionen || []).forEach(pos => {
                        // §25a: kein normaler Steuersatz — Marge wird separat unten in Kz. 81 eingerechnet.
                        if (pos.differenzbesteuert) {
                            const linkedPurch = pos.lagerArtikelId ? purchasesById25a[pos.lagerArtikelId] : null;
                            // `|| 0` gehört AUSSERHALB von parseFloat — sonst ergibt ein
                            // nicht-numerischer Einzelpreis NaN, die §25a-Marge wird NaN und
                            // landet so in Kz. 81 der Voranmeldung. Dasselbe Muster stand an
                            // mehreren Stellen im Projekt, s. test/test-parsefloat-klammer.js.
                            const vk = (parseFloat(pos.menge) || 0) * Math.abs(parseFloat(pos.einzelpreis) || 0);
                            const ek = linkedPurch ? (parseFloat(linkedPurch.einkaufspreis) || 0) : (parseFloat(pos.einkaufspreis) || 0);
                            const istPauschal = _istPauschal25a(linkedPurch);
                            if (sign === -1 || istStornoDoc) {
                                // Gutschrift auf einen §25a-Artikel (§17 UStG Korrektur): die URSPRÜNGLICH
                                // versteuerte Marge (max(0,vk-ek)) zurücknehmen. NICHT die negierten vk/ek
                                // erneut auf 0 klemmen lassen — sonst verschwindet die Korrektur bei
                                // vollständiger Stornierung spurlos (die schon gezahlte USt bliebe stehen).
                                // Bei Pauschalmarge war die urspruengliche Marge 30 % des Verkaufspreises,
                                // nicht vk-ek — sonst naehme die Gutschrift einen Betrag zurueck, der nie
                                // versteuert wurde.
                                const urspruenglich = istPauschal
                                    ? vk * SteuerBerechnung.pauschalmargeSatz(this._year)
                                    : vk - ek;
                                diff25aPositionenRoh.push({ margeKorrektur: -Math.max(0, urspruenglich), satz: 19, ref: _ref25a([pos.lagerArtikelId]) });
                            } else {
                                diff25aPositionenRoh.push({ verkaufspreis: vk, einkaufspreis: ek, ref: _ref25a([pos.lagerArtikelId]), pauschalmarge: istPauschal, jahr: this._year });
                            }
                            return;
                        }
                        // menge wie auf der Rechnung selbst: leer/0 = 0 (kein ||1-Phantomumsatz)
                        // Positionsnetto auf Cent wie im Rechnungskern (js/rechnung-summen.js) —
                        // sonst weicht die UVA von der gestellten Rechnung ab (R-TAX-09)
                        const _roh = (parseFloat(pos.menge) || 0) * (parseFloat(pos.einzelpreis) || 0);
                        const netto = sign * (typeof RechnungSummen !== 'undefined' && RechnungSummen.r2 ? RechnungSummen.r2(_roh) : _roh);
                        const rate  = parseInt(pos.mwstSatz);
                        if (rate === 7) bruttoUmsatz7 += netto * 1.07;
                        else if (rate === 19 || isNaN(rate)) bruttoUmsatz19 += netto * 1.19;
                        else if (rate === 0) {
                            // steuerfreie Position — nur ig. Lieferung/Leistung/Ausfuhr sind eigene Kennzahlen,
                            // sonstige steuerfreie Inlandsumsätze (§4 UStG divers) werden hier bewusst nicht erfasst
                            if (istIgLieferung) {
                                if ((pos.igArt || i.igArt || 'ware') === 'leistung') nettoIgLeistung += netto;
                                else nettoIgLieferung += netto;
                            } else if (istAusfuhr) {
                                // Drittland: Ware = Ausfuhr (Kz. 43), Dienstleistung an Unternehmer = nicht steuerbar (Kz. 45)
                                if ((pos.igArt || i.igArt || 'ware') === 'leistung') nettoNichtSteuerbar += netto;
                                else nettoAusfuhr += netto;
                            }
                        }
                    });
                });
            // Direktverkäufe ohne zugehörige Rechnung (Marktplatz) weiterhin über Verkaufsdatum
            Store.getSales().filter(s => !s._invoiceId && Utils.isInPeriod(s.datum, startDate, endDate) && _regelUva(s))
                .forEach(s => {
                    if (_sonderfallSale(s)) return;
                    if (_istDiff25aSale(s)) {
                        diff25aPositionenRoh.push({ verkaufspreis: _brutto(s), einkaufspreis: _sumEk25a(s), ref: _refSale25a(s), pauschalmarge: _saleIstPauschal25a(s), jahr: this._year });
                        return;
                    }
                    _perRateGroups(s).forEach(function (g) {
                        if (g.satz === 7) bruttoUmsatz7 += g.brutto;
                        else if (g.satz !== 0) bruttoUmsatz19 += g.brutto;
                    });
                });
        } else {
            // Ist: alle Verkäufe (Direktverkäufe + aus bezahlten Rechnungen synchronisiert) zum
            // Zahlungsdatum in Store.getSales() gebucht — anders als bei Soll gibt es hier keinen
            // separaten Rechnungs-Pfad, der Rechnungs-Umsätze schon zählt, also KEIN _invoiceId-Ausschluss.
            const sales = Store.getSales().filter(s => Utils.isInPeriod(s.datum, startDate, endDate) && _regelUva(s))
                .filter(s => !_sonderfallSale(s));
            sales.filter(_istDiff25aSale).forEach(s => {
                diff25aPositionenRoh.push({ verkaufspreis: _brutto(s), einkaufspreis: _sumEk25a(s), ref: _refSale25a(s), pauschalmarge: _saleIstPauschal25a(s), jahr: this._year });
            });
            const salesOhneDiff25a = sales.filter(s => !_istDiff25aSale(s));
            // Satzgenau summieren (_perRateGroups) statt pro Sale nur EINEN Satz anzunehmen —
            // sonst geht bei Rechnungen mit gemischten 7%/19%-Positionen die Aufteilung verloren
            // und der komplette Betrag faellt auf den 19%-Default (s. Fix Ist-UVA gemischte Sätze).
            salesOhneDiff25a.forEach(v => {
                _perRateGroups(v).forEach(function (g) {
                    if (g.satz === 7) bruttoUmsatz7 += g.brutto;
                    else if (g.satz !== 0) bruttoUmsatz19 += g.brutto;
                });
            });
        }

        // Ist-Versteuerung + EU-Geschäft: ig. Lieferung/Leistung (Kz.41/21) und OSS-Erkennung laufen
        // nur im Soll-Zweig oben — hier NUR informativ (fuer den Warnhinweis in render()) zaehlen, wie
        // viele Rechnungen/wieviel Betrag betroffen waeren, OHNE den Ist-Zahllast-Wert zu veraendern.
        let istEuHinweisAnzahl = 0, istEuHinweisBetrag = 0;
        if (!this._isSoll() && typeof Store.getRechInvoices === 'function') {
            const customers = (typeof Store.getRechCustomers === 'function') ? Store.getRechCustomers() : [];
            const euLaender = (typeof Vorsteuer !== 'undefined') ? Vorsteuer.EU_LAENDER : [];
            Store.getRechInvoices().filter(i => !i.ausVerkaufIds)
                .filter(i => (i.typ === 'rechnung' || i.typ === 'gutschrift') && (i.status === 'versendet' || i.status === 'bezahlt') && Utils.isInPeriod(i.datum, startDate, endDate))
                .forEach(i => {
                    const kunde = customers.find(c => c.id === i.kundeId);
                    const kundeLand = kunde && kunde.land;
                    if (!(kundeLand && kundeLand !== 'DE' && euLaender.indexOf(kundeLand) !== -1)) return;
                    const sign = i.typ === 'gutschrift' ? -1 : 1;
                    let betroffen = false, betrag = 0;
                    (i.positionen || []).forEach(pos => {
                        if (parseInt(pos.mwstSatz) !== 0) return;
                        betroffen = true;
                        betrag += sign * (parseFloat(pos.menge) || 0) * (parseFloat(pos.einzelpreis) || 0);
                    });
                    if (betroffen) { istEuHinweisAnzahl++; istEuHinweisBetrag += betrag; }
                });
        }

        // 7%-/19%-Retouren abziehen (§17 UStG).
        // Guard wie in der EÜR: Wurde der verknüpfte Verkauf über die Retoure storniert, ist der
        // Umsatz oben schon nicht mehr enthalten — Erstattung nicht nochmal abziehen (Doppelabzug).
        // Satz: Retouren tragen selbst keinen Steuersatz → vom verknüpften Verkauf übernehmen.
        const salesById = {};
        Store.getSales(true).forEach(s => { salesById[s.id] = s; });
        let retour7 = 0, retour19 = 0;
        // Soll: Ist die Rechnung per Stornorechnung (Modell 2) storniert, berichtigt das Dokument die
        // Steuer zu seinem Datum — die Rückzahlung dazu ist nur noch Geldfluss (EÜR, Ist-UVA). Vorher
        // zog die Soll-UVA beides ab: −38 € statt −19 € (Logikreview 2026-10-14, R-L1a).
        const _stornoDocInvIds = new Set(this._isSoll() ? Store.getRechInvoices().filter(i => !i.ausVerkaufIds)
            .filter(i => i.stornoModell === 2 && i.stornoRechnungId && i.status === 'storniert').map(i => i.id) : []);
        retouren.forEach(r => {
            const linked = r.saleId ? salesById[r.saleId] : null;
            if (linked && linked.storniert) return;
            if (_stornoDocInvIds.has(r.rechnungId || (linked && linked._invoiceId))) return;
            // Rückzahlung auf einen Kleinunternehmer-Verkauf: nie USt-wirksam (T06)
            if (!_regelUva(linked || r)) return;
            // Verkauf war nicht in der deutschen USt (OSS/Ausfuhr) → Retoure auch nicht abziehen
            if (linked && _nichtInDeUSt(linked)) return;
            if (linked && _istDiff25aSale(linked)) {
                // §25a-Verkauf: Erstattung läuft NICHT über retour7/retour19 (dort ausgeschlossen,
                // s. Zeile oben), sonst verschwindet sie spurlos statt die versteuerte Marge zu
                // mindern. Anteilig zur ursprünglichen Marge zurücknehmen (§17 UStG).
                const originalVk = parseFloat(linked.verkaufspreis) || 0;
                const originalEk = _sumEk25a(linked);
                // Marge NACH den Erstattungen neu bilden statt die ursprüngliche anteilig zu kürzen
                // (§25a Abs.3 i. V. m. §17 UStG; R-TAX-03): Preisnachlass 30 € auf 150 € VK / 100 € EK
                // senkt die Marge von 50 € auf 20 €, also um 30 € — nicht um 30/150 × 50 = 10 €.
                // Zurückgenommene Artikel verlassen dabei auch den Einkaufspreis. Mehrere Retouren
                // zum selben Verkauf: jede korrigiert nur ihren eigenen Schritt.
                const pauschal = _saleIstPauschal25a(linked);
                const ekVon = ids => (ids || []).reduce((sum, id) => sum + ((purchasesById25a[id] && parseFloat(purchasesById25a[id].einkaufspreis)) || 0), 0);
                const margeNach = (erstattet, zurueckIds) => pauschal
                    ? Math.max(0, (originalVk - erstattet) * SteuerBerechnung.pauschalmargeSatz(this._year))
                    : Math.max(0, (originalVk - erstattet) - (originalEk - ekVon(zurueckIds)));
                const _vorher = x => x !== r && x.saleId === r.saleId && (x.datum < r.datum || (x.datum === r.datum && String(x.id || '') < String(r.id || '')));
                const frueher = Store.getRetouren().filter(_vorher);
                const zurueck = x => (x.ware && x.ware !== 'keine') ? (x.artikelIds || []) : [];
                const erstVorher = frueher.reduce((sum, x) => sum + (parseFloat(x.erstattungBetrag) || 0), 0);
                const idsVorher = [].concat(...frueher.map(zurueck));
                const erstattung = parseFloat(r.erstattungBetrag) || 0;
                const korrektur = margeNach(erstVorher + erstattung, idsVorher.concat(zurueck(r))) - margeNach(erstVorher, idsVorher);
                diff25aPositionenRoh.push({ margeKorrektur: korrektur, satz: 19, ref: _refSale25a(linked) });
                return;
            }
            const betrag = parseFloat(r.erstattungBetrag) || 0;
            // Gemischte Sätze anteilig (Rückzahlung zu einer 7 %/19 %-Rechnung)
            const gruppen = linked ? _perRateGroups(linked) : [{ satz: _rate(r), brutto: 1 }];
            const ges = gruppen.reduce((x, g) => x + (parseFloat(g.brutto) || 0), 0);
            gruppen.forEach(g => {
                const teil = ges ? betrag * (parseFloat(g.brutto) || 0) / ges : (gruppen.length === 1 ? betrag : 0);
                if (g.satz === 7) retour7 += teil;
                else if (g.satz !== 0) retour19 += teil;
            });
        });
        const bruttoUmsatz7adj  = bruttoUmsatz7  - retour7;
        let bruttoUmsatz19adj = bruttoUmsatz19 - retour19;

        // §25a UStG Differenzbesteuerung: Marge statt Verkaufspreis in Kz. 81. Vereinfachung v1:
        // einheitlich Regelsatz 19% (Kunstgegenstände/Sammlerstücke können in Einzelfällen 7%
        // unterliegen — noch nicht recherchiert, s. plan/session-prompt-differenzbesteuerung.md).
        const differenzMethode = (Store.getSettings().differenzMethode || 'einzel') === 'gesamt' ? 'gesamt' : 'einzel';
        let diff25a;
        if (differenzMethode === 'gesamt') {
            const vortrag = Store.getDifferenzVortrag(this._year);
            // margeKorrektur-Einträge (Retouren-/Gutschrift-Korrekturen ohne eigenes einkaufspreis-Feld,
            // s. Zeile ~127/223) dürfen nicht in beiden Filtern durchfallen (undefined > 750 UND
            // undefined <= 750 sind beide false). Sie gehören in denselben Topf wie die Position, zu
            // der sie gehört — sonst senkt die Retoure eines >750€-Artikels die Gesamtdifferenz, in
            // der er gar nicht steckt, während er selbst seine volle Marge behält: zwei Fehler auf
            // einmal. Der Rest (kein passender >750er in der Periode) bleibt bei der Gesamtdifferenz.
            const ekGrenze = SteuerBerechnung.gesamtdifferenzGrenze(this._year);   // 750 €, Regel 7
            const ueber750Refs = new Set(
                diff25aPositionenRoh.filter(p => p.einkaufspreis > ekGrenze && p.ref).map(p => p.ref)
            );
            // Pauschalmarge-Positionen gehoeren ebenfalls NICHT in die Gesamtdifferenz. §25a Abs. 4
            // laesst sie nur fuer Gegenstaende zu, deren Einkaufspreis 750 EUR "nicht uebersteigt" —
            // bei einem Gegenstand, dessen Einkaufspreis gerade nicht ermittelbar ist, laesst sich
            // diese Voraussetzung nicht bejahen. Bewusst die vorsichtige Lesart: in der
            // Einzeldifferenz wird die Marge auf jeden Fall versteuert, waehrend sie in der
            // Gesamtdifferenz gegen Verluste anderer Gegenstaende aufgerechnet werden koennte —
            // das waere die Richtung, die Geld kostet. Faellt sonst still in den falschen Topf,
            // weil `undefined > 750` false ergibt.
            const _istUeber750 = p => p.einkaufspreis > ekGrenze || p.pauschalmarge === true ||
                (p.margeKorrektur != null && p.ref && ueber750Refs.has(p.ref));
            const ueber750 = diff25aPositionenRoh.filter(_istUeber750);
            diff25a = SteuerBerechnung.margeGesamtdifferenz(
                diff25aPositionenRoh.filter(p => !_istUeber750(p)), vortrag, 19
            );
            diff25a.margeBrutto = diff25a.bemessungsgrundlage;
            diff25a.margeNetto = diff25a.netto;
            // §25a Abs. 3+4: Gegenstände >750€ sind von der Gesamtdifferenz ausgeschlossen und
            // müssen zwingend per Einzeldifferenz versteuert werden, sonst fehlt die USt komplett.
            if (ueber750.length) {
                const einzel = SteuerBerechnung.margeEinzeldifferenz(ueber750.map(p => Object.assign({ satz: 19 }, p)));
                diff25a.margeBrutto += einzel.margeBrutto;
                diff25a.margeNetto += einzel.margeNetto;
            }
        } else {
            diff25a = SteuerBerechnung.margeEinzeldifferenz(diff25aPositionenRoh.map(p => Object.assign({ satz: 19 }, p)));
        }
        diff25a.methode = differenzMethode;
        bruttoUmsatz19adj += diff25a.margeBrutto;

        const bruttoUmsatz = bruttoUmsatz19adj + bruttoUmsatz7adj;

        // Kz. 81 + Kz. 83: Netto-Umsätze 19%
        // + private Kfz-Nutzung (1-%-Regel, unentgeltliche Wertabgabe §3 Abs. 9a Nr. 1 UStG): gehört
        // laut Anleitung USt 1 E in die Zeilen 13–16 (js/afa.js nutzungsentnahme, 80 %-Bemessung)
        const kfzBemessung = (typeof Afa !== 'undefined' && Afa.nutzungsentnahme) ? Afa.nutzungsentnahme(startDate, endDate).bemessung : 0;
        const nettoUmsatz19 = bruttoUmsatz19adj / 1.19 + kfzBemessung;
        const ust19         = nettoUmsatz19 * 0.19;

        // Kz. 86 + Kz. 35: Netto-Umsätze 7%
        const nettoUmsatz7  = bruttoUmsatz7adj / 1.07;
        const ust7          = nettoUmsatz7 * 0.07;

        // Vorsteuer getrennt nach Herkunft — ELSTER verlangt Kz. 66 (Einkäufe/Ausgaben), Kz. 61 (IG-Erwerb)
        // und Kz. 67 (§13b) als EIGENE Kennzahlen, nicht zusammengefasst!
        let vorsteuerEinkaufAusgaben = 0, vorsteuerRc = 0, vorsteuerIgErwerb = 0;
        let rcNettoAbs1 = 0, rcSteuerAbs1 = 0, rcNettoOther = 0, rcSteuerOther = 0;
        let erwerbNetto19 = 0, erwerbSteuer19 = 0, erwerbNetto7 = 0, erwerbSteuer7 = 0;
        if (typeof Vorsteuer !== 'undefined') {
            const vstCalc = Vorsteuer._calcTotal(startDate, endDate);
            // manuelle "Sonstige Vorsteuer"-Einträge gehören ebenfalls in Kz. 66
            vorsteuerEinkaufAusgaben = vstCalc.purch.vst19 + vstCalc.purch.vst7 + vstCalc.exp.vst19 + vstCalc.exp.vst7
                + (vstCalc.manual && vstCalc.manual.sonstige || 0);
            vorsteuerRc = vstCalc.manual.reverseCharge + vstCalc.rcAus.vorsteuer;
            vorsteuerIgErwerb = vstCalc.manual.igErwerb;
            // RC-Ausgaben = §13b Abs. 1 (s. Vorsteuer._calcRcAusgaben), Steuerschuld auch beim KU
            rcNettoAbs1 += vstCalc.rcAus.netto;
            rcSteuerAbs1 += vstCalc.rcAus.steuer;

            // §13b-Steuerschuld + Erwerbsteuer aus den Einträgen selbst ermitteln (für Kz. 46/89/93 etc.)
            Vorsteuer._getEntries().filter(e => Utils.isInPeriod(e.datum, startDate, endDate)).forEach(e => {
                if (e.typ === 'reverse_charge') {
                    const netto  = parseFloat(e.nettoBetrag) || 0;
                    const steuer = parseFloat(e.vorsteuerBetrag) || 0; // 1:1 zur Vorsteuer bei Reverse Charge
                    if (e.paragraph === 'Abs. 1') { rcNettoAbs1 += netto; rcSteuerAbs1 += steuer; }
                    else { rcNettoOther += netto; rcSteuerOther += steuer; }
                } else if (e.typ === 'ig_erwerb') {
                    const netto  = parseFloat(e.nettoBetrag) || 0;
                    const steuer = parseFloat(e.erwerbsteuer) || 0;
                    if ((parseInt(e.ustSatz) || 19) === 7) { erwerbNetto7 += netto; erwerbSteuer7 += steuer; }
                    else { erwerbNetto19 += netto; erwerbSteuer19 += steuer; }
                }
            });
        } else {
            // Fallback ohne Vorsteuer-Modul: nur Einkäufe + Ausgaben (kein §13b/IG-Erwerb erfassbar)
            purchases.forEach(p => {
                // ohne Satz keine Vorsteuer, wie Vorsteuer._calcFromPurchases (Entscheidung User 2026-11-28)
                const rate = EinkaufUst.satz(p);
                if (rate === 'unklar' || rate === 0) return;
                const brutto = (parseFloat(p.einkaufspreis) || 0) * (parseInt(p.anzahl) || 1);
                vorsteuerEinkaufAusgaben += brutto - (brutto / (1 + rate / 100));
            });
            expenses.forEach(e => {
                const rate = parseFloat(e.ustSatz || e.steuersatz) || 19;
                const brutto = parseFloat(e.betrag) || 0;
                if (rate > 0) vorsteuerEinkaufAusgaben += brutto - (brutto / (1 + rate / 100));
            });
        }
        const rcSteuerGesamt     = rcSteuerAbs1 + rcSteuerOther;
        const erwerbSteuerGesamt = erwerbSteuer19 + erwerbSteuer7;
        const vorsteuer = vorsteuerEinkaufAusgaben + vorsteuerRc + vorsteuerIgErwerb; // Summe nur zur Zahllast-Kontrolle

        // Zahllast / Erstattung — §13b-Steuerschuld + Erwerbsteuer zählen mit (heben sich ggü. dem
        // gleichzeitigen Vorsteuerabzug idR auf, müssen aber als eigene Kennzahlen gemeldet werden, s.u.)
        // ig. Lieferung/Ausfuhr sind steuerfrei (0%) und fließen nicht in die Zahllast ein.
        const zahllast = ust19 + ust7 + rcSteuerGesamt + erwerbSteuerGesamt - vorsteuer;

        return {
            bruttoUmsatz, bruttoUmsatz19, bruttoUmsatz7, nettoUmsatz19, nettoUmsatz7, ust19, ust7, vorsteuer, zahllast,
            vorsteuerEinkaufAusgaben, vorsteuerRc, vorsteuerIgErwerb, rcSteuerGesamt, erwerbSteuerGesamt,
            rcNettoAbs1, rcSteuerAbs1, rcNettoOther, rcSteuerOther,
            erwerbNetto19, erwerbSteuer19, erwerbNetto7, erwerbSteuer7,
            nettoIgLieferung, nettoIgLeistung, nettoAusfuhr, nettoNichtSteuerbar,
            istEuHinweisAnzahl, istEuHinweisBetrag,
            diff25a
        };
    },

    // Für bereits eingereichte Perioden: gespeicherten Stand zum Meldezeitpunkt nutzen statt live neu zu berechnen
    // (verhindert abweichende Zahlen, wenn z.B. die Versteuerungsart nachträglich gewechselt wird)
    _calcPeriodeLocked(year, typ, idx, startDate, endDate) {
        const gesperrt = Store.getUstPerioden().find(p => p.year === year &&
            (typ === 'monat' ? p.monat === idx + 1 : (p.quartal === idx && !p.monat)));
        if (gesperrt && gesperrt.snapshot) return { calc: gesperrt.snapshot, gesperrt };
        return { calc: this._calcPeriode(startDate, endDate), gesperrt };
    },

    // Quartals-Grenzen (Legacy-Helfer, weiterhin für Vorjahresvergleich genutzt)
    _qStart(year, q) {
        return `${year}-${String(q * 3 + 1).padStart(2, '0')}-01`;
    },
    _qEnd(year, q) {
        const d = new Date(year, q * 3 + 3, 0);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },

    // Periodengrenzen generisch für Monat/Quartal
    _pStart(year, typ, idx) {
        if (typ === 'monat') return `${year}-${String(idx + 1).padStart(2, '0')}-01`;
        return this._qStart(year, idx);
    },
    _pEnd(year, typ, idx) {
        if (typ === 'monat') {
            const d = new Date(year, idx + 1, 0);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }
        return this._qEnd(year, idx);
    },
    _periodeLabel(year, typ, idx) {
        if (typ === 'monat') {
            const namen = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
            return `${namen[idx]} ${year}`;
        }
        return `Q${idx + 1}/${year}`;
    },

    // Abgabefrist: 10. des Folgemonats nach Periodenende, +1 Monat bei Dauerfristverlängerung (§46 UStDV)
    _fristDatum(year, typ, idx) {
        const end = new Date(this._pEnd(year, typ, idx));
        let monate = 1;
        if (Store.getSettings().ustDauerfristverlaengerung) monate = 2;
        const d = new Date(end.getFullYear(), end.getMonth() + monate, 10);
        // §108 Abs. 3 AO: Wochenende/Feiertag → nächster Werktag, gleiche Regel wie der
        // Fristenkalender (Steuer-Audit 2026-10-18, U07: 10.01.2027 ist ein Sonntag).
        if (typeof Steuertermine === 'undefined' || !Steuertermine._naechsterWerktag) return d;
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-10`;
        const [y, m, t] = Steuertermine._naechsterWerktag(iso).split('-').map(Number);
        return new Date(y, m - 1, t);
    },
    _formatFrist(d) {
        return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
    },

    // Kleinunternehmer mit §13b-Eingangsleistung: Steuer geschuldet, Voranmeldung nur für diese
    // Umsätze (§18 Abs. 4a UStG), kein Vorsteuerabzug (Steuer-Audit 2026-10-18, U04).
    _renderKu13b() {
        const typ = this._typ(), year = this._year, idx = this._idx();
        const perioden = Array.from({ length: typ === 'monat' ? 12 : 4 }, (_, i) => i).map(i => {
            const c = this._calcPeriode(this._pStart(year, typ, i), this._pEnd(year, typ, i));
            return { i, c, rc: c.rcNettoAbs1 + c.rcNettoOther };
        });
        if (!perioden.some(p => p.rc > 0)) return null;
        const calc = perioden[idx].c;
        const yearOptions = Array.from({ length: 8 }, (_, i) => 2020 + i)
            .map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`).join('');
        const periodOptions = perioden.map(p => `<option value="${p.i}" ${p.i === idx ? 'selected' : ''}>${this._periodeLabel(year, typ, p.i)}${p.rc > 0 ? ' · §13b' : ''}</option>`).join('');
        const zeile = (kz, text, v) => v > 0 ? `<tr><td><strong>${kz}</strong></td><td>${text}</td><td style="text-align:right">${Utils.formatCurrency(v)}</td></tr>` : '';
        return `
        <div class="page-header">
            <h2>USt-Voranmeldung</h2>
            <div class="page-header-actions no-print">
                <select class="form-select" id="uvYear" style="width:90px;">${yearOptions}</select>
                <select class="form-select" id="uvPeriode">${periodOptions}</select>
                <button class="btn btn-primary" data-action="uva-copy">Werte kopieren</button>
                <button class="btn" data-action="uva-export">ELSTER CSV</button>
            </div>
        </div>
        <div class="card" style="margin-bottom:16px;border-left:3px solid var(--warning);">
            <div style="padding:12px 16px;font-size:13px;line-height:1.6;">
                <strong>Kleinunternehmer mit Reverse-Charge-Einkauf:</strong> Für Leistungen nach §13b UStG (z. B. Werbung oder Software von EU-Anbietern) schuldest du die Umsatzsteuer selbst, auch als Kleinunternehmer. Dafür ist eine Voranmeldung nur für diese Umsätze abzugeben (§18 Abs. 4a UStG). Ein Vorsteuerabzug steht dir nicht zu (§19 Abs. 1 UStG), die Steuer ist also zu zahlen.
            </div>
        </div>
        <div class="card">
            <div class="card-header"><div class="card-title">Kennzahlen ${this._periodeLabel(year, typ, idx)}</div></div>
            <div class="table-container" style="border:none;">
                <table class="euer-table">
                    <thead><tr><th style="width:20%">Kz.</th><th>Bezeichnung</th><th style="text-align:right;width:25%">Betrag</th></tr></thead>
                    <tbody>
                        ${zeile('Kz. 46', '§13b Abs. 1 – Leistungen eines EU-Unternehmers (Bemessungsgrundlage)', calc.rcNettoAbs1)}
                        ${zeile('Kz. 47', '§13b Abs. 1 – Steuer', calc.rcSteuerAbs1)}
                        ${zeile('Kz. 84', 'Andere §13b-Leistungen (Bemessungsgrundlage)', calc.rcNettoOther)}
                        ${zeile('Kz. 85', 'Andere §13b-Leistungen – Steuer', calc.rcSteuerOther)}
                        <tr class="euer-result"><td></td><td><strong>Zahllast</strong></td><td style="text-align:right"><strong>${Utils.formatCurrency(calc.zahllast)}</strong></td></tr>
                    </tbody>
                </table>
            </div>
            <div style="padding:12px 16px;font-size:12px;color:var(--text-muted);">Abgabefrist: <strong>${this._formatFrist(this._fristDatum(year, typ, idx))}</strong>. Unverbindlich – Abgabe über ELSTER oder Steuerberater.</div>
        </div>`;
    },

    render() {
        // Bezahlte, noch nicht als Verkauf angelegte Rechnungen nachholen — wie die EÜR. Sonst
        // zählt die EÜR sie zum Zahlungsdatum, die Ist-UVA aber nicht (Steuer-Audit 2026-10-18, U08).
        if (Store.autoSyncInvoices) Store.autoSyncInvoices();
        if (!this._isRegel()) {
            const ku13b = this._renderKu13b();
            if (ku13b) return ku13b;
            return `
            <div class="page-header"><h2>USt-Voranmeldung</h2></div>
            <div class="card">
                <div style="padding:32px;text-align:center;">
                    <h3>Nur für Regelbesteuerer</h3>
                    <p style="color:var(--text-muted);margin:8px 0 20px;">
                        Du bist aktuell als <strong>Kleinunternehmer (§19 UStG)</strong> eingestellt.<br>
                        Die USt-Voranmeldung ist nur für Regelbesteuerer relevant.
                    </p>
                    <button class="btn btn-primary" data-action="navigate" data-args=\'["euer"]\'>Zur EÜR → USt-Modus ändern</button>
                </div>
            </div>`;
        }

        const typ  = this._typ();
        const year = this._year;
        const idx  = this._idx();
        const periodsCount = typ === 'monat' ? 12 : 4;
        const start = this._pStart(year, typ, idx);
        const end   = this._pEnd(year, typ, idx);
        const { calc } = this._calcPeriodeLocked(year, typ, idx, start, end);

        // Jahresübersicht über alle Perioden des gewählten Typs
        const jahresUebersicht = Array.from({ length: periodsCount }, (_, i) => i).map(pi => {
            const ps = this._pStart(year, typ, pi);
            const pe = this._pEnd(year, typ, pi);
            const { calc: c, gesperrt } = this._calcPeriodeLocked(year, typ, pi, ps, pe);
            return { pi, c, gesperrt };
        });

        const jahresZahllast = jahresUebersicht.reduce((s, r) => s + r.c.zahllast, 0);

        // Monatlich-Pflicht-Hinweis bei quartalsweiser Einstellung (§18 Abs. 2 UStG, T09)
        let monatspflichtHinweis = '';
        if (typ === 'quartal') {
            const vjZahllast = [0, 1, 2, 3]
                .map(qi => this._calcPeriode(this._qStart(year - 1, qi), this._qEnd(year - 1, qi)))
                .reduce((s, c) => s + c.zahllast, 0);
            const mp = this._monatspflicht(year, vjZahllast, Store.getSettings().taetigkeitsbeginn);
            const grenzeFmt = Utils.formatCurrency(mp.grenze);
            const text = mp.grund === 'gruender'
                ? `Im Jahr der Gründung und im Folgejahr ist die monatliche Voranmeldung für ${year} gesetzlich vorgesehen (§18 Abs. 2 Satz 4 UStG).`
                : mp.grund === 'hochrechnung'
                ? `Die auf ein volles Jahr umgerechnete Steuer des Gründungsjahres ${year - 1} beträgt ${Utils.formatCurrency(mp.wert)} und liegt damit über ${grenzeFmt} (§18 Abs. 2 Sätze 2 und 6 UStG).`
                : `Die Zahllast ${year - 1} lag bei ${Utils.formatCurrency(mp.wert)} und damit über ${grenzeFmt} (§18 Abs. 2 Satz 2 UStG).`;
            if (mp.pflicht) {
                monatspflichtHinweis = `
                <div class="card" style="margin-bottom:16px;border-left:3px solid var(--warning);">
                    <div style="padding:12px 16px;font-size:13px;">
                        <strong>Monatliche Voranmeldung vermutlich Pflicht:</strong> ${text} Maßgeblich ist, was das Finanzamt festgesetzt hat — bitte abstimmen und ggf. in den <strong>Einstellungen</strong> auf "Monatlich" umstellen.
                    </div>
                </div>`;
            }
        }

        // Ist-Versteuerung + EU-Geschäft: ig. Lieferung/Leistung (Kz. 41/21) und OSS (§3c UStG) werden
        // nur im Soll-Zweig oben berechnet — im Ist-Modus strukturell nicht erfasst/differenziert.
        const istEuBetragText = (!this._isSoll() && calc.istEuHinweisAnzahl > 0)
            ? ` In diesem Zeitraum sind das <strong>${calc.istEuHinweisAnzahl} Rechnung${calc.istEuHinweisAnzahl === 1 ? '' : 'en'} über insgesamt ${Utils.formatCurrency(calc.istEuHinweisBetrag)}</strong> (Netto), die hier nicht korrekt zugeordnet sind.`
            : '';
        const istEuHinweis = !this._isSoll() ? `
        <div class="card" style="margin-bottom:16px;border-left:3px solid var(--warning);">
            <div style="padding:12px 16px;font-size:13px;">
                <strong>Ist-Versteuerung + EU-Geschäft:</strong> Bei Ist-Versteuerung (§20 UStG, Zahlungsdatum) werden innergemeinschaftliche Lieferungen/sonstige Leistungen (Kz. 41/21) und der OSS-Schwellenwert (§3c UStG) hier <u>nicht gesondert erfasst</u> — dieses Modell ist auf Soll-Versteuerung ausgelegt.${istEuBetragText} Bei EU-Kunden im Ist-Modus die Zuordnung bitte manuell mit deinem Steuerberater klären.
            </div>
        </div>` : '';

        // Kz. 500 ("Ergänzende Angaben", Zeile 55, ab 2026 Auswahl 1–4) hat mit §25a nichts zu tun —
        // der frühere Hinweis legte das nahe und lud zu einer Eintragung ein, die die UVA aus der
        // automatischen Bearbeitung nimmt (Steuer-Audit 2026-10-18, U12). Kein Hinweis mehr.
        const kz500Hinweis = '';

        const yearOptions = Array.from({ length: 8 }, (_, i) => 2020 + i)
            .map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`).join('');

        const periodOptions = typ === 'monat'
            ? Array.from({ length: 12 }, (_, mi) => mi)
                .map(mi => `<option value="${mi}" ${mi === idx ? 'selected' : ''}>${this._periodeLabel(year, 'monat', mi)}</option>`).join('')
            : [0, 1, 2, 3].map(qi =>
                `<option value="${qi}" ${qi === idx ? 'selected' : ''}>Q${qi + 1} (${this._qStart(year, qi).slice(0, 7)} – ${this._qEnd(year, qi).slice(0, 7)})</option>`
            ).join('');

        const gesperrt = Store.getUstPerioden().find(p => p.year === year &&
            (typ === 'monat' ? p.monat === idx + 1 : (p.quartal === idx && !p.monat)));

        const fristDatum = this._fristDatum(year, typ, idx);

        return `
        <div class="page-header">
            <h2>USt-Voranmeldung</h2>
            <div class="page-header-actions no-print">
                <select class="form-select" id="uvYear" style="width:90px;">${yearOptions}</select>
                <select class="form-select" id="uvPeriode">${periodOptions}</select>
                <button class="btn btn-primary" data-action="uva-copy">Werte kopieren</button>
                <button class="btn" data-action="uva-export">ELSTER CSV</button>
            </div>
        </div>
        ${monatspflichtHinweis}
        ${istEuHinweis}
        ${kz500Hinweis}

        <div class="stats-grid" style="margin-bottom:20px;">
            <div class="card stat-card">
                <div class="card-label">Brutto-Umsatz ${this._periodeLabel(year, typ, idx)}</div>
                <div class="card-value">${Utils.formatCurrency(calc.bruttoUmsatz)}</div>
                <div class="card-subtitle">Inkl. 19% USt</div>
            </div>
            <div class="card stat-card">
                <div class="card-label">Netto-Umsatz (Kz. 81)</div>
                <div class="card-value">${Utils.formatCurrency(calc.nettoUmsatz19)}</div>
                <div class="card-subtitle">Steuerpflichtige Umsätze 19%</div>
            </div>
            <div class="card stat-card danger">
                <div class="card-label">USt auf Umsätze (19%)</div>
                <div class="card-value">${Utils.formatCurrency(calc.ust19)}</div>
                <div class="card-subtitle">Info – wird von ELSTER automatisch aus Kz. 81 berechnet</div>
            </div>
            <div class="card stat-card success">
                <div class="card-label">Vorsteuer (Kz. 66)</div>
                <div class="card-value">${Utils.formatCurrency(calc.vorsteuerEinkaufAusgaben)}</div>
                <div class="card-subtitle">Aus Einkäufen + Ausgaben (ohne §13b/IG — eigene Kz.)</div>
            </div>
        </div>

        <div class="card" style="margin-bottom:16px;">
            <div class="card-header">
                <div class="card-title">Kennzahlen ${this._periodeLabel(year, typ, idx)} (${Utils.formatDate(start)} – ${Utils.formatDate(end)})</div>
                ${gesperrt ? '<span class="badge badge-success">Eingereicht</span>' : '<span class="badge badge-warning">Offen</span>'}
            </div>
            <div class="table-container" style="border:none;">
                <table class="euer-table">
                    <thead><tr><th style="width:20%">Kz.</th><th>Bezeichnung</th><th style="text-align:right;width:25%">Betrag</th></tr></thead>
                    <tbody>
                        ${(() => { const k = this._kz70(start, end); return k ? `<tr><td><strong>Kz. 70</strong></td><td>Datum des Wechsels zur Regelbesteuerung${k.verzicht ? ' <span style="font-size:12px;color:var(--text-muted);">– nur eintragen, wenn Sie nach §19 Abs. 3 UStG verzichtet haben</span>' : ''}</td><td style="text-align:right">${k.datum}</td></tr>` : ''; })()}
                        <tr><td><strong>Kz. 81</strong></td><td>Steuerpflichtige Umsätze (19%) – Netto</td><td style="text-align:right">${Utils.formatCurrency(calc.nettoUmsatz19)}</td></tr>
                        <tr style="opacity:0.75;"><td></td><td style="font-size:12px;">↳ USt darauf (19%) <span style="color:var(--text-muted);">– nur Info, ELSTER berechnet automatisch</span></td><td style="text-align:right;font-size:12px;">${Utils.formatCurrency(calc.ust19)}</td></tr>
                        ${calc.diff25a.margeBrutto > 0 ? `
                        <tr style="opacity:0.75;"><td></td><td style="font-size:12px;">↳ davon Differenzbesteuerung §25a UStG <span style="color:var(--text-muted);">(Marge${calc.diff25a.methode === 'gesamt' ? ', Gesamtdifferenz' : ''} statt Verkaufspreis)</span></td><td style="text-align:right;font-size:12px;">${Utils.formatCurrency(calc.diff25a.margeNetto)}</td></tr>
                        ${calc.diff25a.methode === 'gesamt' && calc.diff25a.neuerVortrag < 0 ? `
                        <tr style="opacity:0.75;"><td></td><td style="font-size:12px;color:var(--warning);">↳ negative Gesamtdifferenz – Vortrag ins nächste Voranmeldungszeitraum</td><td style="text-align:right;font-size:12px;color:var(--warning);">${Utils.formatCurrency(calc.diff25a.neuerVortrag)}</td></tr>
                        ` : ''}` : ''}
                        ${calc.nettoUmsatz7 > 0 ? `
                        <tr><td><strong>Kz. 86</strong></td><td>Steuerpflichtige Umsätze (7%) – Netto</td><td style="text-align:right">${Utils.formatCurrency(calc.nettoUmsatz7)}</td></tr>
                        <tr style="opacity:0.75;"><td></td><td style="font-size:12px;">↳ USt darauf (7%) <span style="color:var(--text-muted);">– nur Info, ELSTER berechnet automatisch</span></td><td style="text-align:right;font-size:12px;">${Utils.formatCurrency(calc.ust7)}</td></tr>
                        ` : ''}
                        ${calc.nettoIgLieferung > 0 ? `<tr><td><strong>Kz. 41</strong></td><td>Innergem. Lieferungen (§4 Nr.1b UStG) – Netto</td><td style="text-align:right">${Utils.formatCurrency(calc.nettoIgLieferung)}</td></tr>` : ''}
                        ${calc.nettoIgLeistung > 0 ? `<tr><td><strong>Kz. 21</strong></td><td>Innergem. sonstige Leistungen (§3a Abs.2 UStG) – Netto</td><td style="text-align:right">${Utils.formatCurrency(calc.nettoIgLeistung)}</td></tr>` : ''}
                        ${calc.nettoAusfuhr > 0 ? `<tr><td><strong>Kz. 43</strong></td><td>Ausfuhrlieferungen Drittland (§4 Nr.1a UStG) – Netto</td><td style="text-align:right">${Utils.formatCurrency(calc.nettoAusfuhr)}</td></tr>` : ''}
                        ${calc.nettoNichtSteuerbar > 0 ? `<tr><td><strong>Kz. 45</strong></td><td>Nicht steuerbare Umsätze (Leistungsort im Ausland, z. B. §3a Abs. 2 UStG, OSS-Fernverkäufe) – Netto</td><td style="text-align:right">${Utils.formatCurrency(calc.nettoNichtSteuerbar)}</td></tr>` : ''}
                        ${calc.erwerbNetto19 > 0 ? `<tr><td><strong>Kz. 89</strong></td><td>Innergem. Erwerbe (19%) – Bemessungsgrundlage</td><td style="text-align:right">${Utils.formatCurrency(calc.erwerbNetto19)}</td></tr>` : ''}
                        ${calc.erwerbNetto7 > 0 ? `<tr><td><strong>Kz. 93</strong></td><td>Innergem. Erwerbe (7%) – Bemessungsgrundlage</td><td style="text-align:right">${Utils.formatCurrency(calc.erwerbNetto7)}</td></tr>` : ''}
                        ${calc.rcNettoAbs1 > 0 ? `<tr><td><strong>Kz. 46</strong></td><td>§13b Abs.1 EU-Dienstleistungen – Bemessungsgrundlage</td><td style="text-align:right">${Utils.formatCurrency(calc.rcNettoAbs1)}</td></tr>
                        <tr><td><strong>Kz. 47</strong></td><td>§13b Abs.1 – Steuer (selbst eintragen)</td><td style="text-align:right">${Utils.formatCurrency(calc.rcSteuerAbs1)}</td></tr>` : ''}
                        ${calc.rcNettoOther > 0 ? `<tr><td><strong>Kz. 84</strong></td><td>Andere §13b-Leistungen (Abs. 2, z. B. Drittland, Bau, Gebäudereinigung, Mobilfunk) – Bemessungsgrundlage</td><td style="text-align:right">${Utils.formatCurrency(calc.rcNettoOther)}</td></tr>
                        <tr><td><strong>Kz. 85</strong></td><td>Andere §13b-Leistungen – Steuer (selbst eintragen)</td><td style="text-align:right">${Utils.formatCurrency(calc.rcSteuerOther)}</td></tr>` : ''}
                        <tr><td><strong>Kz. 66</strong></td><td>Vorsteuerbeträge aus Rechnungen (§15 UStG)</td><td style="text-align:right;color:var(--success)">−${Utils.formatCurrency(calc.vorsteuerEinkaufAusgaben)}</td></tr>
                        ${calc.vorsteuerIgErwerb > 0 ? `<tr><td><strong>Kz. 61</strong></td><td>Vorsteuer aus innergem. Erwerben</td><td style="text-align:right;color:var(--success)">−${Utils.formatCurrency(calc.vorsteuerIgErwerb)}</td></tr>` : ''}
                        ${calc.vorsteuerRc > 0 ? `<tr><td><strong>Kz. 67</strong></td><td>Vorsteuer aus §13b-Leistungen</td><td style="text-align:right;color:var(--success)">−${Utils.formatCurrency(calc.vorsteuerRc)}</td></tr>` : ''}
                        <tr class="euer-result">
                            <td></td>
                            <td><strong>${calc.zahllast >= 0 ? 'Zahllast (Verbleibt zu zahlen)' : 'Überschuss (Erstattung)'}</strong></td>
                            <td style="text-align:right;font-size:1.1rem;color:${calc.zahllast >= 0 ? 'var(--danger)' : 'var(--success)'}">
                                <strong>${Utils.formatCurrency(Math.abs(calc.zahllast))}</strong>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div style="padding:12px 16px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                ${!gesperrt ? `<button class="btn btn-primary" data-action="uva-mark">Als eingereicht markieren</button>` : ''}
                ${gesperrt ? `<div style="color:var(--text-muted);font-size:12px;">Eingereicht am ${Utils.formatDate(gesperrt.eingereichtAm)}</div>` : ''}
                <div style="font-size:12px;color:var(--text-muted);">Abgabefrist: ${this._formatFrist(fristDatum)}${Store.getSettings().ustDauerfristverlaengerung ? ' (inkl. Dauerfristverlängerung)' : ''}</div>
            </div>
        </div>

        <div class="card">
            <div class="card-header"><div class="card-title">Jahresübersicht ${year}</div></div>
            <div class="table-container" style="border:none;">
                <table class="data-table">
                    <thead><tr><th>${typ === 'monat' ? 'Monat' : 'Quartal'}</th><th style="text-align:right">Netto-Umsatz</th><th style="text-align:right">USt</th><th style="text-align:right">Vorsteuer</th><th style="text-align:right">Zahllast</th><th>Status</th></tr></thead>
                    <tbody>
                        ${jahresUebersicht.map(({ pi, c, gesperrt: g }) => `
                        <tr style="cursor:pointer;" data-action="uva-periode" data-args='[${pi}]' >
                            <td><strong>${this._periodeLabel(year, typ, pi)}</strong><br><span style="font-size:11px;color:var(--text-muted)">${this._pStart(year, typ, pi).slice(0,7)} – ${this._pEnd(year, typ, pi).slice(0,7)}</span></td>
                            <td style="text-align:right">${Utils.formatCurrency(c.nettoUmsatz19)}</td>
                            <td style="text-align:right">${Utils.formatCurrency(c.ust19)}</td>
                            <td style="text-align:right;color:var(--success)">−${Utils.formatCurrency(c.vorsteuer)}</td>
                            <td style="text-align:right;color:${c.zahllast >= 0 ? 'var(--danger)' : 'var(--success)'};font-weight:600">${Utils.formatCurrency(c.zahllast)}</td>
                            <td>${g ? '<span class="badge badge-success">Eingereicht</span>' : '<span class="badge badge-warning">Offen</span>'}</td>
                        </tr>`).join('')}
                    </tbody>
                    <tfoot>
                        <tr style="font-weight:600;background:var(--bg-secondary);">
                            <td>Jahressumme</td>
                            <td style="text-align:right">${Utils.formatCurrency(jahresUebersicht.reduce((s,r)=>s+r.c.nettoUmsatz19,0))}</td>
                            <td style="text-align:right">${Utils.formatCurrency(jahresUebersicht.reduce((s,r)=>s+r.c.ust19,0))}</td>
                            <td style="text-align:right;color:var(--success)">−${Utils.formatCurrency(jahresUebersicht.reduce((s,r)=>s+r.c.vorsteuer,0))}</td>
                            <td style="text-align:right;color:${jahresZahllast >= 0 ? 'var(--danger)' : 'var(--success)'}">${Utils.formatCurrency(jahresZahllast)}</td>
                            <td></td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>

        <div class="card" style="margin-top:16px;">
            <div style="padding:12px 16px;font-size:13px;color:var(--text-muted);line-height:1.7;">
                <strong>Kz. 81:</strong> Netto-Umsätze aus Lieferungen und Leistungen zum Regelsteuersatz 19% – <u>das ist der einzige Wert, den du in ELSTER bei Kz. 81 einträgst</u>. ELSTER berechnet die USt darauf selbst.<br>
                <strong>Kz. 86:</strong> Netto-Umsätze zum ermäßigten Steuersatz 7% (z.B. Bücher, Lebensmittel) – ebenfalls einziger Eintrag bei Kz. 86, USt wird automatisch berechnet.<br>
                ${calc.nettoIgLieferung > 0 ? `<strong>Kz. 41:</strong> Innergemeinschaftliche Lieferungen (Ware) an Unternehmen mit gültiger USt-IdNr in der EU (§4 Nr.1b, §6a UStG) – steuerfrei, keine USt darauf. Voraussetzung: gültige USt-IdNr des Kunden geprüft (BZSt-Bestätigungsverfahren) und Zusammenfassende Meldung (ZM, Spalte „Lieferungen") abgegeben.<br>` : ''}
                ${calc.nettoIgLeistung > 0 ? `<strong>Kz. 21:</strong> Innergemeinschaftliche sonstige Leistungen (Dienstleistungen) an Unternehmen mit gültiger USt-IdNr in der EU (§3a Abs. 2 UStG, Reverse Charge beim Empfänger) – nicht steuerbar in Deutschland. In der ZM in die Spalte „Sonstige Leistungen" eintragen (nicht „Lieferungen"). Zuordnung erfolgt über die Auswahl "Art des Umsatzes" bei der jeweiligen Position (eine Rechnung kann Ware und Leistung an denselben Kunden mischen).<br>` : ''}
                ${calc.nettoAusfuhr > 0 ? `<strong>Kz. 43:</strong> Ausfuhrlieferungen in Drittländer außerhalb der EU (§4 Nr.1a, §6 UStG) – steuerfrei, Ausfuhrnachweis (z.B. Zollbeleg) muss vorliegen.<br>` : ''}
                ${calc.erwerbNetto19 > 0 || calc.erwerbNetto7 > 0 ? `<strong>Kz. 89/93:</strong> Innergemeinschaftliche Erwerbe (§1a UStG) – Bemessungsgrundlage eintragen, gleichzeitig als Vorsteuer bei Kz. 61 abziehbar.<br>` : ''}
                ${calc.rcNettoAbs1 > 0 || calc.rcNettoOther > 0 ? `<strong>Kz. 46/47 und 84/85 (§13b):</strong> Reverse-Charge-Leistungen (§13b UStG) – du schuldest hier die Steuer als Leistungsempfänger und trägst Bemessungsgrundlage <u>und</u> Steuer selbst ein; gleichzeitig ist sie als Vorsteuer bei Kz. 67 abziehbar. Ausgaben mit USt-Satz „Reverse Charge“ zählen automatisch als §13b Abs. 1 zu 19 % – andere Fälle bitte als §13b-Eintrag im Vorsteuer-Modul erfassen, nicht zusätzlich.<br>` : ''}
                <strong>Kz. 66:</strong> Abzugsfähige Vorsteuer aus Eingangsrechnungen (§15 UStG) – <u>nur</u> Einkäufe/Ausgaben, NICHT §13b oder IG-Erwerb (die haben eigene Kennzahlen, s.o.).<br>
                <strong>Wichtig:</strong> Die "USt darauf"-Zeilen bei Kz. 81/86 sind reine Kontrollwerte für dich, <u>keine eigenen ELSTER-Kennzahlen</u> – insbesondere Kz. 35/36 im echten Formular meint etwas anderes (Umsätze zu "anderen Steuersätzen", z.B. 16%/5%). Trage dort nichts ein, wenn du normale 19%/7%-Umsätze hast.<br>
                <strong>Voranmeldungszeitraum:</strong> Aktuell <u>${typ === 'monat' ? 'monatlich' : 'vierteljährlich'}</u> eingestellt (Einstellungen → USt-Modus). Monatlich ist der gesetzliche Normalfall bei einer Vorjahressteuer über ${Utils.formatCurrency(this._voranmeldungsRegeln(this._year).monatAb)}${this._voranmeldungsRegeln(this._year).gruenderMonatlich ? ' sowie im Gründungsjahr und Folgejahr' : ' (Gründer 2021–2026: voraussichtliche bzw. umgerechnete Steuer)'}; maßgeblich ist die Festsetzung des Finanzamts.<br>
                <strong>Abgabefrist:</strong> 10. des auf den Voranmeldungszeitraum folgenden Monats (§18 Abs. 1 UStG)${Store.getSettings().ustDauerfristverlaengerung ? ', durch Dauerfristverlängerung um 1 Monat verschoben' : ''} — für die aktuell gewählte Periode: <strong>${this._formatFrist(fristDatum)}</strong>.<br>
                <strong>Unverbindlich</strong> – Abgabe über ELSTER (elster.de) oder Steuerberater erforderlich.
            </div>
        </div>
        `;
    },

    init() {
        const ySel = document.getElementById('uvYear');
        const pSel = document.getElementById('uvPeriode');
        if (ySel) ySel.addEventListener('change', () => { this._year = parseInt(ySel.value); this._refresh(); });
        if (pSel) pSel.addEventListener('change', () => {
            const v = parseInt(pSel.value);
            if (this._typ() === 'monat') this._monat = v; else this._quartal = v;
            this._refresh();
        });
    },

    _refresh() {
        // Als Sub-Tab im EÜR-Tab eingebettet: über Euer._refresh() rendern, sonst geht die
        // Tab-Leiste (EÜR-Report | USt-Voranmeldung) beim Refresh verloren.
        if (typeof Euer !== 'undefined' && Euer._view === 'uva') { Euer._refresh(); return; }
        const el = document.getElementById('content');
        if (el) { el.innerHTML = this.render(); this.init(); }
    },

    _selectPeriode(pi) {
        if (this._typ() === 'monat') this._monat = pi; else this._quartal = pi;
        this._refresh();
    },

    _markEingereicht() {
        const typ = this._typ();
        const idx = this._idx();
        const start = this._pStart(this._year, typ, idx);
        const end   = this._pEnd(this._year, typ, idx);
        const snapshot = this._calcPeriode(start, end);
        Store.saveUstPeriode({
            year: this._year,
            quartal: typ === 'quartal' ? idx : null,
            monat: typ === 'monat' ? idx + 1 : null,
            eingereichtAm: Utils.todayISO(),
            versteuerungsartBeiMeldung: Store.getSettings().ustVersteuerungsart || 'soll',
            snapshot
        });
        // §25a Gesamtdifferenz: Vortrag erst beim Einreichen fixieren (nicht bei jedem Live-Render),
        // sonst würde ein bloßes Öffnen der Seite den Vortrag für die nächste Periode verfälschen.
        if (snapshot.diff25a && snapshot.diff25a.methode === 'gesamt') {
            Store.setDifferenzVortrag(this._year, snapshot.diff25a.neuerVortrag);
        }
        Utils.showToast(`${this._periodeLabel(this._year, typ, idx)} als eingereicht markiert`, 'success');
        this._refresh();
    },

    // Baut die vollständige, ELSTER-Reihenfolge-treue Zeilenliste (für CSV + Copy gemeinsam genutzt)
    // Bemessungsgrundlagen trägt man in ELSTER ohne Cent ein (Anleitung USt 1 E); Steuerbeträge mit
    // Cent (Steuer-Audit 2026-10-18, U10). Gekürzt, nicht gerundet.
    _euro(v) { return String(Math.trunc((v || 0) + (v < 0 ? -1e-9 : 1e-9))); },

    // Zeile 12 / Kz. 70 (USt 1 A ab 2026): Datum des Wechsels von §19 UStG zur Regelbesteuerung,
    // nur im Zeitraum des Wechsels (Steuer-Audit 2026-10-18, U10). Laut Anleitung USt 1 E 2026:
    // unterjährig das Datum des Umsatzes, der die Grenze überschreitet (= Historien-Eintrag);
    // Verzicht nach §19 Abs. 3 ab 01.01. → 01.01.; Pflicht wegen Vorjahresumsatz → KEIN Datum.
    // Die Historie unterscheidet Verzicht und Vorjahresgrenze nicht — abgeleitet aus dem
    // Vorjahresumsatz (über der Grenze → Pflicht, sonst Verzicht).
    _kz70(start, end) {
        if (!start || !end || typeof SteuerStatus === 'undefined') return null;
        const settings = Store.getSettings();
        const w = SteuerStatus.historie(settings).filter(e => e.mode === 'regel' && e.ab >= start && e.ab <= end).pop();
        if (!w) return null;
        const [y, m, d] = w.ab.split('-');
        const vortag = new Date(Date.UTC(+y, +m - 1, +d - 1)).toISOString().slice(0, 10);
        if (SteuerStatus.modeAm(vortag, settings) !== 'klein') return null;
        const datum = d + '.' + m + '.' + y;
        if (m === '01' && d === '01') {
            const grenze = (typeof App !== 'undefined' && App._getUstGrenzen) ? App._getUstGrenzen(+y).vj : 25000;
            const vj = (typeof Kleinunternehmer !== 'undefined' && Kleinunternehmer.summe) ? Kleinunternehmer.summe(+y - 1) : 0;
            if (vj > grenze) return null;
            return { datum, verzicht: true };
        }
        return { datum, verzicht: false };
    },

    _buildRows(c, start, end) {
        const kz70 = this._kz70(start, end);
        const rows = kz70 ? [['Kz. 70', 'Datum des Wechsels von der Kleinunternehmer-Regelung zur Regelbesteuerung'
            + (kz70.verzicht ? ' (nur bei Verzicht nach §19 Abs. 3 UStG)' : '') + ' - in ELSTER eintragen', kz70.datum]] : [];
        rows.push(
            ['Kz. 81', 'Steuerpflichtige Umsätze 19% (Netto) - in ELSTER eintragen', this._euro(c.nettoUmsatz19)],
            ['(Info)', 'USt 19% - NICHT eintragen, ELSTER berechnet automatisch', c.ust19.toFixed(2)]
        );
        if (c.nettoUmsatz7 > 0) {
            rows.push(['Kz. 86', 'Steuerpflichtige Umsätze 7% (Netto) - in ELSTER eintragen', this._euro(c.nettoUmsatz7)]);
            rows.push(['(Info)', 'USt 7% - NICHT eintragen, ELSTER berechnet automatisch', c.ust7.toFixed(2)]);
        }
        if (c.nettoIgLieferung > 0) rows.push(['Kz. 41', 'Innergem. Lieferungen (Netto) - in ELSTER eintragen', this._euro(c.nettoIgLieferung)]);
        if (c.nettoIgLeistung  > 0) rows.push(['Kz. 21', 'Innergem. sonstige Leistungen (Netto) - in ELSTER eintragen', this._euro(c.nettoIgLeistung)]);
        if (c.nettoAusfuhr     > 0) rows.push(['Kz. 43', 'Ausfuhrlieferungen Drittland (Netto) - in ELSTER eintragen', this._euro(c.nettoAusfuhr)]);
        if (c.nettoNichtSteuerbar > 0) rows.push(['Kz. 45', 'Nicht steuerbare Umsätze (Leistungsort im Ausland) - in ELSTER eintragen', this._euro(c.nettoNichtSteuerbar)]);
        if (c.erwerbNetto19 > 0) rows.push(['Kz. 89', 'Innergem. Erwerbe 19% (Bemessungsgrundlage) - in ELSTER eintragen', this._euro(c.erwerbNetto19)]);
        if (c.erwerbNetto7  > 0) rows.push(['Kz. 93', 'Innergem. Erwerbe 7% (Bemessungsgrundlage) - in ELSTER eintragen', this._euro(c.erwerbNetto7)]);
        if (c.rcNettoAbs1   > 0) {
            rows.push(['Kz. 46', '§13b Abs.1 EU-Dienstleistungen (Bemessungsgrundlage) - in ELSTER eintragen', this._euro(c.rcNettoAbs1)]);
            rows.push(['Kz. 47', '§13b Abs.1 Steuer - in ELSTER eintragen', c.rcSteuerAbs1.toFixed(2)]);
        }
        if (c.rcNettoOther  > 0) {
            rows.push(['Kz. 84', 'Andere §13b-Leistungen (Bemessungsgrundlage) - in ELSTER eintragen', this._euro(c.rcNettoOther)]);
            rows.push(['Kz. 85', 'Andere §13b-Leistungen Steuer - in ELSTER eintragen', c.rcSteuerOther.toFixed(2)]);
        }
        rows.push(['Kz. 66', 'Vorsteuer aus Rechnungen (Einkäufe/Ausgaben) - in ELSTER eintragen', c.vorsteuerEinkaufAusgaben.toFixed(2)]);
        if (c.vorsteuerIgErwerb > 0) rows.push(['Kz. 61', 'Vorsteuer aus innergem. Erwerben - in ELSTER eintragen', c.vorsteuerIgErwerb.toFixed(2)]);
        if (c.vorsteuerRc       > 0) rows.push(['Kz. 67', 'Vorsteuer aus §13b-Leistungen - in ELSTER eintragen', c.vorsteuerRc.toFixed(2)]);
        rows.push(['', c.zahllast >= 0 ? 'Verbleibende Zahllast (zur Kontrolle)' : 'Erstattung (zur Kontrolle)', Math.abs(c.zahllast).toFixed(2)]);
        // Kleinunternehmer melden nur die §13b-Umsätze (§18 Abs. 4a UStG, s. _renderKu13b)
        if (!this._isRegel()) return rows.filter(r => ['Kz. 46', 'Kz. 47', 'Kz. 84', 'Kz. 85', ''].indexOf(r[0]) !== -1);
        return rows;
    },

    _exportCSV() {
        const typ   = this._typ();
        const year  = this._year;
        const idx   = this._idx();
        const start = this._pStart(year, typ, idx);
        const end   = this._pEnd(year, typ, idx);
        const { calc: c } = this._calcPeriodeLocked(year, typ, idx, start, end);
        const label = this._periodeLabel(year, typ, idx);
        const rows  = [
            ['USt-Voranmeldung ELSTER Export', '', ''],
            [`Zeitraum: ${label}`, start + ' bis ' + end, ''],
            ['', '', ''],
            ['Kennzahl', 'Bezeichnung', 'Betrag EUR'],
            ...this._buildRows(c, start, end),
        ];
        const dateiSuffix = typ === 'monat' ? `M${idx + 1}` : `Q${idx + 1}`;
        Utils.downloadCSV(rows, `uvr_${dateiSuffix}_${year}.csv`);
        Utils.showToast('ELSTER CSV exportiert', 'success');
    },

    // Schnelle Zwischenablage-Kopie für die manuelle ELSTER-Eingabe (nur die "eintragen"-Zeilen, in Formular-Reihenfolge)
    _copyForElster() {
        const typ   = this._typ();
        const year  = this._year;
        const idx   = this._idx();
        const start = this._pStart(year, typ, idx);
        const end   = this._pEnd(year, typ, idx);
        const { calc: c } = this._calcPeriodeLocked(year, typ, idx, start, end);
        const label = this._periodeLabel(year, typ, idx);
        const rows  = this._buildRows(c, start, end).filter(r => r[0] && r[0] !== '(Info)');
        const text  = `USt-Voranmeldung ${label} (${start} bis ${end})\n` +
            rows.map(r => `${r[0]}: ${r[2]} € — ${r[1]}`).join('\n');

        const done = () => { Utils.showToast('Werte in Zwischenablage kopiert', 'success'); };
        const fail = () => { Utils.showToast('Kopieren fehlgeschlagen — bitte CSV nutzen', 'warning'); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(fail);
        } else {
            fail();
        }
    }
};

// ── data-action-Registrierung (CSP: keine Inline-Handler) ──
if (window.Actions) Actions.register({
    'uva-export':  function () { UstVoranmeldung._exportCSV(); },
    'uva-copy':    function () { UstVoranmeldung._copyForElster(); },
    'uva-mark':    function () { UstVoranmeldung._markEingereicht(); },
    'uva-periode': function (pi) { UstVoranmeldung._selectPeriode(pi); }
});
