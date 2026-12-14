// ============================================
// RechAutoEntwurf — je neuem Verkauf ein Rechnungsentwurf (nur Logik)
//
// Der Entwurf ist nur ein Dokument (ausVerkaufIds): keine Nummer, keine Buchung, in keiner Summe.
// Feste ID 'auto-<Verkaufs-ID>': zwei Geraete erzeugen denselben Entwurf, ein geloeschter kommt nicht wieder.
// ============================================
var RechAutoEntwurf = (function () {
    function nachholen() {
        var erg = { neu: 0, entfernt: 0 };
        if (Store._isReadonlyCompany && Store._isReadonlyCompany()) return erg;
        var sales = Store.getSales(true);
        var entwuerfe = Store.getRechEntwuerfe();

        // Unberuehrte Entwuerfe zu stornierten/geloeschten Verkaeufen raeumen (auch bei ausgeschaltetem Schalter)
        entwuerfe.forEach(function (d) {
            if (!d.autoEntwurf || d.kundeId) return;
            var lebt = (d.ausVerkaufIds || []).every(function (id) {
                return sales.some(function (s) { return s.id === id && !s.storniert && !s.gegengebucht; });
            });
            if (!lebt && RechFormular.entwurfLoeschen(d.id).ok) erg.entfernt++;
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
        sales.forEach(function (s) {
            // datum: ein spaeter importierter Altverkauf hat zwar ein neues createdAt, zaehlt aber nicht
            if (!(s.createdAt >= seit && s.datum >= seit.slice(0, 10))) return;
            var id = 'auto-' + s.id;
            // Sperren (Storno, Retoure, schon belegt ...) prueft entwurfAus selbst
            if (!vorhanden.has(id) && RechAusVerkauf.entwurfAus([s.id], { id: id }).ok) erg.neu++;
        });
        return erg;
    }
    return { nachholen: nachholen };
})();
if (typeof window !== 'undefined') window.RechAutoEntwurf = RechAutoEntwurf;
