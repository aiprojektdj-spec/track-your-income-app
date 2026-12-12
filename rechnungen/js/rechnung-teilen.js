// ============================================
// RechTeilen — PDF eines gespeicherten Belegs erzeugen, herunterladen oder teilen.
// Nur Download/Share; das Setzen von "versendet" folgt in Task 7 (Stelle: teile()).
// ============================================
var RechTeilen = (function () {
    async function erzeuge(inv) {
        var vorlage = RechFormularUi.gewaehlteVorlage();
        var firma = RechFormularUi.firmaDaten();
        var kunde = Store.getRechCustomers().find(function (c) { return c.id === inv.kundeId; }) || null;
        var layout = RechLayout.bauen(inv, firma, kunde, { vorlage: vorlage, farbe: '', logo: firma.logoBase64 || '' });
        var bytes = await RechPdf.erzeuge(layout, vorlage);
        var name = String(inv.nummer || 'Beleg').replace(/[^A-Za-z0-9._-]+/g, '-') + '.pdf';
        return { blob: new Blob([bytes], { type: 'application/pdf' }), name: name };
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
        try { speichere(await erzeuge(inv)); } catch (e) { fehler(); }
    }

    // Teilen ueber das System (Handy), sonst Download
    async function teile(inv) {
        var pdf;
        try { pdf = await erzeuge(inv); } catch (e) { fehler(); return; }
        try {
            var daten = { files: [new File([pdf.blob], pdf.name, { type: 'application/pdf' })], title: pdf.name };
            if (navigator.share && navigator.canShare && navigator.canShare(daten)) {
                await navigator.share(daten);
                return;
            }
        } catch (e) {
            if (e && e.name === 'AbortError') return; // Nutzer hat abgebrochen
        }
        speichere(pdf);
        Utils.showToast('PDF heruntergeladen.', 'success');
    }

    return { herunterladen: herunterladen, teile: teile };
})();
if (typeof window !== 'undefined') window.RechTeilen = RechTeilen;
