// ============================================
// RechFormular — Entwuerfe fuer Rechnungen/Angebote (nur Logik, keine DOM-Zugriffe)
//
// Ein Entwurf ist KEIN Beleg: status 'entwurf', nummer '' — er verbraucht keine Nummer, zaehlt in
// keiner Auswertung (Store.getRechInvoices() blendet ihn aus) und ist frei loeschbar. Die Nummer
// zieht erst fertigstellen() (Store.nextRechInvoiceNumber; im Server-Modus vergibt sie der Server).
// Rueckgabe immer { ok, fehler?, dokument? } — nie Exceptions fuer Fach-Fehler.
// ============================================
var RechFormular = (function () {
    var TYPEN = ['rechnung', 'angebot', 'gutschrift'];
    var laufend = {}; // id -> Promise: Doppelklick = derselbe Vorgang, nie eine zweite Nummer

    function nein(text) { return { ok: false, fehler: text }; }
    function heute() { return new Date().toLocaleDateString('sv-SE'); }
    function alle() { return Store._rechGet('dokumente') || []; }

    function schreibgeschuetzt() {
        return Store._isReadonlyCompany && Store._isReadonlyCompany()
            ? nein('Nur lesen: Aenderungen sind gerade nicht moeglich (offline oder Konto gesperrt).') : null;
    }

    // Entwurf anlegen oder aendern. daten.id gesetzt = bestehender Entwurf (id bleibt erhalten).
    function speichereEntwurf(daten) {
        daten = daten || {};
        var sperre = schreibgeschuetzt();
        if (sperre) return sperre;
        if (TYPEN.indexOf(daten.typ) < 0) return nein('Ein Entwurf ist nur fuer Rechnung, Angebot oder Gutschrift moeglich.');
        var liste = alle();
        var idx = daten.id ? liste.findIndex(function (d) { return d.id === daten.id; }) : -1;
        var alt = idx >= 0 ? liste[idx] : null;
        if (alt && alt.geloescht) return nein('Dieser Entwurf wurde geloescht.');
        if (alt && alt.status !== 'entwurf') return nein('Dieses Dokument ist kein Entwurf mehr und kann nicht als Entwurf gespeichert werden.');
        var datum = daten.datum || (alt && alt.datum) || heute();
        if (Store.isPeriodLocked && Store.isPeriodLocked(datum)) return nein('Der Zeitraum dieses Datums ist festgeschrieben. Bitte ein anderes Datum waehlen.');
        var dok = Object.assign({}, alt || {}, daten, {
            id: alt ? alt.id : (daten.id || Store.generateId()),
            typ: daten.typ,
            nummer: '',
            status: 'entwurf',
            datum: datum,
            positionen: Array.isArray(daten.positionen) ? daten.positionen : [],
            mahnungen: [],
            createdAt: (alt && alt.createdAt) || new Date().toISOString()
        });
        // Kein Audit-/Protokolleintrag: der Entwurf ist noch kein Beleg (GoBD verlangt Nachvollziehbarkeit
        // erst fuer gestellte Dokumente). Webhook feuert ebenfalls erst beim Fertigstellen.
        Store._stampRecord(dok);
        if (idx >= 0) liste[idx] = dok; else liste.push(dok);
        Store._rechSet('dokumente', liste);
        return { ok: true, dokument: dok };
    }

    // Entwurf endgueltig loeschen. Keine Nummer vergeben = keine Luecke; deshalb auch kein Protokoll
    // (bestehende Regel "Loeschen = Storno + Protokoll" gilt nur fuer nummerierte Dokumente).
    function entwurfLoeschen(id) {
        var sperre = schreibgeschuetzt();
        if (sperre) return sperre;
        var liste = alle();
        var idx = liste.findIndex(function (d) { return d.id === id; });
        if (idx < 0 || liste[idx].geloescht) return nein('Entwurf nicht gefunden.');
        if (liste[idx].status !== 'entwurf' || liste[idx].nummer) return nein('Nur Entwuerfe koennen geloescht werden. Gestellte Dokumente werden storniert.');
        // Weicher Grabstein statt Entfernen: sonst bringt die Sync-Vereinigung den Entwurf zurueck.
        // Ein inzwischen auf anderem Geraet fertiggestelltes Dokument gewinnt im Merge (Nummer bleibt).
        liste[idx] = Store._stampRecord(Object.assign({}, liste[idx], { geloescht: true, positionen: [], notizen: '' }));
        Store._rechSet('dokumente', liste);
        return { ok: true };
    }

    // Pflichtpruefungen wie beim normalen Speichern (rechnungen/js/rechnung.js buildInvoiceObject).
    // Dort sind sie an DOM-Felder gebunden und nicht getrennt aufrufbar — hier die datenbasierten.
    // Nicht uebernommen (brauchen rcEuLaender() aus rechnung.js): EU-B2B-Reverse-Charge-Pruefungen.
    function pruefe(dok, isKlein) {
        var f = [];
        var pos = dok.positionen || [];
        if (pos.length === 0) return ['Mindestens eine Position erforderlich.'];
        if (pos.some(function (p) {
            var m = Number(p.menge), e = Number(p.einzelpreis);
            return !Number.isFinite(m) || !Number.isFinite(e) || m < 0 || e < 0 || m > 999999 || e > 99999999;
        })) return ['Menge und Einzelpreis muessen gueltige, nicht-negative Zahlen in einem plausiblen Bereich sein.'];
        var brutto = typeof RechnungSummen !== 'undefined'
            ? RechnungSummen.fuerRechnung(dok, Store.getSettings()).brutto
            : pos.reduce(function (s, p) { return s + (Number(p.menge) || 0) * (Number(p.einzelpreis) || 0); }, 0);
        if (!(brutto > 0)) return ['Der Gesamtbetrag ist 0 EUR. Bitte eine Position mit Preis erfassen.'];
        if (!dok.kundeId) return ['Bitte einen Kunden auswaehlen.'];
        if (dok.typ === 'rechnung' || dok.typ === 'gutschrift') {
            var kd = Store.getRechCustomers().find(function (c) { return c.id === dok.kundeId; });
            if (!kd) return ['Kunde nicht gefunden.'];
            if (!kd.strasse || !kd.plz || !kd.ort) f.push('Kundenadresse unvollstaendig (Strasse, PLZ, Ort) - Pflichtangabe nach Paragraf 14 UStG.');
            var u = Store.getRechUnternehmen ? Store.getRechUnternehmen() : {};
            if (!u.steuernummer && !u.ustId) f.push('Keine Steuernummer / USt-IdNr. hinterlegt - Pflichtangabe nach Paragraf 14 UStG.');
            if (!u.adresse || !u.plz || !u.ort) f.push('Deine Anschrift ist unvollstaendig (Strasse, PLZ, Ort) - Pflichtangabe nach Paragraf 14 UStG.');
            if (pos.some(function (p) { return !String(p.beschreibung || '').trim() && (p.einzelpreis || 0) > 0; }))
                f.push('Jede Position mit Preis braucht eine Beschreibung der Leistung (Paragraf 14 UStG).');
        }
        return f;
    }

    function fertigstellenIntern(id) {
        var sperre = schreibgeschuetzt();
        if (sperre) return Promise.resolve(sperre);
        var dok = alle().find(function (d) { return d.id === id; });
        if (!dok || dok.geloescht) return Promise.resolve(nein('Entwurf nicht gefunden.'));
        // Idempotent: schon fertig = vorhandenes Dokument zurueck, KEINE zweite Nummer
        if (dok.status !== 'entwurf') return Promise.resolve({ ok: true, dokument: dok, bereitsFertig: true });
        if (Store.isPeriodLocked && Store.isPeriodLocked(dok.datum)) return Promise.resolve(nein('Der Zeitraum dieses Datums ist festgeschrieben. Bitte ein anderes Datum waehlen.'));
        var isKlein = Store.getSettings().ustMode === 'klein';
        var fehler = pruefe(dok, isKlein);
        if (fehler.length) return Promise.resolve({ ok: false, fehler: fehler[0], fehlerListe: fehler });

        return Promise.resolve(Store.nextRechInvoiceNumber(dok.typ)).then(function (nummer) {
            // Frisch lesen: zwischen Nummernzug und Speichern darf niemand fertiggestellt haben
            var aktuell = alle().find(function (d) { return d.id === id; });
            if (!aktuell) return nein('Entwurf wurde in der Zwischenzeit geloescht.');
            if (aktuell.status !== 'entwurf') return { ok: true, dokument: aktuell, bereitsFertig: true };
            var fertig = Object.assign({}, aktuell, {
                nummer: nummer,
                status: 'offen',
                isKlein: isKlein,
                // Paragraf 19 UStG: Kleinunternehmer-Rechnung weist nie Steuer aus (wie beim normalen Speichern)
                positionen: isKlein ? aktuell.positionen.map(function (p) { return Object.assign({}, p, { mwstSatz: 0 }); }) : aktuell.positionen,
                verknuepfteEigenbelege: aktuell.verknuepfteEigenbelege || []
            });
            // saveRechInvoice schreibt den Protokolleintrag ("Entwurf fertiggestellt: <Nummer>") und
            // feuert den Webhook; null = abgewiesen (z. B. nur lesen)
            var gespeichert = Store.saveRechInvoice(fertig);
            if (!gespeichert) return nein('Nicht gespeichert - das Dokument ist gesperrt.');
            return { ok: true, dokument: gespeichert };
        }, function (e) {
            return nein((e && e.message) || 'Rechnungsnummer konnte nicht vergeben werden. Es wurde nichts gespeichert.');
        });
    }

    // Nummer ziehen, Status 'offen', Protokolleintrag. Zweiter Aufruf waehrend/nach dem ersten = dasselbe Ergebnis.
    function fertigstellen(id) {
        if (laufend[id]) return laufend[id];
        var p = fertigstellenIntern(id).then(function (r) { delete laufend[id]; return r; },
            function (e) { delete laufend[id]; throw e; });
        laufend[id] = p;
        return p;
    }

    return { speichereEntwurf: speichereEntwurf, entwurfLoeschen: entwurfLoeschen, fertigstellen: fertigstellen };
})();
if (typeof window !== 'undefined') window.RechFormular = RechFormular;
