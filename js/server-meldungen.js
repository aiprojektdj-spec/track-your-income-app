// ServerMeldungen — Server-Meldungen in Alltagssprache (UX Server-Modus).
// Reine Funktionen ohne DOM: Ablehnungen aus den SQL-Triggern (grund = sqlerrm),
// HTTP-Fehler aus api/data.js (error-Code), Netzfehler, Konflikte, Umzug.
// Test: node test/test-server-meldungen.js
// =============================================================================
'use strict';

const ServerMeldungen = {
    // grund = Text aus dem Datenbank-Trigger (SR001), z. B. 'GoBD: Datensatz gesperrt (festgeschriebene Periode)'
    ablehnung(grund) {
        const g = String(grund || '');
        if (/storniert/.test(g)) return 'Diese Rechnung ist storniert und lässt sich nicht mehr ändern. Eine Korrektur geht nur über eine Gegenbuchung.';
        if (/gegengebucht/.test(g)) return 'Dieser Eintrag ist bereits gegengebucht und lässt sich nicht mehr ändern.';
        if (/festgeschrieben/.test(g)) return 'Der Zeitraum dieses Eintrags ist abgeschlossen (festgeschrieben). Änderungen sind dort nicht mehr möglich; nutze Storno oder Gegenbuchung.';
        if (/Datensatz gesperrt|Rechnung gesperrt/.test(g)) return 'Dieser Eintrag ist gesperrt (GoBD) und wurde nicht geändert.';
        if (/bereits verkauft/.test(g)) return 'Dieser Artikel ist bereits verkauft. Die Buchung wurde nicht gespeichert.';
        if (/aktiven Verkauf/.test(g)) return 'Der Einkauf hängt an einem aktiven Verkauf und lässt sich deshalb nicht ändern.';
        if (/Erstattung ueber|Erstattung über/.test(g)) return 'Die Erstattung ist höher als der noch nicht erstattete Verkaufsbetrag. Bitte den Betrag prüfen.';
        return 'Der Server hat diese Änderung nicht übernommen.';
    },

    // HTTP-Antwort von api/data.js (status + json.error). Immer ein ganzer Satz, ohne Statuscode-Jargon.
    http(status, json) {
        const code = json && json.error;
        if (code === 'pro_required') return 'Diese Funktion ist im Pro-Tarif enthalten.';
        if (code === 'kein_zugriff' || status === 403)
            return 'Für diese Firma hast du keine Schreibberechtigung (nur Lesezugriff). Änderungen werden hier nicht übernommen.';
        if (status === 429 || code === 'rate_limited') return 'Es kamen gerade zu viele Anfragen. Stackr versucht es automatisch erneut.';
        if (status === 413) return 'Eine Änderung ist für die Übertragung zu groß.';
        if (status === 401) return 'Die Anmeldung ist abgelaufen. Bitte melde dich neu an.';
        if (status === 0 || status === 502 || status === 503 || status === 504)
            return 'Der Server ist gerade nicht erreichbar. Deine Änderungen bleiben auf diesem Gerät und werden automatisch übertragen.';
        return 'Unerwarteter Serverfehler. Stackr versucht es erneut.';
    },

    // Netzausfall oder abgebrochene Verbindung (fetch wirft)
    istNetzFehler(e) {
        return /failed to fetch|networkerror|load failed|network request failed/i.test(String((e && e.message) || e || ''));
    },

    netzText() {
        return 'Die Verbindung ist unterbrochen. Nichts ist verloren: Der Umzug lässt sich jederzeit neu starten, bereits übertragene Datensätze werden erkannt.';
    },

    // Nummernvergabe fehlgeschlagen (Rechnung, Gutschrift, Eigenbeleg, Retoure …)
    nummer(nomen, status, json) {
        return nomen + ' konnte nicht vergeben werden. ' + this.http(status, json) + ' Nichts wurde gespeichert, bitte erneut versuchen.';
    },

    // Konflikt beim Senden: Server-Stand gilt, die lokale Änderung ist als Entwurf gesichert
    konflikt(bezeichnung) {
        return 'Ein anderes Gerät hat „' + (bezeichnung || 'ein Eintrag') + '“ zwischenzeitlich geändert. ' +
               'Die Version vom Server gilt jetzt. Deine Änderung ist auf diesem Gerät als Entwurf gesichert.';
    },

    // Prüfsumme Browser vs. Server beim Umzug: Details (Hashes) gehören in den Aufklapper, nicht in den Satz
    pruefsummeAbweichung() {
        return 'Beim Abgleich gab es einen Unterschied zwischen diesem Gerät und dem Server. Der Umzug ist nicht abgeschlossen; ' +
               'deine Daten auf diesem Gerät sind unverändert. Bitte starte den Umzug erneut.';
    },

    // Umzugsschritt mit HTTP-Fehler
    umzugSchritt(schritt, status, json) {
        return schritt + ': ' + this.http(status, json);
    },

    // Fehler, der beim Umzug durchschlägt (fetch wirft oder unbekannter Fehler)
    umzugAusnahme(e) {
        if (this.istNetzFehler(e)) return this.netzText();
        return 'Unerwarteter Fehler beim Umzug. Die Daten auf diesem Gerät sind unverändert; du kannst den Umzug erneut starten.';
    },
};

if (typeof window !== 'undefined') window.ServerMeldungen = ServerMeldungen;
if (typeof module !== 'undefined' && module.exports) module.exports = ServerMeldungen;
