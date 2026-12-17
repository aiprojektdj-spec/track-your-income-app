// ============================================================================
// ServerStore — P1 Spiegel: jede lokale Schreibung geht zusätzlich an api/data.js
// ============================================================================
// Schritt R4 aus plan/server-umbau-2026-10-22.md (Abschnitt 2, Phase P1). Lesen bleibt lokal
// (Store._cache), der Browser führt weiter. Dieses Modul schickt nur Änderungen hinterher:
//
//   Store._idbPut/_idbPutAsync/_idbPutBatch/_idbDelete  →  ServerStore.notiere(key)
//     → nach 2 s: Wert aus Store._cache mit dem zuletzt gesendeten Stand („Basis“, je Datensatz
//       ein Hash) vergleichen → Ops in die Outbox (IndexedDB, je Datensatz nur der letzte Stand)
//     → push in Stücken (≤ 200 Ops, ≤ 3,5 MB) an api/data.js.
//   Beim Start und beim Einschalten: Vollabgleich Cache ↔ Basis (fängt Schreibungen anderer
//   Seiten wie lager/, rechnungen/ oder eines anderen Tabs ab).
//   Täglich: Prüfsumme Browser vs. Server (action 'pruefsumme'); Abweichung → Warnung.
//
// Nur für ausdrücklich eingeschaltete Firmen (Testschalter, localStorage 'stackr_server_spiegel'):
//   ServerStore.spiegelEin('co_…')  /  ServerStore.spiegelAus('co_…')  /  ServerStore.status()
// js/server-umzug.js schaltet ihn nach einem erfolgreichen Umzug ein.
//
// Antworten des Servers:
//   ok / vorhanden  → Version merken, Op aus der Outbox
//   konflikt        → Annahme (P1, Browser führt): Server-Version übernehmen und erneut senden,
//                     höchstens 3-mal, danach Abweichung und neuer Versuch beim nächsten
//                     Abgleich (spätestens beim nächsten Start). Ab P2 (R6) übernimmt der Browser
//                     stattdessen den Server-Stand.
//   doppelt / gesperrt / fehlt → Abweichung protokollieren (localStorage, letzte 50), Op raus.
//   Netz/401/5xx    → Op bleibt, neuer Versuch nach 60 s oder beim nächsten Speichern.
//
// Annahme: Ein gelöschter Einstellungsschlüssel wird nicht gespiegelt (es gibt noch keine
// Lösch-Funktion für settings); die tägliche Prüfsumme zeigt so einen Fall als Abweichung.
//
// P2 „Server führt“ (R6), je Firma umschaltbar, geräteübergreifend (companies.server_fuehrt):
//   ServerStore.serverFuehrt('co_…', true|false)  — Spiegel muss an sein
//   - Holen: beim Start, beim Zurückkehren in den Tab und alle 60 s 'changes' ab der letzten
//     seq; Zeilen werden in Store._cache übernommen (Listen über ord__<art> in Reihenfolge,
//     Schlüsselreihenfolge wie lokal, damit Store._calcRecordChecksum stimmt). Datensätze mit
//     unversendeter lokaler Änderung bleiben stehen, ihren Konflikt entscheidet das Senden.
//   - Konflikt beim Senden: der Server-Stand gilt, er wird lokal übernommen, mit Hinweis.
//   - Der alte Cloud-Sync ruht für die Firma (kein LWW-Merge mehr, js/cloud-sync.js).
//   - Offline (navigator.onLine false): nur lesen — Store._isReadonlyCompany() greift, Banner.
// Annahme: Beim Start wird aus der lokalen Kopie gezeichnet und danach geholt (wie Cloud-Sync:
// geändert → einmal neu laden). Ein Datensatz, den ein anderes Gerät NEU angelegt hat, kommt
// in jsonb-Schlüsselreihenfolge; die Integritätsprüfung im Protokoll kann ihn als abweichend
// zählen, bis der Server die Prüfung übernimmt (R7).
//
// P3 Regeln (R7), Modul Rechnungen, nur bei „Server führt“:
//   - Store.nextRechInvoiceNumber/nextStornoNumber holen die Nummer über nummer() vom Server
//     (action 'nummer', N1 a). Ohne Antwort (offline, Fehler) wird nicht gespeichert: Fehler
//     mit Hinweis, keine Browser-Nummer als Ersatz.
//   - Modul Eigenbelege: ebNummern() holt die Belegnummern (Formular 1, CSV-Import n auf einmal,
//     E1/E2); ohne Antwort wird nicht gespeichert, wie bei Rechnungen.
//   - Antwort 'gesperrt' (GoBD, §14-Inhaltssperre): der Server-Stand gilt, er wird lokal
//     übernommen, mit Hinweis. Browser-Führung (P1): wie bisher nur Abweichung.
//
// Große Anfragen (> 64 KB) gehen gzip-komprimiert raus (verlustfrei); was auch komprimiert
// über 4,4 MB liegt, lehnt _api selbst mit 413 ab.
// ============================================================================
const ServerStore = {
    API:           '/api/data',
    LS_FIRMEN:     'stackr_server_spiegel',
    LS_ABWEICHUNG: 'stackr_server_abweichungen',
    LS_PRUEFUNG:   'stackr_server_pruefung',
    LS_FUEHRT:     'stackr_server_fuehrt',
    HOLEN:         60000,
    GZIP_AB:       64 * 1024,
    MAX_GZIP:      4.4 * 1024 * 1024,
    IDB_NAME:      'stackr_server_store',
    MAX_OPS:       200,
    MAX_BYTES:     3.5 * 1024 * 1024,
    VERZOEGERUNG:  2000,
    WIEDERHOLEN:   60000,
    PRUEF_ABSTAND: 24 * 3600 * 1000,

    _dirty: new Set(),
    _timer: null,
    _laeuft: null,
    _meta: Object.create(null),     // company → { basis: { name: {art,ids}|{key,h} }, versionen: { opKey: n } }
    _rev: 0,

    // ── Schalter ────────────────────────────────────────────────────────────
    firmen() {
        try { const l = JSON.parse(localStorage.getItem(this.LS_FIRMEN) || '[]'); return Array.isArray(l) ? l : []; }
        catch (e) { return []; }
    },
    aktiv(company) { return this.firmen().indexOf(company) !== -1; },

    // optionen.versionen: bekannte Server-Versionen (nach dem Umzug), dann ist die Basis = Cache
    async spiegelEin(company, optionen) {
        if (!/^co_[a-z0-9]{1,40}$/.test(String(company || ''))) throw new Error('Firmen-ID ungültig');
        const o = optionen || {};
        if (!o.versionen) {
            const co = (typeof CompanyManager !== 'undefined') ? CompanyManager.getAll().find((c) => c.id === company) : null;
            const r = await this._api({ action: 'firma_anlegen', company, name: co ? co.name : '', rechtsform: ServerAbbild.rechtsform(company), land: co ? co.land : 'DE' });
            if (r.status !== 200) throw new Error('Firma auf dem Server anlegen: HTTP ' + r.status);
        }
        const l = this.firmen();
        if (l.indexOf(company) === -1) { l.push(company); localStorage.setItem(this.LS_FIRMEN, JSON.stringify(l)); }
        const m = await this._ladeMeta(company);
        if (o.versionen) {
            m.versionen = Object.assign({}, o.versionen);
            m.basis = this._basisAus(company);
            await this._speicher.putMeta(company, m);
        }
        await this.abgleich(company);
        return this.status();
    },
    spiegelAus(company) {
        localStorage.setItem(this.LS_FIRMEN, JSON.stringify(this.firmen().filter((c) => c !== company)));
    },

    // ── Haken aus js/store.js (synchron, darf nie werfen) ───────────────────
    notiere(fullKey) {
        try {
            const s = ServerAbbild.schluessel(fullKey);
            if (!s || !this.aktiv(s.company)) return;
            this._dirty.add(fullKey);
            clearTimeout(this._timer);
            this._timer = setTimeout(() => { this.verarbeite(); }, this.VERZOEGERUNG);
        } catch (e) {}
    },

    // Alle Schlüssel der Firma (Cache und Basis) als geändert markieren und verarbeiten.
    async abgleich(company) {
        const m = await this._ladeMeta(company);
        const pre = company + '__';
        Object.keys(Store._cache).forEach((k) => { if (k.indexOf(pre) === 0 && ServerAbbild.schluessel(k)) this._dirty.add(k); });
        Object.keys(m.basis).forEach((name) => { if (m.basis[name].voll) this._dirty.add(m.basis[name].voll); });
        return this.verarbeite();
    },

    // Geänderte Schlüssel → Ops in die Outbox, dann senden. Läuft nie doppelt.
    async verarbeite() {
        while (this._laeuft) await this._laeuft;
        this._laeuft = (async () => {
            const keys = Array.from(this._dirty); this._dirty.clear();
            const jeFirma = Object.create(null);
            keys.forEach((k) => { const s = ServerAbbild.schluessel(k); if (s) (jeFirma[s.company] = jeFirma[s.company] || []).push({ k, name: s.name }); });
            for (const company of Object.keys(jeFirma)) {
                if (!this.aktiv(company)) continue;
                const m = await this._ladeMeta(company);
                const ops = [];
                jeFirma[company].forEach((x) => this._diff(m, x.k, x.name, ops));
                if (ops.length) {
                    await this._speicher.putOps(ops.map((op) => ({ k: company + '|' + this._opKey(op), company, op, rev: ++this._rev, versuche: 0 })));
                }
                await this._speicher.putMeta(company, m);
            }
            await this._sende();
        })();
        try { await this._laeuft; } finally { this._laeuft = null; this._banner(); }
    },

    _opKey(op) { return op.t === 's' ? 's/' + op.key : 'r/' + op.art + '/' + op.id; },

    // Vergleicht den aktuellen Cache-Wert eines Schlüssels mit der Basis, hängt Ops an und
    // setzt die Basis auf den neuen Stand.
    _diff(m, fullKey, name, ops) {
        const alt = m.basis[name];
        let wert = null;
        if (Store._cache[fullKey] != null) {
            try { wert = JSON.parse(Store._cache[fullKey]); } catch (e) { this._abweichung('kein JSON: ' + fullKey); return; }
        }
        const z = (wert === null || wert === undefined) ? null : ServerAbbild.zerlege(name, wert);
        if (z && z.fehler) { this._abweichung(z.fehler); return; }
        const neu = !z ? null : z.art
            ? { voll: fullKey, art: z.art, ids: z.records.reduce((o, r) => (o[r.id] = this._hash(JSON.stringify(r.data)), o), {}),
                oh: this._hash(JSON.stringify(z.records.map((r) => r.id))) }
            : { voll: fullKey, key: z.key, h: this._hash(JSON.stringify(z.data)) };
        if (z && z.art) z.records.forEach((r) => {
            if (!alt || !alt.ids || alt.ids[r.id] !== neu.ids[r.id]) ops.push({ t: 'r', art: z.art, id: r.id, data: r.data });
        });
        if (alt && alt.ids) Object.keys(alt.ids).forEach((id) => {
            if (!neu || !neu.ids || !(id in neu.ids)) ops.push({ t: 'r', art: alt.art, id, geloescht: true });
        });
        if (z && z.art && (!alt || alt.oh !== neu.oh)) ops.push({ t: 's', key: ServerAbbild.ORD + z.art, data: z.records.map((r) => r.id) });
        if (alt && alt.art && (!neu || !neu.art)) ops.push({ t: 's', key: ServerAbbild.ORD + alt.art, data: [] });
        if (z && z.key && (!alt || alt.h !== neu.h)) ops.push({ t: 's', key: z.key, data: z.data });
        if (alt && alt.key && (!neu || !neu.key)) ops.push({ t: 's', key: alt.key, geloescht: true });
        if (neu) m.basis[name] = neu; else delete m.basis[name];
    },

    // Basis = aktueller Cache, ohne etwas zu senden (nach dem Umzug).
    _basisAus(company) {
        const m = { basis: {} }, pre = company + '__', egal = [];
        Object.keys(Store._cache).forEach((k) => {
            const s = ServerAbbild.schluessel(k);
            if (s && k.indexOf(pre) === 0) this._diff(m, k, s.name, egal);
        });
        return m.basis;
    },

    // ── Senden ──────────────────────────────────────────────────────────────
    async _sende() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return this._spaeter();
        const alle = await this._speicher.alleOps();
        const jeFirma = Object.create(null);
        alle.forEach((e) => { if (this.aktiv(e.company)) (jeFirma[e.company] = jeFirma[e.company] || []).push(e); });
        for (const company of Object.keys(jeFirma)) {
            const m = await this._ladeMeta(company);
            const wartend = this._stuecke(jeFirma[company]);
            while (wartend.length) {
                const stueck = wartend.shift();
                const ops = stueck.map((e) => Object.assign({}, e.op, { version: m.versionen[this._opKey(e.op)] || null }));
                let r;
                try { r = await this._api({ action: 'push', company, ops }); }
                catch (err) { return this._spaeter(); }
                if (r.status === 413) {
                    if (stueck.length > 1) {
                        const mitte = Math.ceil(stueck.length / 2);
                        wartend.unshift(stueck.slice(0, mitte), stueck.slice(mitte));
                        continue;
                    }
                    // einzelner Datensatz auch komprimiert zu groß: laut melden und raus, sonst blockiert er die Outbox
                    this._abweichung('zu groß, auch komprimiert: ' + stueck.map((e) => this._opKey(e.op)).join(', '));
                    if (typeof Utils !== 'undefined' && Utils.showToast) {
                        Utils.showToast('Ein Datensatz ist zu groß für den Server-Abgleich (über 4,5 MB) und konnte nicht gespeichert werden.', 'error', 10000);
                    }
                    stueck.forEach((e) => this._vergiss(m, e.op));
                    await this._speicher.loescheOps(stueck);
                    await this._speicher.putMeta(company, m);
                    continue;
                }
                if (r.status !== 200 && r.status !== 409) {
                    if (r.status === 400) this._abweichung('push abgelehnt: HTTP ' + r.status + ' ' + JSON.stringify(r.json || {}).slice(0, 200));
                    if (r.status !== 400) this._meldeEinmal('push' + r.status, ServerMeldungen.http(r.status, r.json));
                    return this._spaeter();
                }
                const results = (r.json && r.json.results) || [];
                const raus = [], neu = [], serverStand = [], fuehrt = this.fuehrt(company);
                const abgelehnt = [], konfliktNamen = [];
                let gesperrt = false, gesperrtGrund = '';
                stueck.forEach((e, i) => {
                    const x = results[i] || {}, ok = this._opKey(e.op);
                    if (x.status === 'ok' || x.status === 'vorhanden') { m.versionen[ok] = x.version; raus.push(e); }
                    else if (x.status === 'konflikt' && fuehrt && x.version) {
                        // P2: der Server-Stand gilt; die verworfene lokale Änderung wird als Entwurf gesichert
                        if (company === Store._companyId) this._verwerfenSichern(e.op);
                        konfliktNamen.push(this._bezeichnung(e.op));
                        serverStand.push({ t: e.op.t, art: e.op.art, id: e.op.id, key: e.op.key, data: x.data, version: x.version, geloescht: false });
                        raus.push(e);
                    }
                    else if (x.status === 'gesperrt' && fuehrt && x.version) {
                        // R7: der Server hat die Änderung abgelehnt — sein Stand gilt
                        this._abweichung(ok + ': gesperrt' + (x.grund ? ' (' + x.grund + ')' : ''));
                        serverStand.push({ t: e.op.t, art: e.op.art, id: e.op.id, key: e.op.key, data: x.data, version: x.version, geloescht: !!x.geloescht });
                        gesperrt = true; gesperrtGrund = x.grund || '';
                        raus.push(e);
                    }
                    else if (x.status === 'gesperrt' && fuehrt && e.op.t === 'r') {
                        // R7: Neuanlage abgelehnt (kein Server-Stand) — lokal entfernen
                        this._abweichung(ok + ': abgelehnt' + (x.grund ? ' (' + x.grund + ')' : ''));
                        serverStand.push({ t: 'r', art: e.op.art, id: e.op.id, geloescht: true });
                        abgelehnt.push({ art: e.op.art, grund: x.grund || '', data: e.op.data });
                        raus.push(e);
                    }
                    else if (x.status === 'konflikt' && e.versuche < 3) {
                        if (x.version) m.versionen[ok] = x.version; else delete m.versionen[ok];
                        neu.push(Object.assign({}, e, { versuche: e.versuche + 1 }));
                    } else {
                        this._abweichung(ok + ': ' + (x.status || 'ohne Antwort') + (x.grund ? ' (' + x.grund + ')' : ''));
                        // Aufgegebener Konflikt / keine Antwort: aus der Basis nehmen, damit der
                        // nächste Abgleich (spätestens beim nächsten Start) ihn erneut sendet.
                        // doppelt/gesperrt/fehlt sind endgültig und bleiben gemerkt.
                        if (x.status === 'konflikt' || !x.status) this._vergiss(m, e.op);
                        raus.push(e);
                    }
                });
                await this._speicher.loescheOps(raus);          // nur, wenn rev unverändert
                await this._speicher.ersetzeOps(neu);
                if (serverStand.length) {
                    const k = await this._uebernehme(company, serverStand, m);
                    // Die Reihenfolge auf dem Server nennt die entfernte id noch: neu senden
                    abgelehnt.forEach((a) => {
                        this._vergiss(m, { t: 's', key: ServerAbbild.ORD + a.art });
                        this._dirty.add(ServerAbbild.vollerSchluessel(company, a.art));
                    });
                    if (company === Store._companyId) abgelehnt.forEach((a) => { this._entwurfSichern(a); this._artikelZuruecksetzen(a); });
                    if (abgelehnt.some((a) => a.art === 'sales' || a.art === 'retouren') && company === Store._companyId && typeof Bestandscheck !== 'undefined') Bestandscheck.hinweisZeigen();
                    if (abgelehnt.length) this._spaeter();
                    if (k.length && company === Store._companyId) this._neuZeichnen(false, abgelehnt.length
                        ? ServerMeldungen.ablehnung(abgelehnt[0].grund) +
                          (abgelehnt.length > 1 ? ' (und ' + (abgelehnt.length - 1) + ' weitere)' : '') +
                          (abgelehnt.some((a) => a.art === 'sales' || a.art === 'retouren')
                              ? ' Der Eintrag liegt als Entwurf unter Einstellungen → Bestandscheck, bitte Lagerstatus prüfen.' : '')
                        : gesperrt
                        ? ServerMeldungen.ablehnung(gesperrtGrund)
                        : konfliktNamen.length
                        ? ServerMeldungen.konflikt(konfliktNamen[0])
                        : 'Ein anderes Gerät hat etwas geändert. Die Version vom Server gilt jetzt.');
                }
                await this._speicher.putMeta(company, m);
                if (neu.length) this._spaeter();
            }
        }
    },

    // P2-Konflikt: die lokale Änderung, die der Server-Stand verdrängt, als Entwurf sichern
    // (Schlüssel ist in ServerAbbild.AUSGENOMMEN — wird nie zum Server gesendet).
    _verwerfenSichern(op) {
        if (!op || !op.data || !op.data.id) return;
        const liste = Store.get('verworfene_aenderungen') || [];
        liste.push({ id: op.data.id, art: op.art, am: new Date().toISOString(), bezeichnung: this._bezeichnung(op), data: op.data });
        Store.set('verworfene_aenderungen', liste.slice(-100));
    },

    _bezeichnung(op) {
        const d = (op && op.data) || {};
        return String(d.name || d.nummer || d.beschreibung || d.titel || '').slice(0, 80);
    },

    // Gleiche Meldung nicht öfter als einmal je Minute (Wiederholungen laufen still weiter)
    _meldeEinmal(schluessel, text) {
        this._gemeldet = this._gemeldet || {};
        const jetzt = Date.now();
        if (this._gemeldet[schluessel] && jetzt - this._gemeldet[schluessel] < 60000) return;
        this._gemeldet[schluessel] = jetzt;
        if (typeof Utils !== 'undefined' && Utils.showToast) Utils.showToast(text, 'warning', 8000);
    },

    // Abgelehnte Neuanlage nicht verlieren: der Datensatz bleibt als Entwurf lokal erhalten
    // (Schlüssel ist in ServerAbbild.AUSGENOMMEN — wird nie zum Server gesendet).
    _entwurfSichern(a) {
        if (!a.data || !a.data.id) return;
        const liste = Store.get('abgelehnte_entwuerfe') || [];
        if (liste.some((x) => x.id === a.data.id)) return;
        liste.push({ id: a.data.id, art: a.art, grund: a.grund, am: new Date().toISOString(), data: a.data });
        Store.set('abgelehnte_entwuerfe', liste);
    },

    // Abgelehnte Neuanlage: der Artikelstatus wurde im selben Zug lokal (und per Push auch auf dem
    // Server) geändert — ohne Rückbuchung bliebe der Artikel „verkauft“ ohne Verkauf bzw. „verfügbar“
    // trotz Verkauf. Verkauf → verfügbar (wenn kein anderer aktiver Verkauf ihn hält);
    // Retoure mit Rücknahme → wieder verkauft (wenn ihr Verkauf noch aktiv ist).
    _artikelZuruecksetzen(a) {
        if (a.art !== 'sales' && a.art !== 'retouren') return;
        const d = a.data || {};
        const aktiv = (s) => s && !s.storniert && !s.gegengebucht && !s._gegenbuchungZu;
        const verkaeufe = Store.getAllSalesRaw();
        const purchases = Store.getAllPurchasesRaw();
        let ziel, ids;
        if (a.art === 'sales') {
            ids = d.purchaseIds || (d.purchaseId ? [d.purchaseId] : []);
            ziel = 'verfuegbar';
        } else {
            const v = verkaeufe.find((s) => s.id === d.saleId);
            if (!aktiv(v) || d.ware === 'keine') return;
            ids = d.artikelIds || [];
            ziel = 'verkauft';
        }
        let geaendert = false;
        ids.forEach((pid) => {
            const p = purchases.find((x) => x.id === pid);
            if (!p || p.storniert) return;
            const gehalten = verkaeufe.some((s) => aktiv(s) && s.id !== d.id && (s.purchaseId === pid || (s.purchaseIds || []).indexOf(pid) >= 0));
            if (ziel === 'verfuegbar' ? (p.status !== 'verkauft' || gehalten) : p.status === 'verkauft') return;
            p.status = ziel; Store._stampRecord(p); geaendert = true;
        });
        if (geaendert) Store.set('purchases', purchases);
    },

    _vergiss(m, op) {
        if (op.t === 's' && ServerAbbild.istOrd(op.key)) {
            const l = m.basis[op.key.slice(ServerAbbild.ORD.length)];
            if (l) l.oh = null;
            return;
        }
        const b = m.basis[op.t === 's' ? op.key : op.art];
        if (!b) return;
        if (op.t === 's') b.h = null; else if (b.ids) delete b.ids[op.id];
    },

    _stuecke(eintraege) {
        const out = []; let akt = [], bytes = 0;
        eintraege.forEach((e) => {
            const b = JSON.stringify(e.op).length;
            if (akt.length && (akt.length >= this.MAX_OPS || bytes + b > this.MAX_BYTES)) { out.push(akt); akt = []; bytes = 0; }
            akt.push(e); bytes += b;
        });
        if (akt.length) out.push(akt);
        return out;
    },

    _spaeter() {
        clearTimeout(this._wiederTimer);
        this._wiederTimer = setTimeout(() => { this.verarbeite(); }, this.WIEDERHOLEN);
    },

    // ── Prüfsumme Browser vs. Server ────────────────────────────────────────
    async lokalePruefsumme(company) {
        const z = ServerAbbild.alleZeilen(company, Store._cache);
        return { pruefsumme: await this._sha256(ServerAbbild.pruefzeilen(z.records, z.settings)),
                 records: z.records.length, settings: z.settings.filter((s) => s.data !== null).length, fehler: z.fehler };
    },
    async pruefen(company) {
        if ((await this._speicher.alleOps()).some((e) => e.company === company)) return { offen: true };
        const lokal = await this.lokalePruefsumme(company);
        const r = await this._api({ action: 'pruefsumme', company });
        if (r.status !== 200) return { fehler: r.status };
        const erg = { ts: Date.now(), gleich: r.json.pruefsumme === lokal.pruefsumme, lokal, server: r.json };
        try {
            const alle = JSON.parse(localStorage.getItem(this.LS_PRUEFUNG) || '{}');
            alle[company] = erg; localStorage.setItem(this.LS_PRUEFUNG, JSON.stringify(alle));
        } catch (e) {}
        if (!erg.gleich) {
            console.warn('[ServerStore] Prüfsumme weicht ab', company, erg);
            if (typeof Utils !== 'undefined' && Utils.showToast) Utils.showToast('Server-Spiegel: Prüfsumme weicht ab (Testfirma). Bitte den Support informieren.', 'warning', 8000);
        }
        return erg;
    },

    async status() {
        const ops = await this._speicher.alleOps();
        let pr = {}, ab = [];
        try { pr = JSON.parse(localStorage.getItem(this.LS_PRUEFUNG) || '{}'); ab = JSON.parse(localStorage.getItem(this.LS_ABWEICHUNG) || '[]'); } catch (e) {}
        return { firmen: this.firmen(), outbox: ops.length, pruefung: pr, abweichungen: ab };
    },

    _abweichung(text) {
        console.warn('[ServerStore]', text);
        try {
            const l = JSON.parse(localStorage.getItem(this.LS_ABWEICHUNG) || '[]');
            l.push({ ts: new Date().toISOString(), text: String(text).slice(0, 300) });
            localStorage.setItem(this.LS_ABWEICHUNG, JSON.stringify(l.slice(-50)));
        } catch (e) {}
    },

    // ── Start ───────────────────────────────────────────────────────────────
    async init() {
        const firmen = this.firmen();
        if (!firmen.length) return;
        let pr = {};
        try { pr = JSON.parse(localStorage.getItem(this.LS_PRUEFUNG) || '{}'); } catch (e) {}
        this._ladend = true; this._banner();
        for (const c of firmen) {
            try {
                const st = await this._api({ action: 'status', company: c });
                if (st.status === 200) this._setzeFuehrt(c, !!st.json.server_fuehrt);
            } catch (e) {}
            await this.abgleich(c);
            if (this.fuehrt(c)) { try { await this.hole(c, true); } catch (e) {} }
            if (!pr[c] || Date.now() - pr[c].ts > this.PRUEF_ABSTAND) { try { await this.pruefen(c); } catch (e) {} }
        }
        this._ladend = false; this._banner();
        if (typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('online', () => { this._banner(); this.verarbeite().then(() => this._holeAlle()); });
            window.addEventListener('offline', () => this._banner());
        }
        if (typeof document !== 'undefined' && document.addEventListener) {
            document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this._holeAlle(); });
        }
        if (typeof setInterval === 'function') setInterval(() => this._holeAlle(), this.HOLEN);
    },

    // ── P2: Server führt (R6) ───────────────────────────────────────────────
    fuehrt(company) {
        try { const l = JSON.parse(localStorage.getItem(this.LS_FUEHRT) || '[]'); return Array.isArray(l) && l.indexOf(company) !== -1; }
        catch (e) { return false; }
    },
    _setzeFuehrt(company, an) {
        let l = [];
        try { l = JSON.parse(localStorage.getItem(this.LS_FUEHRT) || '[]'); } catch (e) {}
        l = (Array.isArray(l) ? l : []).filter((c) => c !== company);
        if (an) l.push(company);
        try { localStorage.setItem(this.LS_FUEHRT, JSON.stringify(l)); } catch (e) {}
    },
    async serverFuehrt(company, an) {
        if (!this.aktiv(company)) throw new Error('Erst den Spiegel einschalten: ServerStore.spiegelEin(\'' + company + '\')');
        await this.verarbeite();
        const r = await this._api({ action: 'modus', company, server_fuehrt: !!an });
        if (r.status !== 200) throw new Error('Modus umschalten: HTTP ' + r.status);
        this._setzeFuehrt(company, !!r.json.server_fuehrt);
        if (r.json.server_fuehrt) await this.hole(company, false);
        this._banner();
        return r.json;
    },

    // ── R7: Rechnungsnummer vom Server ──────────────────────────────────────
    vergibtNummer(company) { return !!company && this.aktiv(company) && this.fuehrt(company); },

    // typ: rechnung | angebot | gutschrift | stornorechnung | retoure → 'RE-2026-001' …; wirft ohne Antwort
    async nummer(company, typ) {
        const fehler = (text) => {
            if (typeof Utils !== 'undefined' && Utils.showToast) Utils.showToast(text, 'error', 8000);
            return new Error(text);
        };
        if (typeof navigator !== 'undefined' && navigator.onLine === false)
            throw fehler('Offline — ' + (typ === 'retoure' ? 'Retourennummern' : 'Rechnungsnummern') + ' vergibt der Server. Bitte speichern, sobald die Verbindung zurück ist.');
        let r;
        try { r = await this._api({ action: 'nummer', company, typ }); } catch (e) { r = { status: 0, json: {} }; }
        const nr = r && r.json && r.json.nummer;
        if (r.status !== 200 || typeof nr !== 'string' || !nr)
            throw fehler(ServerMeldungen.nummer(typ === 'retoure' ? 'Retourennummer' : 'Rechnungsnummer', r.status, r.json));
        this._zaehlerNachziehen(company, nr, r.json);
        return nr;
    },

    // R7 Eigenbelege: anzahl Belegnummern ('EB-2026-001' …) in einem Aufruf; wirft ohne Antwort
    async ebNummern(company, anzahl) {
        const fehler = (text) => {
            if (typeof Utils !== 'undefined' && Utils.showToast) Utils.showToast(text, 'error', 8000);
            return new Error(text);
        };
        if (typeof navigator !== 'undefined' && navigator.onLine === false)
            throw fehler('Offline — Belegnummern vergibt der Server. Bitte speichern, sobald die Verbindung zurück ist.');
        let r;
        try { r = await this._api({ action: 'nummer', company, typ: 'eigenbeleg', anzahl }); } catch (e) { r = { status: 0, json: {} }; }
        const l = r && r.json && r.json.nummern;
        if (r.status !== 200 || !Array.isArray(l) || l.length !== anzahl || l.some((n) => typeof n !== 'string' || !n))
            throw fehler(ServerMeldungen.nummer('Belegnummer', r.status, r.json));
        return l;
    },

    // Lokalen Zähler auf die Server-Nummer heben — nur für die Vorschau (peekRechInvoiceNumber).
    // Mit eigenem Nummernformat liefert der Server praefix/jahr/lfd mit; sonst aus RE-JJJJ-nnn.
    _zaehlerNachziehen(company, nr, info) {
        try {
            const m = (info && /^(RE|AN|GU|SR)$/.test(info.praefix) && Number.isInteger(info.jahr) && Number.isInteger(info.lfd))
                ? [nr, info.praefix, String(info.jahr), String(info.lfd)]
                : /^(RE|AN|GU|SR)-(\d{4})-(\d+)$/.exec(nr);
            if (!m || typeof Store === 'undefined' || Store._companyId !== company) return;
            const c = Store.getRechInvoiceCounter(), jahr = parseInt(m[2], 10), n = parseInt(m[3], 10);
            Store._resetCounterIfNewYear(c, jahr);
            if ((c[m[1]] || 0) < n) { c[m[1]] = n; Store._rechSet('invoice_counter', c); }
        } catch (e) {}
    },

    // Offline in einer serverführenden aktiven Firma: nur lesen (Plan F2). Für Store._isReadonlyCompany.
    nurLesen() {
        const c = (typeof Store !== 'undefined') && Store._companyId;
        return !!c && typeof navigator !== 'undefined' && navigator.onLine === false && this.fuehrt(c);
    },
    // Statuszeile unten (Klassen in css/server-modus.css): offline nur lesen, ausstehende
    // Änderungen (Outbox) oder Ladevorgang. Ohne Zustand wird sie entfernt.
    async _banner() {
        if (typeof document === 'undefined' || !document.getElementById || !document.body) return;
        let el = document.getElementById('serverStatus');
        let text = '', art = 'info';
        if (this.nurLesen()) { text = 'Offline — nur lesen. Änderungen sind wieder möglich, sobald die Verbindung zurück ist.'; art = 'warn'; }
        else if (this._ladend) { text = 'Stand vom Server wird geladen …'; }
        else {
            let n = 0;
            try { n = (await this._speicher.alleOps()).filter((e) => this.aktiv(e.company)).length; } catch (e) {}
            if (n) text = n + (n === 1 ? ' Änderung wartet' : ' Änderungen warten') + ' auf die Übertragung zum Server.';
        }
        if (!text) { if (el) el.remove(); return; }
        if (!el) {
            el = document.createElement('div');
            el.id = 'serverStatus';
            el.setAttribute('role', 'status');
            document.body.appendChild(el);
        }
        el.className = 'server-status server-status--' + art;
        el.textContent = text;
    },

    async _holeAlle() {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        for (const c of this.firmen()) if (this.fuehrt(c)) { try { await this.hole(c, false); } catch (e) {} }
    },

    // Änderungen seit der letzten seq holen und übernehmen. → { geaendert: [Schlüssel] } | { fehler }
    async hole(company, start) {
        if (!this.fuehrt(company)) return { geaendert: [] };
        await this.verarbeite();
        const m = await this._ladeMeta(company);
        const rows = [];
        let seq = m.seq || 0;
        for (let runde = 0; runde < 10000; runde++) {
            const r = await this._api({ action: 'changes', company, seq, limit: 1000 });
            if (r.status !== 200) return { fehler: r.status };
            (r.json.rows || []).forEach((z) => rows.push(z));
            seq = r.json.bis || seq;
            if (!r.json.mehr) break;
        }
        const geaendert = await this._uebernehme(company, rows, m);
        m.seq = Math.max(seq, m.seq || 0);
        await this._speicher.putMeta(company, m);
        if (geaendert.length && company === Store._companyId) this._neuZeichnen(start, 'Änderungen von einem anderen Gerät übernommen.');
        return { geaendert };
    },

    // Kein harter Reload mehr (er riss offene Eingaben weg und flackerte): die Ansicht wird
    // an Ort und Stelle neu gezeichnet, der Hinweis kommt als Toast.
    _neuZeichnen(start, text) {
        if (typeof window === 'undefined') return;
        const toast = (typeof Utils !== 'undefined' && Utils.showToast) ? Utils.showToast.bind(Utils) : null;
        if (toast) toast(start ? 'Neuer Stand vom Server übernommen.' : text, start ? 'info' : (text && /abgelehnt|gesperrt|Konflikt|geändert/.test(text) ? 'warning' : 'info'), start ? 2500 : 6000);
        if (typeof App !== 'undefined' && App.navigate && App.currentPage) App.navigate(App.currentPage);
    },

    // Server-Zeilen in Store._cache übernehmen; liefert die geänderten Schlüssel.
    // Datensätze mit unversendeter lokaler Änderung (Outbox) bleiben stehen.
    async _uebernehme(company, rows, m) {
        const offen = new Set((await this._speicher.alleOps()).filter((e) => e.company === company).map((e) => this._opKey(e.op)));
        const jeArt = Object.create(null), sets = Object.create(null);
        rows.forEach((z) => {
            const ok = z.t === 's' ? 's/' + z.key : 'r/' + z.art + '/' + z.id;
            if (offen.has(ok)) return;
            if (z.version) m.versionen[ok] = z.version;
            if (z.t === 's') sets[z.key] = z; else (jeArt[z.art] = jeArt[z.art] || []).push(z);
        });
        const arten = new Set(Object.keys(jeArt));
        Object.keys(sets).forEach((k) => { if (ServerAbbild.istOrd(k)) arten.add(k.slice(ServerAbbild.ORD.length)); });
        const neu = {};
        arten.forEach((art) => {
            const voll = ServerAbbild.vollerSchluessel(company, art);
            let lokal = [];
            if (Store._cache[voll] != null) { try { lokal = JSON.parse(Store._cache[voll]); } catch (e) { lokal = null; } }
            const z = Array.isArray(lokal) ? ServerAbbild.zerlege(art, lokal) : null;
            if (!z || z.fehler || !z.art) { this._abweichung('Liste nicht übernehmbar: ' + voll); return; }
            const daten = new Map(), reihe = [];
            z.records.forEach((r) => { daten.set(r.id, r.data); reihe.push(r.id); });
            (jeArt[art] || []).forEach((row) => {
                if (row.geloescht) { daten.delete(row.id); return; }
                const alt = daten.get(row.id);
                if (alt && ServerAbbild.kanonisch(alt) === ServerAbbild.kanonisch(row.data)) return;
                if (!daten.has(row.id)) reihe.push(row.id);
                daten.set(row.id, ServerAbbild.ordneWie(row.data, alt));
            });
            const ord = sets[ServerAbbild.ORD + art];
            const ids = (ord && Array.isArray(ord.data)) ? ord.data.concat(reihe) : reihe;
            const gesehen = new Set(), liste = [];
            ids.forEach((id) => { if (daten.has(id) && !gesehen.has(id)) { gesehen.add(id); liste.push(daten.get(id)); } });
            const str = JSON.stringify(liste);
            if (str !== Store._cache[voll] && !(Store._cache[voll] == null && !liste.length && !ord)) neu[voll] = str;
        });
        const geloescht = [];
        Object.keys(sets).forEach((k) => {
            if (ServerAbbild.istOrd(k)) return;
            const voll = ServerAbbild.vollerSchluessel(company, k);
            if (sets[k].geloescht) {
                if (Store._cache[voll] !== undefined) geloescht.push({ voll, name: k });
                else { delete m.basis[k]; this._dirty.delete(voll); }
                return;
            }
            let lokal;
            try { lokal = Store._cache[voll] != null ? JSON.parse(Store._cache[voll]) : undefined; } catch (e) {}
            if (lokal !== undefined && ServerAbbild.kanonisch(lokal) === ServerAbbild.kanonisch(sets[k].data)) return;
            neu[voll] = JSON.stringify(ServerAbbild.ordneWie(sets[k].data, lokal));
        });
        const keys = Object.keys(neu).concat(geloescht.map((g) => g.voll));
        if (!keys.length) return keys;
        if (Object.keys(neu).length) Store.syncApplyKeys(neu);
        geloescht.forEach((g) => {
            delete Store._cache[g.voll];
            delete m.basis[g.name];
            if (Store._idbDelete) { try { Store._idbDelete(g.voll); } catch (e) {} }
        });
        // Basis sofort nachziehen, sonst schickte der Haken den Server-Stand zurück
        const egal = [];
        Object.keys(neu).forEach((k) => { const s = ServerAbbild.schluessel(k); if (s) this._diff(m, k, s.name, egal); });
        keys.forEach((k) => this._dirty.delete(k));
        return keys;
    },

    // ── StB-Read-Only: fremde serverführende Firma lesend laden (kein Spiegel/Outbox) ──
    async foreignLoad(companyObj) {
        const id = companyObj && companyObj.id;
        if (!/^co_[a-z0-9]{1,40}$/.test(String(id || ''))) throw new Error('Firmen-ID ungültig');
        // Kollisionsschutz: eigene Nicht-Readonly-Firma nie überschreiben
        let mine = [];
        try { mine = JSON.parse(localStorage.getItem('oyi_companies') || '[]'); } catch (e) {}
        if (mine.some((c) => c && c.id === id && !c._readonly)) {
            throw new Error('ID-Kollision mit eigener Firma');
        }
        const rows = [];
        let seq = 0;
        for (let runde = 0; runde < 10000; runde++) {
            const r = await this._api({ action: 'pull', company: id, seq, limit: 1000 });
            if (r.status === 403) throw new Error('Kein Zugriff auf diese Firma');
            if (r.status !== 200) throw new Error('Abruf fehlgeschlagen (' + r.status + ')');
            (r.json.rows || []).forEach((z) => rows.push(z));
            seq = r.json.bis || seq;
            if (!r.json.mehr) break;
        }
        const jeArt = Object.create(null), sets = Object.create(null);
        rows.forEach((z) => {
            if (z.t === 's') sets[z.key] = z; else (jeArt[z.art] = jeArt[z.art] || []).push(z);
        });
        // Vorherigen Server-Mandanten erst jetzt (Abruf ist gelungen) samt Daten entfernen,
        // sonst bleiben sie ohne Listeneintrag im Browser liegen.
        this.foreignUnload();
        try { mine = JSON.parse(localStorage.getItem('oyi_companies') || '[]'); } catch (e) { mine = []; }
        const neu = {};
        Object.keys(jeArt).forEach((art) => {
            const voll = ServerAbbild.vollerSchluessel(id, art);
            const daten = new Map(), reihe = [];
            (jeArt[art] || []).forEach((row) => {
                if (row.geloescht) return;
                if (!daten.has(row.id)) reihe.push(row.id);
                daten.set(row.id, row.data);
            });
            const ord = sets[ServerAbbild.ORD + art];
            const ids = (ord && Array.isArray(ord.data)) ? ord.data.concat(reihe) : reihe;
            const gesehen = new Set(), liste = [];
            ids.forEach((rid) => { if (daten.has(rid) && !gesehen.has(rid)) { gesehen.add(rid); liste.push(daten.get(rid)); } });
            neu[voll] = JSON.stringify(liste);
        });
        Object.keys(sets).forEach((k) => {
            if (ServerAbbild.istOrd(k) || sets[k].geloescht) return;
            neu[ServerAbbild.vollerSchluessel(id, k)] = JSON.stringify(sets[k].data);
        });
        if (Object.keys(neu).length && typeof Store !== 'undefined' && Store.syncApplyKeys) {
            Store.syncApplyKeys(neu);
        }
        const safeCo = Object.assign({}, companyObj, { _readonly: true, _source: 'server' });
        if (!/^#[0-9a-fA-F]{6}$/.test(safeCo.farbe || '')) safeCo.farbe = '#10b981';
        const byId = Object.create(null);
        mine.forEach((c) => { if (c && c.id) byId[c.id] = c; });
        byId[id] = safeCo;
        localStorage.setItem('oyi_companies', JSON.stringify(Object.keys(byId).map((k) => byId[k])));
        return safeCo;
    },

    foreignUnload() {
        let mine = [];
        try { mine = JSON.parse(localStorage.getItem('oyi_companies') || '[]'); } catch (e) {}
        const keep = [], drop = [];
        mine.forEach((c) => {
            if (c && c._readonly && c._source === 'server') drop.push(c.id);
            else keep.push(c);
        });
        drop.forEach((id) => {
            const pre = id + '__';
            if (typeof Store !== 'undefined' && Store._cache) {
                Object.keys(Store._cache).forEach((k) => {
                    if (k.indexOf(pre) === 0) {
                        delete Store._cache[k];
                        if (Store._idbDelete) { try { Store._idbDelete(k); } catch (e) {} }
                    }
                });
            }
        });
        if (drop.length) localStorage.setItem('oyi_companies', JSON.stringify(keep));
    },

    // ── Hilfen ──────────────────────────────────────────────────────────────
    async _ladeMeta(company) {
        if (!this._meta[company]) {
            const m = await this._speicher.getMeta(company);
            this._meta[company] = m || { basis: {}, versionen: {} };
        }
        return this._meta[company];
    },

    // cyrb53 — schneller 53-Bit-Hash für die Basis (nur Änderungserkennung, kein Schutz)
    _hash(str) {
        let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (let i = 0; i < str.length; i++) {
            const ch = str.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
    },

    async _sha256(text) {
        const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
    },

    // Wie CloudSync._api: Token vorausschauend erneuern, bei 401 genau einmal erneuern.
    async _api(body) {
        const auth = (typeof AuthUI !== 'undefined') ? AuthUI : null;
        let tok = (auth && auth.validToken && await auth.validToken()) || '';
        if (!tok) { try { tok = localStorage.getItem('whop_access_token') || ''; } catch (e) {} }
        let payload = JSON.stringify(body), typ = 'application/json';
        if (payload.length > this.GZIP_AB && typeof CompressionStream !== 'undefined') {
            payload = await new Response(new Blob([payload]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
            typ = 'application/octet-stream';
            if (payload.byteLength > this.MAX_GZIP) return { status: 413, json: { error: 'zu_gross_komprimiert' } };
        }
        const send = (t) => fetch(this.API, {
            method: 'POST', headers: { 'Content-Type': typ, 'Authorization': 'Bearer ' + t }, body: payload
        });
        let res = await send(tok);
        if (res.status === 401 && auth && auth.refreshToken) {
            const frisch = await auth.refreshToken();
            if (frisch) res = await send(frisch);
        }
        let json = {};
        try { json = await res.json(); } catch (e) {}
        return { status: res.status, json };
    },

    // ── E5: Serverseitiges Audit-Log lesen (Zweitgeräte, StB, Z3) ───────────
    _auditCache: Object.create(null),
    _auditLadend: Object.create(null),

    _istForeignServer(company) {
        if (!company) return false;
        try {
            const l = JSON.parse(localStorage.getItem('oyi_companies') || '[]');
            return Array.isArray(l) && l.some((c) => c && c.id === company && c._readonly && c._source === 'server');
        } catch (e) { return false; }
    },

    istServerAudit(company) {
        return !!company && ((this.aktiv(company) && this.fuehrt(company)) || this._istForeignServer(company));
    },

    _mapAuditRow(row) {
        if (!row) return null;
        if (row.aktion === 'browser_audit') {
            let orig = {};
            if (typeof row.details === 'string' && row.details) {
                try { orig = JSON.parse(row.details) || {}; } catch (e) {}
            }
            if ((!orig || !orig.id) && row.neu && typeof row.neu === 'object') orig = row.neu;
            return {
                id: orig.id || ('srv_' + row.seq),
                timestamp: orig.timestamp || row.ts || '',
                _dev: orig._dev || ('server:' + (row.user_id || '')),
                action: orig.action || 'erstellt',
                entityType: orig.entityType || row.art || 'system',
                entityId: orig.entityId || row.entity_id || '',
                oldValues: orig.oldValues || row.alt || null,
                newValues: orig.newValues || row.neu || null,
                details: orig.details || '',
                prevHash: row.prev_hash || orig.prevHash || '',
                checksum: row.hash || orig.checksum || '',
                _clockBack: orig._clockBack || null,
                _serverSeq: row.seq,
                _source: 'server'
            };
        }
        const actionMap = {
            anlegen: 'erstellt', aendern: 'bearbeitet', loeschen: 'loeschung', sperren: 'storniert',
            datenuebernahme: 'import', firma_anlegen: 'erstellt', modus: 'bearbeitet',
            stb_einladung: 'erstellt', stb_zugang_widerrufen: 'loeschung', stb_einladung_widerrufen: 'loeschung'
        };
        const entityMap = {
            sales: 'verkauf', purchases: 'einkauf', expenses: 'ausgabe', rech_dokumente: 'dokument',
            rech_invoices: 'dokument', rech_kunden: 'kunde', rech_produkte: 'produkt',
            eb_belege: 'eigenbeleg', company: 'system', company_members: 'system', settings: 'system'
        };
        const action = actionMap[row.aktion] || row.aktion || 'system';
        const entityType = entityMap[row.art] || row.art || 'system';
        const details = row.details
            || ((entityType !== 'system' ? entityType + ' ' : '') + (row.entity_id || '') + ' (' + action + ')').trim();
        return {
            id: 'srv_' + row.seq,
            timestamp: row.ts || '',
            _dev: 'server:' + (row.user_id || ''),
            action,
            entityType,
            entityId: row.entity_id || '',
            oldValues: row.alt || null,
            newValues: row.neu || null,
            details,
            prevHash: row.prev_hash || '',
            checksum: row.hash || '',
            _clockBack: null,
            _serverSeq: row.seq,
            _source: 'server'
        };
    },

    getAuditLog(company) {
        const c = company && this._auditCache[company];
        return c ? c.mapped : null;
    },

    async auditLesen(company) {
        if (!company || !/^co_[a-z0-9]{1,40}$/.test(String(company))) return { fehler: 400, mapped: [] };
        if (this._auditLadend[company]) return this._auditLadend[company];
        const lauf = (async () => {
            const stand = this._auditCache[company] || { bis: 0, rows: [], mapped: [], gesehen: new Set() };
            let seq = stand.bis || 0;
            for (let runde = 0; runde < 10000; runde++) {
                let r;
                try { r = await this._api({ action: 'audit', company, seq, limit: 1000 }); }
                catch (e) { return { fehler: 0, mapped: stand.mapped }; }
                if (!r || r.status !== 200) return { fehler: (r && r.status) || 500, mapped: stand.mapped };
                const zeilen = (r.json && r.json.rows) || [];
                zeilen.forEach((z) => {
                    if (!z || stand.gesehen.has(z.seq)) return;
                    stand.gesehen.add(z.seq);
                    stand.rows.push(z);
                    stand.mapped.push(this._mapAuditRow(z));
                });
                const neuBis = Number(r.json && r.json.bis);
                if (Number.isInteger(neuBis) && neuBis > seq) seq = neuBis;
                stand.bis = Math.max(stand.bis || 0, seq);
                this._auditCache[company] = stand;
                if (!r.json || !r.json.mehr) break;
            }
            this._auditCache[company] = stand;
            return { ok: true, rows: stand.rows, mapped: stand.mapped };
        })();
        this._auditLadend[company] = lauf;
        try { return await lauf; } finally { delete this._auditLadend[company]; }
    },

    verifyServerAuditChain(company) {
        const c = company && this._auditCache[company];
        const rows = (c && c.rows) || [];
        let broken = 0;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            const hashOk = typeof r.hash === 'string' && /^[0-9a-f]{64}$/.test(r.hash);
            const prevOk = i === 0
                ? (typeof r.prev_hash === 'string' && r.prev_hash.length === 64)
                : r.prev_hash === rows[i - 1].hash;
            if (!hashOk || !prevOk) broken++;
        }
        return { valid: broken === 0, broken, total: rows.length, clockBack: 0, source: 'server' };
    },

    // Outbox + Meta in IndexedDB. Tests ersetzen dieses Objekt durch einen Speicher im RAM.
    _speicher: {
        _db: null,
        _offen() {
            if (this._db) return Promise.resolve(this._db);
            return new Promise((resolve, reject) => {
                const req = indexedDB.open(ServerStore.IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    req.result.createObjectStore('outbox', { keyPath: 'k' });
                    req.result.createObjectStore('meta', { keyPath: 'company' });
                };
                req.onsuccess = () => { this._db = req.result; resolve(this._db); };
                req.onerror = () => reject(req.error);
            });
        },
        async _tx(store, modus, fn) {
            const db = await this._offen();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(store, modus), os = tx.objectStore(store);
                let erg; const r = fn(os); if (r) r.onsuccess = () => { erg = r.result; };
                tx.oncomplete = () => resolve(erg);
                tx.onerror = tx.onabort = () => reject(tx.error);
            });
        },
        async getMeta(company) { const r = await this._tx('meta', 'readonly', (os) => os.get(company)); return r ? r.m : null; },
        putMeta(company, m) { return this._tx('meta', 'readwrite', (os) => { os.put({ company, m }); }); },
        alleOps() { return this._tx('outbox', 'readonly', (os) => os.getAll()).then((l) => l || []); },
        putOps(liste) { return this._tx('outbox', 'readwrite', (os) => { liste.forEach((e) => os.put(e)); }); },
        // Beide nur, wenn inzwischen kein neuerer Stand desselben Datensatzes eingereiht wurde
        ersetzeOps(liste) { return this._wennRev(liste, (os, e) => os.put(e)); },
        loescheOps(liste) { return this._wennRev(liste, (os, e) => os.delete(e.k)); },
        _wennRev(liste, fn) {
            if (!liste.length) return Promise.resolve();
            return this._tx('outbox', 'readwrite', (os) => {
                liste.forEach((e) => { const g = os.get(e.k); g.onsuccess = () => { if (g.result && g.result.rev === e.rev) fn(os, e); }; });
            });
        }
    }
};

if (typeof window !== 'undefined') {
    window.ServerStore = ServerStore;
    // Nach dem Laden der Module, wie CloudSync; ohne eingeschaltete Firma passiert nichts.
    setTimeout(() => { ServerStore.init().catch((e) => console.warn('[ServerStore] init:', e && e.message)); }, 2500);
}
if (typeof module !== 'undefined' && module.exports) module.exports = ServerStore;
