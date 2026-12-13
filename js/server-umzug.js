// ============================================================================
// ServerUmzug — „Umzug in die Stackr-Cloud“ (Schritt R5, plan/server-umbau-2026-10-22.md §3)
// ============================================================================
// Ablauf je Firma (immer die aktive — Store-Protokoll und Anker-Abgleich hängen an ihr):
//   1. api/data.js 'status': Firma auf dem Server und umgezogen? Wenn nicht → Dialog mit
//      Erklärung (lesbar auf dem Server, Anbieter, Zweck) und ausdrücklicher Bestätigung.
//      Ohne Bestätigung kein Upload.
//   2. Datenquelle: lokaler Cache → wenn leer und Cloud-Sync aktiv: erst Cloud-Sync laden
//      lassen (vorhandener CloudSync-Code, Wiederherstellungscode nötig) → sonst Backup-Datei
//      über den vorhandenen Import (App.showBackupModal, auch .enc.json).
//   3. firma_anlegen, dann 'migrate' in Stücken (≤ 200 Ops, ≤ 3,5 MB). Ein schon vorhandener
//      Datensatz mit anderem Inhalt (Umzug abgebrochen und danach weitergearbeitet) geht als
//      'push' mit der Server-Version hinterher — der Browser führt bis R6.
//   4. 'migrate_commit' mit den Protokolleinträgen als Originaltext (JSON.stringify je Eintrag
//      = wortgleich zum gespeicherten Log), in Stücken; dann Abschluss mit der Prüfsumme des
//      Browsers und dem Anker-Abgleich (CloudSync.verifyAuditAnchors). Der Server prüft die
//      Kette aus der Datenbank, vergleicht die Prüfsummen und schreibt erst bei Gleichstand
//      den Eintrag „Datenübernahme aus Browser …“.
//   5. Danach: lokale Daten bleiben als Offline-Kopie, der P1-Spiegel (js/server-store.js)
//      wird für die Firma eingeschaltet.
//
// Freigabe (R9): ENV SERVER_UMZUG_FREIGABE=1 auf dem Server; vorher nur mit Testschalter localStorage
// 'stackr_server_umzug' = '1' (sonst sähen echte Kunden einen Dialog, den Datenschutzerklärung
// und AGB noch nicht tragen). Von Hand: ServerUmzug.dialog().
// Annahme: Ein Kettenbruch hält den Umzug nicht auf, er steht im Protokolleintrag
// (User-Entscheidung 2026-10-28). Anhänge (Base64) gehen inline mit (User 2026-10-28); große
// Anfragen gehen gzip-komprimiert (verlustfrei, User 2026-10-29), erst über 4,4 MB komprimiert
// bricht der Umzug mit Hinweis ab.
// Der Dialogtext ist ein Entwurf — Freigabe mit den Rechtstexten (R8, Anwalt).
// ============================================================================
const ServerUmzug = {
    LS_SCHALTER: 'stackr_server_umzug',
    MAX_OPS:     200,
    MAX_AUDIT:   2000,
    MAX_BYTES:   3.5 * 1024 * 1024,

    _bestaetigt: false,
    _laeuft: false,

    _company() { return (typeof Store !== 'undefined' && Store._companyId) || ''; },
    _esc(s) { return (typeof Utils !== 'undefined' && Utils.escapeHtml) ? Utils.escapeHtml(String(s)) : String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';'); },

    // Nach dem Start: Dialog nur mit Server-Freigabe oder Testschalter, nie in der Steuerberater-Ansicht.
    async pruefe() {
        let test = false;
        try { test = localStorage.getItem(this.LS_SCHALTER) === '1'; } catch (e) {}
        const company = this._company();
        if (!company || (Store._isReadonlyCompany && Store._isReadonlyCompany())) return null;
        const r = await ServerStore._api({ action: 'status', company, umzug: true, test });
        if (r.status !== 200) return null;
        if (r.json.firma && r.json.umgezogen_am) {
            // Zweites Gerät: erst „Server führt“ merken, dann spiegeln — sonst gewänne der alte Browser-Stand.
            if (r.json.server_fuehrt) ServerStore._setzeFuehrt(company, true);
            if (!ServerStore.aktiv(company)) await ServerStore.spiegelEin(company);
            return r.json;
        }
        if (!r.json.freigabe && !test) return null;
        this.dialog(r.json.stichtag);
        return r.json;
    },

    // ── Dialog ──────────────────────────────────────────────────────────────
    dialog(stichtag) {
        const sd = stichtag ? new Date(stichtag) : null;
        const stichtagHinweis = (sd && isFinite(sd.getTime()))
            ? '<li><strong>Alte Cloud-Kopie:</strong> Die bisherige Ende-zu-Ende-verschlüsselte Sync-Kopie wird am ' +
              sd.toLocaleDateString('de-DE') + ' gelöscht. Bis dahin solltest du umgezogen sein oder ein Backup gezogen haben.</li>' : '';
        const company = this._company();
        const co = (typeof Companies !== 'undefined' && Companies.getAll) ? Companies.getAll().find((c) => c.id === company) : null;
        const z = ServerAbbild.alleZeilen(company, Store._cache);
        const leer = !z.records.length && !z.settings.length;
        this._bestaetigt = false;
        let quelle;
        if (!leer) {
            quelle = '<p class="umzug-text">Gefunden auf diesem Gerät: <strong>' + z.records.length + ' Datensätze</strong>, ' +
                     z.settings.filter((s) => !ServerAbbild.istOrd(s.key)).length + ' Einstellungen und ' + this._auditTexte(company).length + ' Protokolleinträge.</p>';
        } else if (this._cloudSyncAktiv()) {
            quelle = '<p class="umzug-text">Auf diesem Gerät liegen noch keine Daten dieser Firma. Lade sie zuerst aus deinem ' +
                     'Cloud-Sync (Wiederherstellungscode nötig) und starte den Umzug danach erneut.</p>' +
                     '<button class="btn btn-outline umzug-aktion" data-action="umzug-cloudsync">Aus Cloud-Sync laden</button>';
        } else {
            quelle = '<p class="umzug-text">Auf diesem Gerät liegen keine Daten dieser Firma. Importiere zuerst deine ' +
                     'Backup-Datei (auch verschlüsselt, .enc.json) und starte den Umzug danach erneut.</p>' +
                     '<button class="btn btn-outline umzug-aktion" data-action="umzug-backup">Backup-Datei importieren</button>';
        }
        const body =
            '<div class="umzug">' +
              '<p class="umzug-text">Stackr speichert deine Buchhaltung künftig auf unseren Servern statt nur in diesem Browser. ' +
              'So sind deine Daten auf jedem Gerät da. Festschreibung, Rechnungsnummern und das Prüfprotokoll führt dann der Server.</p>' +
              '<ul class="umzug-liste">' +
                '<li><strong>Lesbar auf dem Server:</strong> Die Daten liegen dort nicht mehr Ende-zu-Ende verschlüsselt, ' +
                    'sondern verschlüsselt gespeichert und für Stackr technisch lesbar — nötig, damit der Server rechnen und prüfen kann.</li>' +
                '<li><strong>Wo:</strong> Supabase (Datenbank, Frankfurt) und Vercel (Server-Funktionen, Frankfurt) als Auftragsverarbeiter von Stackr.</li>' +
                '<li><strong>Zweck:</strong> Bereitstellung deiner Buchhaltung, geräteübergreifend, mit Prüfprotokoll.</li>' +
                '<li><strong>Dein Protokoll</strong> wird unverändert übernommen und vom Server fortgeführt.</li>' +
                '<li>Auf diesem Gerät bleibt eine Offline-Kopie erhalten.</li>' + stichtagHinweis +
              '</ul>' +
              '<div class="umzug-box">' +
                '<div class="umzug-firma">Firma: ' + this._esc(co ? co.name : company) + '</div>' + quelle +
              '</div>' +
              (leer ? '' :
              '<label class="umzug-bestaetigung">' +
                '<input type="checkbox" id="umzugBestaetigung" data-action-change="umzug-bestaetigen"> ' +
                '<span>Ich habe die Hinweise gelesen und möchte die Daten dieser Firma jetzt in die Stackr-Cloud übertragen.</span></label>' +
              '<div class="umzug-knoepfe">' +
                '<button class="btn btn-primary" id="umzugStart" data-action="umzug-start" disabled>Umzug starten</button>' +
                '<button class="btn btn-outline" id="umzugAbbrechen" data-action="umzug-abbrechen" hidden>Abbrechen</button>' +
              '</div>' +
              '<progress id="umzugBalken" class="umzug-balken" max="100" value="0" hidden></progress>') +
              '<div id="umzugFortschritt" class="umzug-status" role="status" aria-live="polite"></div>' +
            '</div>';
        App.showModal('Umzug in die Stackr-Cloud', body, '');
    },

    bestaetigen(el) {
        this._bestaetigt = !!(el && el.checked);
        const b = document.getElementById('umzugStart');
        if (b) b.disabled = !this._bestaetigt;
    },

    _fortschritt(text) {
        const el = (typeof document !== 'undefined') && document.getElementById('umzugFortschritt');
        if (el) el.textContent = text;
        const b = (typeof document !== 'undefined') && document.getElementById('umzugBalken');
        if (b && this._schritte) { b.hidden = false; b.max = this._schritte; b.value = this._schritt || 0; }
    },

    // Ein Schritt weiter (Firma, jedes Datenstück, jedes Protokollstück, Abgleich, Abschluss)
    _weiter(text) {
        this._schritt = (this._schritt || 0) + 1;
        this._fortschritt(text + ' (' + Math.min(this._schritt, this._schritte) + ' von ' + this._schritte + ')');
    },

    // Abbrechen: wirkt zwischen den Stücken. Übertragenes bleibt auf dem Server; ein neuer
    // Start erkennt es (migrate ist idempotent), der Umzug ist also gefahrlos wiederholbar.
    abbrechen() {
        if (!this._laeuft) return;
        this._abbruch = true;
        const b = document.getElementById('umzugAbbrechen');
        if (b) b.disabled = true;
        this._fortschritt('Wird abgebrochen, sobald das aktuelle Stück fertig ist …');
    },

    _laufAnzeige(an) {
        const b = (typeof document !== 'undefined') && document.getElementById('umzugAbbrechen');
        if (b) { b.hidden = !an; b.disabled = false; }
        const s = document.getElementById('umzugStart');
        if (s) s.disabled = an;
    },

    _cloudSyncAktiv() {
        try { return localStorage.getItem('oyi_sync_enabled') === '1' && typeof CloudSync !== 'undefined' && CloudSync.hasKey(); }
        catch (e) { return false; }
    },

    // Originaltexte der Browser-Einträge: JSON.stringify je Element des gespeicherten Arrays
    // ergibt genau dessen Ausschnitt im gespeicherten Text (der selbst aus JSON.stringify stammt).
    _auditTexte(company) {
        const roh = Store._cache[company + '__audit_log'];
        if (!roh) return [];
        let log; try { log = JSON.parse(roh); } catch (e) { return []; }
        return Array.isArray(log) ? log.map((e) => JSON.stringify(e)) : [];
    },

    _stuecke(liste, maxAnz, groesse) {
        const out = []; let akt = [], bytes = 0;
        liste.forEach((x) => {
            const b = groesse(x);
            if (akt.length && (akt.length >= maxAnz || bytes + b > this.MAX_BYTES)) { out.push(akt); akt = []; bytes = 0; }
            akt.push(x); bytes += b;
        });
        if (akt.length) out.push(akt);
        return out;
    },

    // ── Umzug ───────────────────────────────────────────────────────────────
    // → { ok, protokoll, pruefsumme } | { ok: false, fehler: [...] }
    async starte() {
        if (!this._bestaetigt) return { ok: false, fehler: ['Bestätigung fehlt'] };
        if (this._laeuft) return { ok: false, fehler: ['Umzug läuft schon'] };
        this._laeuft = true; this._abbruch = false; this._schritt = 0;
        this._laufAnzeige(true);
        try { return await this._umzug(this._company()); }
        catch (e) { return this._ende({ ok: false, fehler: [ServerMeldungen.umzugAusnahme(e)], technisch: (e && e.message) || String(e) }); }
        finally { this._laeuft = false; this._laufAnzeige(false); }
    },

    async _umzug(company) {
        const api = (b) => ServerStore._api(Object.assign({ company }, b));
        const co = (typeof Companies !== 'undefined' && Companies.getAll) ? Companies.getAll().find((c) => c.id === company) : null;
        const z = ServerAbbild.alleZeilen(company, Store._cache);
        if (z.fehler.length) return this._ende({ ok: false, fehler: z.fehler });

        const ops = z.records.map((x) => ({ t: 'r', art: x.art, id: x.id, data: x.data }))
            .concat(z.settings.map((x) => ({ t: 's', key: x.key, data: x.data })));
        // Ein Datensatz über MAX_BYTES (großer Anhang) bildet ein eigenes Stück; ServerStore._api
        // schickt es gzip-komprimiert. Erst was auch so über 4,4 MB liegt, kommt als 413 zurück.
        const groesse = (op) => JSON.stringify(op).length;
        const stuecke = this._stuecke(ops, this.MAX_OPS, groesse);
        const texte = this._auditTexte(company);
        const teile = this._stuecke(texte, this.MAX_AUDIT, (t) => t.length);
        // Schritte: Firma, Datenstücke, Protokollstücke, Abgleich, Abschluss (für den Balken)
        this._schritte = 1 + stuecke.length + teile.length + 2;
        this._schritt = 0;
        const abgebrochen = () => this._abbruch ? this._ende({ ok: false, abgebrochen: true,
            fehler: ['Der Umzug wurde abgebrochen. Was bereits übertragen war, bleibt auf dem Server; du kannst jederzeit neu starten.'] }) : null;

        this._weiter('Firma wird angelegt …');
        let r = await api({ action: 'firma_anlegen', name: co ? co.name : '', rechtsform: ServerAbbild.rechtsform(company), land: co ? co.land : 'DE' });
        if (r.status !== 200) return this._ende({ ok: false, fehler: [ServerMeldungen.umzugSchritt('Firma anlegen', r.status, r.json)] });

        const versionen = {}, probleme = [];
        for (let i = 0; i < stuecke.length; i++) {
            const ab = abgebrochen(); if (ab) return ab;
            this._weiter('Datensätze ' + (i + 1) + ' / ' + stuecke.length + ' …');
            r = await api({ action: 'migrate', ops: stuecke[i] });
            if (r.status === 413) {
                return this._ende({ ok: false, fehler: stuecke[i].map((op) => ServerStore._opKey(op) +
                    ' ist auch komprimiert größer als 4,5 MB (sehr großer Anhang?) und kann so nicht übertragen werden') });
            }
            if (r.status !== 200 && r.status !== 409) return this._ende({ ok: false, fehler: [ServerMeldungen.umzugSchritt('Übertragen', r.status, r.json)] });
            const nachschieben = [];
            (r.json.results || []).forEach((x, k) => {
                const op = stuecke[i][k], ok = ServerStore._opKey(op);
                if (x.status === 'ok' || x.status === 'vorhanden') versionen[ok] = x.version;
                else if (x.status === 'konflikt' && x.version) nachschieben.push(Object.assign({}, op, { version: x.version }));
                else probleme.push(ok + ': ' + (x.status === 'doppelt' ? 'doppelter Shopify-Import (schon als ' + x.id + ')' : (x.status || 'keine Antwort')));
            });
            if (nachschieben.length) {
                const p = await api({ action: 'push', ops: nachschieben });
                ((p.json && p.json.results) || []).forEach((x, k) => {
                    const ok = ServerStore._opKey(nachschieben[k]);
                    if (x.status === 'ok') versionen[ok] = x.version; else probleme.push(ok + ': ' + (x.status || 'HTTP ' + p.status));
                });
            }
        }
        if (probleme.length) return this._ende({ ok: false, fehler: probleme });

        for (let i = 0; i < teile.length; i++) {
            const ab = abgebrochen(); if (ab) return ab;
            this._weiter('Protokoll ' + (i + 1) + ' / ' + teile.length + ' …');
            r = await api({ action: 'migrate_commit', audit: teile[i] });
            if (r.status !== 200) return this._ende({ ok: false, fehler: [ServerMeldungen.umzugSchritt('Protokoll übertragen', r.status, r.json)] });
        }

        const ab = abgebrochen(); if (ab) return ab;
        this._weiter('Prüfsummen werden verglichen …');
        const lokal = await ServerStore.lokalePruefsumme(company);
        let anker = null;
        try { if (typeof CloudSync !== 'undefined' && CloudSync.verifyAuditAnchors) anker = await CloudSync.verifyAuditAnchors(); } catch (e) { anker = { enabled: true, error: true }; }
        r = await api({ action: 'migrate_commit', abschluss: true, pruefsumme: lokal.pruefsumme, anker });
        if (r.status === 409) {
            return this._ende({ ok: false, fehler: [ServerMeldungen.pruefsummeAbweichung()],
                technisch: 'Browser ' + lokal.pruefsumme.slice(0, 12) + '… (' + lokal.records + ' Datensätze), Server ' +
                    String(r.json.server && r.json.server.pruefsumme).slice(0, 12) + '… (' + (r.json.server && r.json.server.records) + ' Datensätze)' });
        }
        if (r.status !== 200 || (r.json.status !== 'ok' && r.json.status !== 'vorhanden'))
            return this._ende({ ok: false, fehler: [ServerMeldungen.umzugSchritt('Abschluss', r.status, r.json)] });
        this._schritt = this._schritte;

        await ServerStore.spiegelEin(company, { versionen });
        // Ab jetzt führt der Server. Scheitert das, bleibt der Umzug gültig; die Firma läuft bis dahin im Spiegel.
        try { await ServerStore.serverFuehrt(company, true); }
        catch (e) { console.warn('[ServerUmzug] Server führt nicht eingeschaltet:', e && e.message); }
        return this._ende({ ok: true, protokoll: r.json.protokoll || '', pruefsumme: lokal.pruefsumme, kette: r.json.kette });
    },

    _ende(erg) {
        if (typeof App === 'undefined' || !App.showModal) return erg;
        this._fortschritt('');
        const balken = document.getElementById('umzugBalken');
        if (balken && erg.ok) { balken.hidden = false; balken.max = 1; balken.value = 1; }
        if (erg.ok) {
            const body = '<div class="umzug">' +
              '<p class="umzug-text"><strong>Umzug abgeschlossen.</strong> Die Daten dieser Firma liegen jetzt in der Stackr-Cloud. ' +
              'Dieses Gerät behält eine Offline-Kopie.</p>' +
              (erg.protokoll ? '<p class="umzug-text umzug-protokoll">Protokoll: ' + this._esc(erg.protokoll) + '</p>' : '') + '</div>';
            App.showModal('Umzug abgeschlossen', body, '');
            return erg;
        }
        const titel = erg.abgebrochen ? 'Umzug abgebrochen' : 'Umzug nicht abgeschlossen';
        const kopf = erg.abgebrochen ? '' : '<p class="umzug-text">Du kannst es jederzeit erneut versuchen; bereits übertragene Datensätze werden erkannt.</p>';
        const body = '<div class="umzug">' +
              '<p class="umzug-text"><strong>' + titel + '.</strong></p>' + kopf +
              '<ul class="umzug-fehler">' + erg.fehler.slice(0, 20).map((f) => '<li>' + this._esc(f) + '</li>').join('') +
              (erg.fehler.length > 20 ? '<li>… und ' + (erg.fehler.length - 20) + ' weitere</li>' : '') + '</ul>' +
              (erg.technisch ? '<details class="umzug-details"><summary>Technische Details</summary><div class="umzug-technik">' + this._esc(erg.technisch) + '</div></details>' : '') +
              '</div>';
        App.showModal(titel, body, '');
        return erg;
    }
};

if (typeof window !== 'undefined') {
    window.ServerUmzug = ServerUmzug;
    if (window.Actions) Actions.register({
        'umzug-bestaetigen': function () { ServerUmzug.bestaetigen(this); },
        'umzug-start':       function () { ServerUmzug.starte(); },
        'umzug-abbrechen':   function () { ServerUmzug.abbrechen(); },
        'umzug-cloudsync':   function () { if (typeof CloudSync !== 'undefined') CloudSync.syncNow(); },
        'umzug-backup':      function () { App.closeModal(); if (App.showBackupModal) App.showBackupModal(); }
    });
    setTimeout(() => { ServerUmzug.pruefe().catch((e) => console.warn('[ServerUmzug] pruefe:', e && e.message)); }, 4000);
}
if (typeof module !== 'undefined' && module.exports) module.exports = ServerUmzug;
