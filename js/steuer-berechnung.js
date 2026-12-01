// ============================================
// Steuer-Berechnung — geteilte USt-Netting-Logik
// Single Source of Truth für die Brutto→Netto-Umrechnung, die euer.js (EÜR) und
// bilanz.js (GuV) vorher parallel und identisch implementiert hatten. Nimmt bereits
// gefilterte Datensätze entgegen — welche Sales/Purchases/Retouren in eine Periode
// gehören (und ob z.B. ein Storno sie ausschließt), entscheidet weiterhin jedes
// Modul selbst; hier steckt nur noch die Steuersatz-Arithmetik.
// ============================================
const SteuerBerechnung = {

    _r2(v) {
        if (typeof RechnungSummen !== 'undefined' && RechnungSummen.r2) return RechnungSummen.r2(v);
        const n = Number(v) || 0;
        return (n < 0 ? -1 : 1) * Math.round(Math.abs(n) * 100 + 1e-7) / 100;
    },

    // Netto/USt aus einem Brutto-Betrag bei gegebenem Satz. 0% ist ein gültiger,
    // expliziter Satz (steuerfreie Ausgabe / Privatankauf) — fällt NICHT auf den
    // 19%-Fallback zurück. Nur null/''/NaN fallen auf 19% (Altdaten ohne Satz-Feld).
    nettoAusBrutto(brutto, rate) {
        const parsed = (rate != null && rate !== '') ? parseFloat(rate) : NaN;
        const r = isNaN(parsed) ? 19 : parsed;
        const netto = this._r2(brutto / (1 + r / 100));
        return { netto, ust: this._r2(brutto - netto), rate: r };
    },

    // Verkäufe: Brutto = Verkaufspreis + Versand vom Käufer, genettet am Satz je Verkauf.
    //
    // Ein Verkauf kann seinen Steuersatz in ZWEI Formen tragen (s. Store.salePerRate): als
    // einzelnen `steuersatz` oder — bei einer Teilzahlung auf eine Rechnung mit gemischten
    // 7%/19%-Positionen — als Aufteilung `steuersaetze`. Vorher las diese Funktion nur
    // `steuersatz` und fiel bei der zweiten Form auf den 19%-Default zurück: der 7%-Anteil
    // wurde mit 19% genettet, also zu wenig Gewinn und zu viel Umsatzsteuer ausgewiesen
    // (Fund D1, Steuer-Delta-Audit 2026-08-11).
    //
    // Marktplatz-Verkäufe außerhalb der deutschen USt (sale.land, s. js/oss.js) nettet
    // _sondersatz() am richtigen Satz: steuerfreie Ausfuhr 0 %, OSS-Fernverkauf Ziellandsatz.
    //
    // §25a-Verkäufe (verknüpfter Einkauf als differenzbesteuert markiert): Umsatzsteuer steckt nur
    // in der Marge (§25a Abs. 3 und 5 UStG). Bis zum Steuer-Audit (R-TAX-04) wurde der ganze
    // Verkauf durch 1,19 geteilt: 150 € VK / 100 € EK ergaben 23,95 € statt 7,98 € USt.
    _diff25a(s) {
        if (typeof Store === 'undefined' || !Store.getPurchases) return null;
        const ids = (s.purchaseIds && s.purchaseIds.length) ? s.purchaseIds : (s.purchaseId ? [s.purchaseId] : []);
        if (!ids.length) return null;
        const alle = Store.getPurchases(true);
        const ps = ids.map(id => alle.find(p => p.id === id)).filter(Boolean);
        if (!ps.some(p => p.differenzbesteuert)) return null;
        const ek = ps.reduce((a, p) => a + (parseFloat(p.einkaufspreis) || 0), 0);
        const pauschal = ps.length === 1 && !!(ps[0].pauschalmarge && ps[0].warenart === 'kunst');
        return { ek, pauschal, jahr: parseInt(String(s.datum || '').slice(0, 4), 10) };
    },
    _margeUst(vk, d) {
        const marge = d.pauschal ? Math.max(0, vk * this.pauschalmargeSatz(d.jahr)) : Math.max(0, vk - d.ek);
        return this._r2(marge * 19 / 119);   // §25a Abs. 5 S. 1 UStG: immer allgemeiner Steuersatz
    },

    nettoSales(sales, isRegel) {
        let brutto = 0, netto = 0;
        const ossCache = {};
        sales.forEach(s => {
            const b = (parseFloat(s.verkaufspreis) || 0) + (parseFloat(s.versandkostenKaeufer) || 0);
            brutto += b;
            if (!isRegel) { netto += b; return; }
            const d25a = this._diff25a(s);
            if (d25a) { netto += b - this._margeUst(b, d25a); return; }
            const sonder = this._sondersatz(s, ossCache);
            if (sonder !== null) { netto += this.nettoAusBrutto(b, sonder).netto; return; }
            const groups = (typeof Store !== 'undefined' && Store.salePerRate)
                ? Store.salePerRate(s)
                : [{ satz: s.steuersatz, brutto: b }];
            groups.forEach(g => { netto += this.nettoAusBrutto(g.brutto, g.satz).netto; });
        });
        return { brutto: this._r2(brutto), netto: this._r2(netto), ust: this._r2(brutto - netto) };
    },

    // Retouren: Erstattungsbetrag genettet am Satz des VERKNÜPFTEN Verkaufs (allSalesRaw inkl.
    // stornierter, zum Nachschlagen), Fallback 19% ohne Verknüpfung.
    nettoRetouren(retouren, allSalesRaw, isRegel) {
        let brutto = 0, netto = 0;
        const ossCache = {};
        retouren.forEach(r => {
            const b = parseFloat(r.erstattungBetrag) || 0;
            brutto += b;
            if (!isRegel) { netto += b; return; }
            const relSale = r.saleId ? (allSalesRaw || []).find(s => s.id === r.saleId) : null;
            // §25a: zurückgenommen wird nur die Umsatzsteuer der Margenminderung (wie die UVA, R-TAX-04)
            const d25a = relSale ? this._diff25a(relSale) : null;
            if (d25a) {
                const vk = (parseFloat(relSale.verkaufspreis) || 0) + (parseFloat(relSale.versandkostenKaeufer) || 0);
                const zurueck = (r.ware && r.ware !== 'keine') ? (r.artikelIds || []) : [];
                const ekRest = Object.assign({}, d25a, { ek: d25a.ek - zurueck.reduce((a, id) => {
                    const p = Store.getPurchases(true).find(x => x.id === id); return a + ((p && parseFloat(p.einkaufspreis)) || 0); }, 0) });
                const ustKorrektur = this._margeUst(vk, d25a) - this._margeUst(vk - b, ekRest);
                netto += b - ustKorrektur;
                return;
            }
            const sonder = relSale ? this._sondersatz(relSale, ossCache) : null;
            if (sonder !== null) { netto += this.nettoAusBrutto(b, sonder).netto; return; }
            // Rückzahlung auf einen Verkauf mit gemischten Sätzen (Rechnung mit 7 %/19 %): anteilig
            // aufteilen statt alles zum 19 %-Default (Audit 2026-10-13, Storno-Rückzahlungen).
            if (relSale && relSale.steuersaetze && Object.keys(relSale.steuersaetze).length) {
                const gruppen = Object.keys(relSale.steuersaetze).map(k => ({ satz: parseFloat(k), brutto: parseFloat(relSale.steuersaetze[k]) || 0 }));
                const ges = gruppen.reduce((x, g) => x + g.brutto, 0);
                if (ges) { gruppen.forEach(g => { netto += this.nettoAusBrutto(b * g.brutto / ges, g.satz).netto; }); return; }
            }
            const rate = (relSale && relSale.steuersatz != null && relSale.steuersatz !== '') ? relSale.steuersatz : 19;
            netto += this.nettoAusBrutto(b, rate).netto;
        });
        return { brutto, netto, ust: brutto - netto };
    },

    // Steuersatz für Marktplatz-Verkäufe, die nicht der deutschen USt unterliegen — dieselbe
    // Abgrenzung wie in js/ustvoranmeldung.js: Drittland mit Ausfuhrnachweis → 0 % (§4 Nr. 1a
    // UStG), EU-Privatkäufer ab Überschreiten der §3c-Schwelle → Regelsatz des Ziellandes.
    // null = normaler Weg. Verkäufe aus Rechnungen (_invoiceId) laufen über den Rechnungspfad.
    // ossCache: { jahr: Set } je Aufruf, damit die Schwellenprüfung nicht pro Verkauf läuft.
    _sondersatz(s, ossCache) {
        if (!s || s._invoiceId) return null;
        if (s.ausfuhrnachweis && typeof Utils !== 'undefined' && Utils.istDrittland(s.land)) return 0;
        if (typeof OSS === 'undefined' || !s.land || !s.datum) return null;
        const y = parseInt(String(s.datum).slice(0, 4), 10);
        if (!ossCache[y]) ossCache[y] = OSS._ueberSchwelleIds(y);
        if (!ossCache[y].has(s.id)) return null;
        const r = OSS._getEuSaetze(y)[s.land];
        return r === undefined ? null : r;
    },

    // Rechnungspositionen sind bereits NETTO gespeichert (MwSt wird in rechnung.js separat
    // draufgerechnet) — hier NICHT nochmal /1.xx teilen. §17 UStG: Gutschrift mindert Umsatz/USt
    // (Vorzeichen -1).
    nettoRechnungen(invoices) {
        let netto = 0, ust = 0;
        (invoices || []).forEach(inv => {
            const sign = inv.typ === 'gutschrift' ? -1 : 1;
            // Gerundet wie auf der Rechnung (js/rechnung-summen.js, Audit 2026-10-13 L5). isKlein
            // nur, wenn die Rechnung es selbst sagt — sonst wie bisher der gespeicherte Satz.
            if (typeof RechnungSummen !== 'undefined') {
                const sm = RechnungSummen.berechne(inv.positionen, inv.isKlein === true);
                netto += sign * sm.netto;
                ust += sign * sm.steuer;
                return;
            }
            (inv.positionen || []).forEach(p => {
                const posNetto = (p.menge || 0) * (p.einzelpreis || 0);
                netto += sign * posNetto;
                ust += sign * posNetto * (parseFloat(p.mwstSatz) || 0) / 100;
            });
        });
        return { netto, ust };
    },

    // Wareneinkauf/-einsatz: Satz je Einkauf (EinkaufUst.satz), 0% gültig (Privatankauf ohne
    // Vorsteuer). Ohne Satz ('unklar') keine Vorsteuer: netto = brutto, der volle Betrag ist
    // Aufwand (Entscheidung User 2026-11-28, vorher 19 %-Fallback) — gleiche Regel wie js/vorsteuer.js.
    nettoPurchases(purchases) {
        let brutto = 0, netto = 0;
        (purchases || []).forEach(p => {
            const b = (parseFloat(p.einkaufspreis) || 0) * (parseInt(p.anzahl) || 1);
            const satz = EinkaufUst.satz(p);
            brutto += b;
            netto += satz === 'unklar' ? b : this.nettoAusBrutto(b, satz).netto;
        });
        return { brutto, netto, ust: brutto - netto };
    },

    // Betriebsausgaben je Kategorie + Gesamt, Satz je Ausgabe (ustSatz/steuersatz), 0% gültig.
    nettoExpenses(expenses) {
        const byKategorie = {};
        let brutto = 0, netto = 0;
        (expenses || []).forEach(e => {
            const kat = e.kategorie || 'Sonstiges';
            const b = parseFloat(e.betrag) || 0;
            const rawRate = (e.ustSatz != null && e.ustSatz !== '') ? e.ustSatz : e.steuersatz;
            const n = (rawRate != null && rawRate !== '' && parseFloat(rawRate) === 0) ? b : this.nettoAusBrutto(b, rawRate).netto;
            byKategorie[kat] = (byKategorie[kat] || 0) + n;
            brutto += b;
            netto += n;
        });
        return { brutto, netto, ust: brutto - netto, byKategorie };
    },

    // ── §25a UStG Differenzbesteuerung ──────────────────────────────────────

    // Pauschalmarge nach §25a Abs. 3 Satz 3 UStG: „Lässt sich der Einkaufspreis eines
    // Kunstgegenstandes (Nummer 53 der Anlage 2) nicht ermitteln oder ist der Einkaufspreis
    // unbedeutend, wird der Betrag, nach dem sich der Umsatz bemisst, mit 30 Prozent des
    // Verkaufspreises angesetzt."
    //
    // Jahresfunktion nach Arbeitsregel 7, obwohl es bis heute nur einen Wert gibt — ein
    // Gesetzeswert gehört nie in eine jahresfeste Konstante.
    pauschalmargeSatz(year) {
        return 0.30;
    },

    // Gesamtdifferenz nach §25a Abs. 4 UStG nur für Gegenstände, deren Einkaufspreis diesen
    // Betrag „nicht übersteigt“. Jahresfunktion nach Arbeitsregel 7. Annahme: für alle Jahre
    // 750 €, wie vorher die feste Zahl in js/ustvoranmeldung.js.
    gesamtdifferenzGrenze(year) {
        return 750;
    },

    // Rohmarge EINER Position, vor Floor und vor Korrektur.
    //
    // Der Aufrufer entscheidet über pos.pauschalmarge, ob Abs. 3 Satz 3 greift — der Rechenkern
    // prüft die Tatbestandsmerkmale NICHT. Sie sind keine Rechenfrage: „Kunstgegenstand nach
    // Nummer 53 der Anlage 2" ist eine Zollrechts-/Sachverständigenfrage, und ob ein
    // Einkaufspreis „unbedeutend" ist, ebenso. Deshalb ist die Prüfung dort angesiedelt, wo der
    // Nutzer sie beantwortet, nicht hier.
    //
    // Die Pauschale ersetzt vk−ek vollständig; ein etwaiger Einkaufspreis wird bewusst ignoriert,
    // denn der Tatbestand setzt ja gerade voraus, dass es keinen brauchbaren gibt. pos.jahr ist
    // optional — ohne Angabe gilt der heutige Satz.
    //
    // Die USt wird anschließend über nettoAusBrutto() herausgerechnet, nicht aufgeschlagen:
    // §25a Abs. 3 Satz 4 UStG, „Die Umsatzsteuer gehört nicht zur Bemessungsgrundlage." Die 30 %
    // sind also ein Bruttobetrag, genau wie die gewöhnliche Marge vk−ek.
    _margeRoh(pos) {
        const vk = parseFloat(pos.verkaufspreis) || 0;
        if (pos.pauschalmarge) return vk * this.pauschalmargeSatz(pos.jahr);
        return vk - (parseFloat(pos.einkaufspreis) || 0);
    },
    // Beide Funktionen sind reine Rechenkerne: Aufrufer filtert vorher nach Periode/Jahr
    // (wie bei allen anderen Funktionen hier) und, für Gesamtdifferenz, nach EK ≤750€.

    // Einzeldifferenz (Standard, §25a Abs. 3 UStG): jede Position einzeln, negative Marge = 0€ USt,
    // KEINE Verrechnung zwischen Positionen. satz = Artikel-eigener Regelsteuersatz (Default 19).
    //
    // pos.margeKorrektur (Retoure/Gutschrift, §17 UStG) wird VOR dem Floor gegen die Position mit
    // derselben pos.ref verrechnet. Bis 2026-09-02 las diese Funktion nur verkaufspreis/einkaufspreis:
    // ein reiner Korrektur-Eintrag trug max(0, 0−0) = 0 bei und verschwand spurlos — nach einer vollen
    // Retoure blieb die ursprünglich versteuerte Marge in Kz. 81 stehen, obwohl der Kunde sein Geld
    // zurückhatte (Übersteuerung). Die Gesamtdifferenz war davon nie betroffen, weil sie flach summiert.
    //
    // Das Gruppieren hebelt den Floor NICHT aus: er wirkt weiter pro Gruppe, und eine Gruppe ist genau
    // eine Position (ref = die verknüpften Lagerartikel). Ohne ref bildet jeder Eintrag seine eigene
    // Gruppe — Verhalten dann exakt wie vorher.
    //
    // Korrektur OHNE passende Position in der Periode (Verkauf in Q1, Retoure in Q2): sie ist die
    // §17-Berichtigung derselben Lieferung im Zeitraum der Änderung und wird mit Vorzeichen gebucht —
    // KEIN Verlust aus anderer Ware, also auch kein Fall für den Floor. Bis zum Audit 2026-10-13 (T07)
    // lief sie gegen 0 und die in Q1 gezahlte USt blieb stehen. Der Aufrufer bemisst die Korrektur
    // an der ursprünglich versteuerten (bereits auf ≥ 0 gekappten) Marge.
    // Der Floor wirkt nur auf die ursprüngliche Margenbestimmung einer Position: hat eine Gruppe
    // eine Position, ist ihr Ergebnis nie negativ (B2: Überhang greift nicht auf andere Ware).
    margeEinzeldifferenz(positionen) {
        const gruppen = new Map();
        (positionen || []).forEach((pos, i) => {
            // Ohne ref ist jeder Eintrag seine eigene Gruppe (Index als Schlüssel) — nie mit einer
            // ref-Gruppe kollidierbar, weil die Präfixe sich unterscheiden.
            const key = (pos.ref !== undefined && pos.ref !== null && pos.ref !== '') ? 'r:' + pos.ref : 'i:' + i;
            if (!gruppen.has(key)) gruppen.set(key, { roh: 0, korrektur: 0, hatPosition: false, satz: pos.satz });
            const g = gruppen.get(key);
            const istKorrektur = pos.margeKorrektur != null && pos.verkaufspreis == null && pos.einkaufspreis == null;
            if (!istKorrektur) { g.roh += this._margeRoh(pos); g.hatPosition = true; }
            g.korrektur += parseFloat(pos.margeKorrektur) || 0;
            if (g.satz == null) g.satz = pos.satz;
        });
        let margeBrutto = 0, margeNetto = 0;
        gruppen.forEach(g => {
            const marge = g.hatPosition
                ? Math.max(0, Math.max(0, g.roh) + g.korrektur)
                : g.korrektur;
            margeBrutto += marge;
            margeNetto += this.nettoAusBrutto(marge, g.satz).netto;
        });
        return { margeBrutto, margeNetto, ust: margeBrutto - margeNetto };
    },

    // Gesamtdifferenz (Wahlrecht, §25a Abs. 4 UStG): Summe über alle Positionen der Periode + Vortrag
    // aus der Vorperiode (kann negativ sein). Negative Summe → 0€ Bemessungsgrundlage, der negative
    // Betrag wird als neuerVortrag zurückgegeben (Aufrufer kappt ihn beim Jahreswechsel auf 0 — reiner
    // Rechenkern kennt kein Kalenderjahr). satz gilt einheitlich für die gesamte Bemessungsgrundlage
    // (Vereinfachung v1: keine gemischten Steuersätze innerhalb einer Gesamtdifferenz-Periode).
    // pos.margeKorrektur: nachträgliche Korrektur ohne eigenes vk/ek-Paar (Retoure/Gutschrift auf eine
    // Position aus einer früheren Periode, §17 UStG) — bei Gesamtdifferenz unproblematisch direkt in
    // die Summe einrechenbar, da hier (anders als Einzeldifferenz) kein Floor pro Position existiert.
    margeGesamtdifferenz(positionen, vortragAusVorperiode, satz) {
        const summe = (positionen || []).reduce((s, pos) =>
            s + this._margeRoh(pos) + (parseFloat(pos.margeKorrektur) || 0), 0
        ) + (parseFloat(vortragAusVorperiode) || 0);
        const bemessungsgrundlage = Math.max(0, summe);
        const neuerVortrag = Math.min(0, summe);
        const { netto, ust } = this.nettoAusBrutto(bemessungsgrundlage, satz);
        return { bemessungsgrundlage, netto, ust, neuerVortrag };
    },
};

if (typeof window !== 'undefined') window.SteuerBerechnung = SteuerBerechnung;
