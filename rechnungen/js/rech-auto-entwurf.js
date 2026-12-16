// ============================================
// RechAutoEntwurf — je neuem Verkauf ein Rechnungsentwurf (nur Logik)
//
// Der Entwurf ist nur ein Dokument (ausVerkaufIds): keine Nummer, keine Buchung, in keiner Summe.
// Feste ID 'auto-<Verkaufs-ID>': zwei Geraete erzeugen denselben Entwurf, ein geloeschter kommt nicht wieder.
// ============================================
var RechAutoEntwurf = (function () {
    // Inhaltsstempel: jede Aenderung des Nutzers (Kunde, Positionen, Notizen, Datum ...) aendert ihn.
    // updatedAt taugt nicht (Millisekunden-Kollision), kundeId auch nicht (Namenstreffer setzt sie schon beim Anlegen).
    // Kanonisch (Schluessel rekursiv sortiert): jsonb vom Server liefert andere Schluesselreihenfolge
    function kanonisch(v) {
        if (Array.isArray(v)) return '[' + v.map(kanonisch).join(',') + ']';
        if (v && typeof v === 'object') {
            return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) {
                return JSON.stringify(k) + ':' + kanonisch(v[k]);
            }).join(',') + '}';
        }
        return JSON.stringify(v);
    }
    function inhalt(d) {
        var k = Object.assign({}, d);
        ['autoStempel', 'updatedAt', '_dev', '_checksum'].forEach(function (f) { delete k[f]; });
        return kanonisch(k);
    }
    function nachholen() {
        var erg = { neu: 0, entfernt: 0 };
        if (Store._isReadonlyCompany && Store._isReadonlyCompany()) return erg;
        var sales = Store.getSales(true);
        var entwuerfe = Store.getRechEntwuerfe();

        // Unberuehrte Entwuerfe zu stornierten/geloeschten Verkaeufen raeumen (auch bei ausgeschaltetem Schalter)
        entwuerfe.forEach(function (d) {
            if (!d.autoEntwurf || d.autoStempel !== inhalt(d)) return;
            // Nur entfernen, wenn der Verkauf gefunden wurde und storniert ist; fehlt er lokal: ueberspringen
            var weg = (d.ausVerkaufIds || []).some(function (id) {
                var s = sales.find(function (x) { return x.id === id; });
                return s && (s.storniert || s.gegengebucht);
            });
            if (weg && RechFormular.entwurfLoeschen(d.id).ok) erg.entfernt++;
        });

        var einst = Store.getRechSettings();
        if (einst.autoEntwurf === false) return erg;
        var seit = einst.autoEntwurfSeit;
        if (!seit) {
            seit = new Date().toISOString();
            Store.saveRechSettings(Object.assign({}, einst, { autoEntwurfSeit: seit }));
        }
        // Geloeschte (Grabsteine) fehlen hier: die weist RechFormular.speichereEntwurf selbst ab
        var vorhanden = new Set(entwuerfe.concat(Store.getRechInvoices()).map(function (d) { return d.id; }));
        var seitTag = new Date(seit).toLocaleDateString('sv-SE'); // lokales Datum wie s.datum, nicht UTC
        sales.forEach(function (s) {
            // datum: ein spaeter importierter Altverkauf hat zwar ein neues createdAt, zaehlt aber nicht;
            // createdAt fehlt (Server-/Shopify-Import): dann gilt nur das Datum
            if (!(s.datum >= seitTag && (!s.createdAt || s.createdAt >= seit))) return;
            var id = 'auto-' + s.id;
            if (vorhanden.has(id)) return;
            // Sperren (Storno, Retoure, schon belegt ...) prueft entwurfAus selbst
            var e = RechAusVerkauf.entwurfAus([s.id], { id: id });
            if (!e.ok) return;
            // Stempel direkt nach dem Anlegen: spaeter unveraendert = unberuehrt
            RechFormular.speichereEntwurf(Object.assign({}, e.dokument, { autoStempel: inhalt(e.dokument) }));
            erg.neu++;
        });
        return erg;
    }
    return { nachholen: nachholen };
})();
if (typeof window !== 'undefined') window.RechAutoEntwurf = RechAutoEntwurf;
