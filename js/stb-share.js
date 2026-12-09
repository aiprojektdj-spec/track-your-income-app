// ============================================================================
// StbShare — Envelope-Key-Freigabe für Steuerberater-Read-Only-Zugriff
// ============================================================================
// PROBLEM: Cloud-Sync ist echtes E2E (js/cloud-sync.js) — der 256-bit-Datenschlüssel
//   liegt nur lokal, der Server sieht nur Chiffrat, und Daten liegen server-seitig
//   unter sync:<ownerId>:<scope>. Ein zweiter Whop-Account (Steuerberater) hat eine
//   ANDERE userId → kann die Daten weder abrufen noch entschlüsseln.
//
// LÖSUNG (Envelope-Key, ECDH P-256):
//   1. Jeder Account erzeugt ein ECDH-Schlüsselpaar. Private-Key bleibt lokal,
//      Public-Key wird server-seitig registriert (kein Geheimnis).
//   2. Einladung: der StB nennt dem Mandanten seinen Freigabe-Code (= seine userId).
//      Der Mandant holt den Public-Key des StB, GLEICHT DESSEN FINGERABDRUCK AB (beide
//      Seiten zeigen denselben 64-Bit-Wert an, Abgleich über einen anderen Kanal — sonst
//      müsste er dem Server blind glauben, s. fingerprint()), verpackt dann seinen
//      Datenschlüssel per ephemeralem ECDH darin (Envelope) und legt ihn als "grant" ab.
//   3. Der StB liest die Grants, entpackt mit seinem Private-Key den Datenschlüssel
//      und kann die (read-only) gepullten Scopes des Mandanten entschlüsseln.
//
// Read-only ist damit ZWEIFACH abgesichert: server-seitig kann der StB-Token nie in
// sync:<ownerId>:<scope> schreiben (nur der Owner-Token), und die UI blendet Schreib-
// Aktionen aus. Der StB hat lesenden Vollzugriff (gewollt — er sieht die Bücher).
//
// STATUS: Phase 1 (dieses File) = reiner Krypto-Kern, node-getestet (test-stb-share.js).
//   Phase 2 = Server-Endpoints in api/sync.js (register_pubkey/get_pubkey/grant/
//   list_grants/revoke + pull mit owner-Param & Grant-Check). Phase 3 = UI
//   (Einladungs-Dialog beim Owner, Freigabe-Code beim StB, Read-Only-Modus + zentrale
//   Schreib-Sperre). Siehe plan/spec-offline-grace-stb-readonly.md.
// ============================================================================
var StbShare = (function () {
    'use strict';

    // WebCrypto in Browser UND Node (Node ≥18: globalThis.crypto; Fallback require)
    var _wc = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto
            : (typeof require !== 'undefined' ? require('crypto').webcrypto : null);
    var subtle = _wc ? _wc.subtle : null;

    var EC = { name: 'ECDH', namedCurve: 'P-256' };

    // ── Base64 (chunked) ──────────────────────────────────────────────────────
    function _b64(bytes) {
        var s = '', CH = 0x8000;
        for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
        return btoa(s);
    }
    function _unb64(str) {
        var bin = atob(str), b = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
        return b;
    }

    // ── Schlüsselpaar erzeugen → { pub, priv } als JWK ────────────────────────
    async function genKeyPair() {
        var kp = await subtle.generateKey(EC, true, ['deriveBits']);
        return {
            pub:  await subtle.exportKey('jwk', kp.publicKey),
            priv: await subtle.exportKey('jwk', kp.privateKey)
        };
    }

    // ── Envelope-Version ──────────────────────────────────────────────────────
    // v2 (seit 2026-08-10): der rohe ECDH-Output geht durch HKDF-SHA-256, bevor er
    //   AES-GCM-Schlüssel wird. Grund: deriveBits liefert die x-Koordinate des gemeinsamen
    //   Punkts — 256 Bit, aber nicht gleichverteilt. Für P-256 + AES-GCM ist kein praktischer
    //   Angriff bekannt, HKDF ist hier Lehrbuch-Härtung, kein Loch-Schluss. Der info-String
    //   bindet den Schlüssel zusätzlich an genau diesen Verwendungszweck.
    // v1 (fehlendes `v`-Feld): rohe deriveBits direkt als AES-Schlüssel. Wird beim ENTPACKEN
    //   weiter unterstützt, damit bestehende Freigaben nicht brechen; neu erzeugt wird nur v2.
    //   Ein Grant wird beim Einladen neu verpackt, alte Envelopes verschwinden also von selbst.
    var ENV_V = 2;
    var HKDF_INFO = new TextEncoder().encode('stackr-stb-envelope|v2');
    var HKDF_SALT = new TextEncoder().encode('stackr-stb-ecdh-salt');

    // ── Gemeinsamen AES-GCM-Schlüssel aus eigenem Private + fremdem Public ─────
    // priv darf ein JWK-Objekt (Alt-Installationen, Ephemeral-Keys, Node-Tests) ODER
    // bereits ein importierter (ggf. nicht-extrahierbarer) CryptoKey sein — s. _ensureKeys.
    async function _sharedKey(priv, pubJwk, version) {
        var privKey = (priv && typeof priv === 'object' && priv.type === 'private')
            ? priv
            : await subtle.importKey('jwk', priv, EC, false, ['deriveBits']);
        var pub  = await subtle.importKey('jwk', pubJwk,  EC, false, []);
        var bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, privKey, 256);
        if ((version || 1) < 2) {
            return subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
        }
        var ikm = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
        return subtle.deriveKey(
            { name: 'HKDF', hash: 'SHA-256', salt: HKDF_SALT, info: HKDF_INFO },
            ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }

    // ── Datenschlüssel (32 Byte) für einen Empfänger-Public-Key verpacken ─────
    // Ephemerales ECDH → forward secrecy: jeder Envelope nutzt ein frisches Paar.
    async function wrapKey(dataKeyBytes, granteePubJwk) {
        var eph     = await subtle.generateKey(EC, true, ['deriveBits']);
        var ephPub  = await subtle.exportKey('jwk', eph.publicKey);
        var ephPriv = await subtle.exportKey('jwk', eph.privateKey);
        var aes     = await _sharedKey(ephPriv, granteePubJwk, ENV_V);
        var iv      = _wc.getRandomValues(new Uint8Array(12));
        var ct      = await subtle.encrypt({ name: 'AES-GCM', iv: iv }, aes, dataKeyBytes);
        return { v: ENV_V, ephPub: ephPub, iv: _b64(iv), ct: _b64(new Uint8Array(ct)) };
    }

    // ── Envelope mit eigenem Private-Key entpacken → Datenschlüssel (32 Byte) ──
    // Version kommt aus dem Envelope; fehlt sie, ist es ein v1-Envelope von vor dem
    // HKDF-Wechsel. Kein Downgrade-Risiko: der Angreifer müsste den ECDH-Shared-Secret
    // ohnehin kennen, um überhaupt eine der beiden Ableitungen zu treffen.
    async function unwrapKey(envelope, granteePrivJwk) {
        var aes = await _sharedKey(granteePrivJwk, envelope.ephPub, envelope.v || 1);
        var pt  = await subtle.decrypt({ name: 'AES-GCM', iv: _unb64(envelope.iv) }, aes, _unb64(envelope.ct));
        return new Uint8Array(pt);
    }

    // ── Fingerabdruck eines Public Keys (Fund 4, Delta-Audit 2026-08-10) ──────
    // Der Mandant holt den Public Key des Steuerberaters vom eigenen Server und verpackt
    // seinen Datenschlüssel sofort damit. Ohne Abgleich außerhalb des Servers könnte ein
    // bösartiger oder kompromittierter Betreiber seinen EIGENEN Public Key ausliefern, den
    // Envelope entschlüsseln und den Datenschlüssel des Mandanten mitlesen — die E2E-Zusage
    // fällt für diesen Pfad (nicht für den normalen Selbst-Sync, dort verlässt der Schlüssel
    // das Gerät nie). Gegenmittel: beide Seiten zeigen denselben kurzen Fingerabdruck an,
    // der Mandant vergleicht ihn über einen anderen Kanal (Telefon) mit dem Steuerberater.
    //
    // Gehasht wird der rohe EC-Punkt (65 Byte, unkomprimiert), NICHT das JWK-JSON — sonst
    // hinge der Fingerabdruck an Feldreihenfolge und optionalen JWK-Feldern und wäre zwischen
    // zwei Browsern nicht zwingend gleich.
    //
    // 64 Bit (16 Hex, vier Vierergruppen), nicht die anfangs geplanten 32 Bit: der Angreifer ist
    // hier per Annahme der Betreiber, und der kann offline P-256-Paare erzeugen, bis eines den
    // angezeigten Fingerabdruck trifft. Bei 32 Bit sind das ~4 Mrd. Versuche — auf einem Kern
    // etwa ein Tag, parallel deutlich weniger. 64 Bit macht das aussichtslos und bleibt
    // vorlesbar ("A3F2 – 9C41 – 7B08 – D5E6").
    async function fingerprint(pubJwk) {
        if (!pubJwk) return '';
        var key = await subtle.importKey('jwk', pubJwk, EC, true, []);
        var raw = await subtle.exportKey('raw', key);
        var dig = new Uint8Array(await subtle.digest('SHA-256', raw));
        var hex = '';
        for (var i = 0; i < 8; i++) hex += ('0' + dig[i].toString(16)).slice(-2);
        hex = hex.toUpperCase();
        return hex.slice(0, 4) + '-' + hex.slice(4, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16);
    }

    // ========================================================================
    // Client-Flows (Browser) — Schlüsselverwaltung, Einladung, Mandantenansicht
    // ========================================================================
    var LS_PRIV = 'oyi_stb_privkey', LS_PUB = 'oyi_stb_pubkey', LS_CLIENT = 'oyi_stb_active_client';

    function _uid()   { try { var u = JSON.parse(localStorage.getItem('whop_user') || '{}'); return u.id || u.sub || ''; } catch (e) { return ''; } }
    function _token() { try { return localStorage.getItem('whop_access_token') || ''; } catch (e) { return ''; } }
    function _toast(m, t, d) { if (typeof Utils !== 'undefined' && Utils.showToast) Utils.showToast(m, t || 'info', d); else console.debug('[StbShare]', m); }
    function _esc(s) { return (typeof Utils !== 'undefined' && Utils.escapeHtml) ? Utils.escapeHtml(String(s)) : String(s); }

    // Wie CloudSync._api: Token erneuern, bei 401 einmal erneuern und wiederholen.
    async function _api(body) {
        var auth = (typeof AuthUI !== 'undefined') ? AuthUI : null;
        var tok  = (auth && auth.validToken && await auth.validToken()) || _token();
        var send = function (t) {
            return fetch('/api/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + t },
                body: JSON.stringify(body)
            });
        };
        var res = await send(tok);
        if (res.status === 401 && auth && auth.refreshToken) {
            var frisch = await auth.refreshToken();
            if (frisch) res = await send(frisch);
        }
        var json = {}; try { json = await res.json(); } catch (e) {}
        return { status: res.status, json: json };
    }

    async function _dataApi(body) {
        var auth = (typeof AuthUI !== 'undefined') ? AuthUI : null;
        var tok  = (auth && auth.validToken && await auth.validToken()) || _token();
        var send = function (t) {
            return fetch('/api/data', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + t },
                body: JSON.stringify(body)
            });
        };
        var res = await send(tok);
        if (res.status === 401 && auth && auth.refreshToken) {
            var frisch = await auth.refreshToken();
            if (frisch) res = await send(frisch);
        }
        var json = {}; try { json = await res.json(); } catch (e) {}
        return { status: res.status, json: json };
    }

    function _activeCompanyId() {
        return (typeof Store !== 'undefined' && Store._companyId) || localStorage.getItem('oyi_active_company') || '';
    }
    function _isServerCompany() {
        var id = _activeCompanyId();
        return !!(id && typeof ServerStore !== 'undefined' && (ServerStore.fuehrt(id) || ServerStore.aktiv(id)));
    }

    // ── IndexedDB (nur für den nicht-extrahierbaren eigenen Private-Key) ──────
    var STBKEY_DB = 'oyi_stbkeys', STBKEY_STORE = 'keys';
    function _idbOpen() {
        return new Promise(function (resolve, reject) {
            var req = indexedDB.open(STBKEY_DB, 1);
            req.onupgradeneeded = function (e) { e.target.result.createObjectStore(STBKEY_STORE); };
            req.onsuccess = function (e) { resolve(e.target.result); };
            req.onerror   = function () { reject(req.error); };
        });
    }
    function _idbGet(key) {
        return _idbOpen().then(function (db) { return new Promise(function (resolve, reject) {
            var req = db.transaction(STBKEY_STORE, 'readonly').objectStore(STBKEY_STORE).get(key);
            req.onsuccess = function () { resolve(req.result); };
            req.onerror   = function () { reject(req.error); };
        }); });
    }
    function _idbPut(key, value) {
        return _idbOpen().then(function (db) { return new Promise(function (resolve, reject) {
            var tx = db.transaction(STBKEY_STORE, 'readwrite');
            tx.objectStore(STBKEY_STORE).put(value, key);
            tx.oncomplete = function () { resolve(); };
            tx.onerror    = function () { reject(tx.error); };
        }); });
    }

    // Eigenes ECDH-Schlüsselpaar (einmalig erzeugt, lokal gehalten).
    // Neue Accounts: Private-Key wird NICHT extrahierbar erzeugt und nur als CryptoKey-
    // Objekt in IndexedDB gehalten (kein Klartext-Export mehr möglich, auch nicht per
    // XSS/DevTools-Zugriff auf localStorage). Alt-Installationen mit bereits vorhandenem
    // JWK-Private-Key in localStorage bleiben unverändert, damit bestehende StB-Freigaben
    // (an den ALTEN Public-Key verpackt) gültig bleiben — ein Schlüsselwechsel würde sie brechen.
    async function _ensureKeys() {
        if (localStorage.getItem(LS_PRIV) && localStorage.getItem(LS_PUB)) return;
        if (localStorage.getItem(LS_PUB)) {
            var existing = await _idbGet('priv').catch(function () { return null; });
            if (existing) return;
        }
        var kp     = await subtle.generateKey(EC, false, ['deriveBits']); // private: nicht extrahierbar
        var pubJwk = await subtle.exportKey('jwk', kp.publicKey);
        await _idbPut('priv', kp.privateKey);
        localStorage.setItem(LS_PUB, JSON.stringify(pubJwk));
    }
    // Liefert den eigenen Private-Key zum Entpacken: JWK (Alt-Installation) oder
    // CryptoKey (neue, gehärtete Installation) — beides von _sharedKey() akzeptiert.
    async function _ownPrivKey() {
        var legacy = localStorage.getItem(LS_PRIV);
        if (legacy) { try { return JSON.parse(legacy); } catch (e) { return null; } }
        return await _idbGet('priv').catch(function () { return null; });
    }
    function _pubJwk()  { try { return JSON.parse(localStorage.getItem(LS_PUB)  || 'null'); } catch (e) { return null; } }

    // Beim Login aufrufen: Schlüsselpaar sicherstellen + Public-Key registrieren
    async function registerPubkey() {
        if (!_token() || !_uid()) return;
        try { await _ensureKeys(); await _api({ action: 'register_pubkey', pub: _pubJwk() }); }
        catch (e) { console.warn('[StbShare] registerPubkey:', e && e.message); }
    }

    // ── Read-Only-Zustand (aktive Firma ist eine Mandanten-Firma) ─────────────
    function _companies() { try { return JSON.parse(localStorage.getItem('oyi_companies') || '[]'); } catch (e) { return []; } }
    function isReadonly() {
        var active = localStorage.getItem('oyi_active_company'); if (!active) return false;
        var c = _companies().filter(function (x) { return x && x.id === active; })[0];
        return !!(c && c._readonly);
    }
    // Schreib-Aktionen im Read-Only-Modus blocken (zentraler Chokepoint in js/actions.js).
    // Server erzwingt read-only bereits hart; das hier ist die UX-Sperre.
    // `mark` und `switch` sind am 2026-09-09 dazugekommen. Beide decken einen belegten
    // Schreibvorgang ab, der bis dahin durchrutschte (01-AUFGABEN.md 1.7):
    //   uva-mark             -> Store.saveUstPeriode + Store.setDifferenzVortrag
    //                           (markiert eine USt-Voranmeldung als eingereicht)
    //   app-ust-switch-regel -> Store.saveSettings({ustMode:'regel'})
    // Ausgezaehlt, damit nichts Unbeteiligtes mitgesperrt wird: `mark` trifft repo-weit NUR
    // uva-mark; `switch` trifft ausserdem co-switch, den Firmenwechsel — der steht deshalb
    // in ALLOW_SET, sonst kaeme der Berater aus der Mandantenansicht nicht mehr heraus.
    // `pick` waere der naechste Kandidat gewesen und ist bewusst NICHT drin: app-pick-ust und
    // lg-pick-swatch fassen nur das DOM an, gesperrt wuerden sie ohne Not.
    var WRITE_RE  = /(^|-)(save|add|new|create|edit|update|delete|del|remove|storno|cancel|import|submit|confirm|apply|pay|book|buchen|anlegen|speichern|loeschen|erstellen|aendern|finish|enable|disable|generate|send|upload|mark|switch)(-|$)/i;
    // stb-cancel-invite steht hier, weil WRITE_RE auf "cancel" anspringt — ein Abbrechen ist
    // aber nie ein Schreibvorgang, und ein nicht klickbarer Abbrechen-Button ist eine Sackgasse.
    // co-switch steht hier, weil WRITE_RE seit 2026-09-09 auf "switch" anspringt — der
    // Firmenwechsel ist aber der EINZIGE Weg aus der Mandantenansicht zurueck zu den eigenen
    // Daten. Ihn zu sperren hiesse, den Berater einzusperren. Er schreibt auch nichts an den
    // Mandantendaten: CompanyManager.switchTo() setzt die aktive Firma um.
    var ALLOW_SET = { 'stb-exit': 1, 'close-modal': 1, 'navigate': 1, 'reload': 1, 'stop': 1, 'goto': 1, 'print-page': 1, 'stb-cancel-invite': 1, 'co-switch': 1 };
    // Gegenstueck zu ALLOW_SET: Namen, die belegt schreiben, aber kein Verb aus WRITE_RE tragen.
    // Warum nicht einfach das Verb ergaenzen — die Frage stellt sich bei jedem Eintrag hier:
    //   app-ust-dismiss -> App._ustDismissThreshold() -> Store.set(warnKey, '1')
    //     `dismiss` in WRITE_RE aufzunehmen waere falsch. Das Verb trifft repo-weit auch
    //     app-dismiss-backup-banner, und der schreibt nur eine UI-Vorliebe per localStorage,
    //     keine Mandantendaten — der Berater koennte dann ein Banner nicht mehr wegklicken.
    //     Dieselbe Ueberlegung wie bei `pick` (s. o.), nur mit umgekehrtem Ausgang: dort war
    //     der Treffer harmlos und das Verb blieb draussen, hier ist EIN Name schreibend und
    //     bekommt einen Einzeleintrag, statt ein Verb mit Kollateralschaden einzufuehren.
    // Gefunden am 2026-09-13 beim Durchsehen der 114 ungesperrten Namen (01-AUFGABEN.md 1.7).
    var BLOCK_SET = { 'app-ust-dismiss': 1 };
    function blocks(name) { return isReadonly() && !ALLOW_SET[name] && (!!BLOCK_SET[name] || WRITE_RE.test(name)); }

    // ── UI: eigener Freigabe-Code ─────────────────────────────────────────────
    function _noApp() { if (typeof App === 'undefined' || !App.showModal) { _toast('Bitte im Haupt-Dashboard öffnen.', 'info'); return true; } return false; }
    async function showCode() {
        if (_noApp()) return;
        var code = _uid();
        if (!code) { _toast('Bitte zuerst mit Whop anmelden.', 'warning'); return; }
        // Eigener Fingerabdruck: der Mandant sieht beim Einladen denselben Wert und vergleicht
        // ihn mit dem, was hier steht (s. fingerprint()). Stimmt er nicht, hat nicht dieser
        // Steuerberater den Schlüssel geliefert, sondern jemand dazwischen.
        var fp = '';
        try { await _ensureKeys(); fp = await fingerprint(_pubJwk()); } catch (e) { console.warn('[StbShare] fingerprint', e && e.message); }
        var body =
          '<div style="display:flex;flex-direction:column;gap:14px;">' +
            '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Gib diesen <strong>Freigabe-Code</strong> deinem Mandanten. Er trägt ihn bei „Steuerberater einladen" ein und gibt dir damit <strong>Nur-Lese-Zugriff</strong> auf seine Daten.</div>' +
            '<div style="font-family:monospace;font-size:15px;word-break:break-all;background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px;padding:14px;text-align:center;">' + _esc(code) + '</div>' +
            '<button class="btn btn-outline" data-action="stb-copy-code" data-args="' + _esc(JSON.stringify([code])).replace(/"/g, '&quot;') + '" style="width:100%;">Code kopieren</button>' +
            (fp ?
            '<div style="border-top:1px solid var(--border);padding-top:14px;">' +
              '<div style="font-size:12px;color:var(--text-secondary);line-height:1.5;margin-bottom:8px;">Dein <strong>Schlüssel-Fingerabdruck</strong>. Dein Mandant sieht denselben Wert, bevor er die Freigabe bestätigt — lies ihn ihm am Telefon vor. Weichen die Werte ab, brich die Freigabe ab.</div>' +
              '<div style="font-family:monospace;font-size:17px;letter-spacing:1px;text-align:center;background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px;padding:12px;">' + _esc(fp) + '</div>' +
            '</div>' : '') +
          '</div>';
        App.showModal('Mein Steuerberater-Freigabe-Code', body, '');
    }
    function copyCode(code) {
        try { navigator.clipboard.writeText(code); _toast('Code kopiert', 'success'); }
        catch (e) { _toast('Kopieren nicht möglich.', 'warning'); }
    }

    // ── UI: Steuerberater einladen (Owner) ────────────────────────────────────
    function inviteFlow() {
        if (_noApp()) return;
        if (_isServerCompany()) {
            var bodySrv =
              '<div style="display:flex;flex-direction:column;gap:14px;">' +
                '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Erzeuge einen einmaligen <strong>Einladungscode</strong> für deinen Steuerberater. Er löst den Code in Stackr ein und erhält damit <strong>Nur-Lese-Zugriff</strong> auf diese Firma. Du kannst den Zugriff jederzeit entziehen.</div>' +
                '<button class="btn btn-primary" data-action="stb-create-invite" style="width:100%;">Einladungscode erzeugen (72 Std. gültig)</button>' +
                '<div id="stbServerInviteResult"></div>' +
              '</div>';
            App.showModal('Steuerberater einladen', bodySrv, '');
            return;
        }
        // Nur die Existenz prüfen (CloudSync.hasKey ist synchron) — die Rohbytes liegen seit
        // Fund R5 in IndexedDB und wären nur asynchron zu holen. Für einen Vorab-Check ist das
        // unnötig; gebraucht werden sie erst in _confirmInvite.
        var csReady = (typeof CloudSync !== 'undefined') &&
                      (CloudSync.hasKey ? CloudSync.hasKey() : !!(CloudSync.keyBytes && CloudSync.keyBytes()));
        if (!csReady) {
            _toast('Aktiviere zuerst Cloud-Sync — nur dann liegen deine Daten (verschlüsselt) bereit, damit dein Steuerberater sie sehen kann.', 'warning', 6000);
            return;
        }
        var body =
          '<div style="display:flex;flex-direction:column;gap:14px;">' +
            '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Dein Steuerberater meldet sich einmal in Stackr an und nennt dir seinen <strong>Freigabe-Code</strong>. Trage ihn hier ein — er bekommt dann <strong>Nur-Lese-Zugriff</strong> auf deine Buchhaltung. Du kannst den Zugriff jederzeit entziehen.</div>' +
            '<input type="text" id="stbInviteCode" class="form-input" placeholder="Freigabe-Code des Steuerberaters" autocomplete="off" style="font-family:monospace;">' +
            '<button class="btn btn-primary" data-action="stb-do-invite" style="width:100%;">Zugriff freigeben</button>' +
          '</div>';
        App.showModal('Steuerberater einladen', body, '');
    }

    async function _createServerInvite() {
        var cid = _activeCompanyId();
        if (!cid) return;
        try {
            var r = await _dataApi({ action: 'stb_einladen', company: cid, ttl_stunden: 72 });
            if (r.status !== 200 || !r.json.code) {
                _toast('Einladung fehlgeschlagen (' + r.status + ').', 'error');
                return;
            }
            var box = document.getElementById('stbServerInviteResult');
            var bis = r.json.gueltig_bis ? new Date(r.json.gueltig_bis).toLocaleString('de-DE') : '';
            if (box) {
                box.innerHTML =
                  '<div style="border-top:1px solid var(--border);padding-top:12px;display:flex;flex-direction:column;gap:10px;">' +
                    '<div style="font-family:monospace;font-size:18px;letter-spacing:1.5px;text-align:center;background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px;padding:12px;">' + _esc(r.json.code) + '</div>' +
                    (bis ? '<div style="font-size:12px;color:var(--text-muted);text-align:center;">Einmalig einlösbar bis ' + _esc(bis) + '</div>' : '') +
                    '<button class="btn btn-outline" data-action="stb-copy-code" data-args="' + _esc(JSON.stringify([r.json.code])).replace(/"/g, '&quot;') + '" style="width:100%;">Code kopieren</button>' +
                  '</div>';
            }
            _toast('Einladungscode erzeugt.', 'success');
        } catch (e) { console.error('[StbShare] createServerInvite', e); _toast('Einladung fehlgeschlagen.', 'error'); }
    }
    // Zwischenspeicher für den geprüften Schritt: der vom Server geholte Public Key wird
    // NICHT sofort benutzt, sondern erst nach dem Fingerabdruck-Abgleich (Fund 4). Absichtlich
    // nur im Modul-Speicher — nichts davon soll einen Reload überleben.
    var _pending = null;

    async function _doInvite() {
        var el = document.getElementById('stbInviteCode');
        var code = (el ? el.value : '').trim();
        if (!code) { _toast('Bitte den Freigabe-Code eingeben.', 'warning'); return; }
        if (code === _uid()) { _toast('Das ist dein eigener Code.', 'warning'); return; }
        var kb = await CloudSync.keyBytes();
        if (!kb) { _toast('Cloud-Sync nicht aktiv.', 'warning'); return; }
        try {
            var pk = await _api({ action: 'get_pubkey', granteeId: code });
            if (pk.status === 404) { _toast('Kein Steuerberater mit diesem Code gefunden — er muss sich zuerst einmal in Stackr anmelden.', 'error', 6000); return; }
            if (pk.status !== 200 || !pk.json.pubkey) { _toast('Abruf fehlgeschlagen (' + pk.status + ').', 'error'); return; }
            var fp = await fingerprint(pk.json.pubkey.pub);
            if (!fp) { _toast('Schlüssel des Steuerberaters ist unbrauchbar — bitte er soll sich neu anmelden.', 'error', 6000); return; }
            _pending = { code: code, pub: pk.json.pubkey.pub, fp: fp };
            _showFingerprintCheck(code, fp);
        } catch (e) { console.error('[StbShare] invite', e); _toast('Freigabe fehlgeschlagen.', 'error'); }
    }

    // Zwischenschritt: Fingerabdruck-Abgleich. Ohne ihn müsste der Mandant dem Server blind
    // glauben, dass der ausgelieferte Public Key wirklich seinem Steuerberater gehört.
    function _showFingerprintCheck(code, fp) {
        var body =
          '<div style="display:flex;flex-direction:column;gap:14px;">' +
            '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Vergleiche diesen <strong>Fingerabdruck</strong> mit dem, den dein Steuerberater bei „Mein Freigabe-Code" sieht — am besten am Telefon. Er bestätigt, dass der Schlüssel wirklich von ihm kommt und nicht unterwegs ausgetauscht wurde.</div>' +
            '<div style="font-family:monospace;font-size:20px;letter-spacing:2px;text-align:center;background:var(--bg-secondary);border:1px solid var(--border);border-radius:8px;padding:16px;">' + _esc(fp) + '</div>' +
            '<div style="font-size:12px;color:var(--text-muted);line-height:1.5;">Freigabe-Code: <span style="font-family:monospace;">' + _esc(code) + '</span></div>' +
            '<div style="background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.35);border-radius:8px;padding:11px;font-size:12px;line-height:1.5;">' +
              'Stimmen die Werte <strong>nicht</strong> überein, brich hier ab. Bestätige nur, was du tatsächlich verglichen hast — mit der Freigabe gibst du deinen Schlüssel weiter.' +
            '</div>' +
            '<div style="display:flex;gap:10px;">' +
              '<button class="btn btn-outline" data-action="stb-cancel-invite" style="flex:1;">Abbrechen</button>' +
              '<button class="btn btn-primary" data-action="stb-confirm-invite" style="flex:1;">Stimmt überein — freigeben</button>' +
            '</div>' +
          '</div>';
        App.showModal('Fingerabdruck prüfen', body, '');
    }

    async function _confirmInvite() {
        var p = _pending;
        if (!p) { _toast('Freigabe abgelaufen — bitte erneut starten.', 'warning'); return; }
        var kb = (typeof CloudSync !== 'undefined' && CloudSync.keyBytes) ? await CloudSync.keyBytes() : null;
        if (!kb) { _toast('Cloud-Sync nicht aktiv.', 'warning'); return; }
        try {
            // Gegen den bestätigten Fingerabdruck verpacken, nicht gegen einen zweiten Abruf:
            // ein erneutes get_pubkey könnte einen anderen Schlüssel liefern als den geprüften.
            var env = await wrapKey(kb, p.pub);
            var g = await _api({ action: 'grant', granteeId: p.code, envelope: env });
            // Server-Deckel seit 2026-08-11 (api/sync.js, Fund R2/R4) — beide Fälle brauchen eine
            // Erklärung, nicht nur eine Statusnummer.
            if (g.status === 409 && g.json && g.json.error === 'grant_limit') {
                _toast('Du hast bereits ' + (g.json.maxGrants || 'zu viele') + ' Steuerberater freigegeben. ' +
                       'Entziehe zuerst eine Freigabe unter „Freigaben verwalten".', 'warning', 8000);
                return;
            }
            if (g.status === 404) {
                _toast('Der Steuerberater hat sich seit der Anmeldung nicht mehr gemeldet — er muss sich einmal neu in Stackr einloggen, damit sein Schlüssel hinterlegt wird.', 'error', 7000);
                return;
            }
            if (g.status !== 200) { _toast('Freigabe fehlgeschlagen (' + g.status + ').', 'error'); return; }
            _pending = null;
            App.closeModal();
            _toast('Steuerberater eingeladen — er sieht deine Daten jetzt read-only.', 'success', 5000);
        } catch (e) { console.error('[StbShare] confirmInvite', e); _toast('Freigabe fehlgeschlagen.', 'error'); }
    }

    function _cancelInvite() {
        _pending = null;
        App.closeModal();
        _toast('Freigabe abgebrochen — es wurde nichts weitergegeben.', 'info');
    }

    // Reiner Grant-Abruf ohne UI (Unterschied zu clientsFlow, das direkt ein Modal öffnet) —
    // fürs Login-Gate: ein StB ohne eigenes Abo braucht nur die Info "hat er Grants ja/nein".
    async function checkGrants() {
        var out = [];
        try {
            var r = await _api({ action: 'list_grants' });
            if (r.status === 200 && Array.isArray(r.json.grants)) out = out.concat(r.json.grants);
        } catch (e) {}
        try {
            var d = await _dataApi({ action: 'pull' });
            if (d.status === 200 && Array.isArray(d.json.firmen)) {
                d.json.firmen.forEach(function (f) {
                    if (f && f.rolle === 'stb_lesen') out.push(f);
                });
            }
        } catch (e) {}
        _zugangNurAlsStb = out;
        return out;
    }

    var _serverClientsCache = {};

    // Steuerberater ohne eigenes Abo: das Gate laesst ihn nur wegen seiner Mandanten herein
    // (checkGrants). Er hat keine eigene Firma, darf also nicht in den Einrichtungs-Assistenten,
    // sondern gleich zu seinem Mandanten; bei mehreren in die Mandantenliste (2026-12-07).
    var _zugangNurAlsStb = null;
    function mandantenStattOnboarding() {
        var z = _zugangNurAlsStb;
        if (!z || !z.length) return false;
        // Schon im Mandanten und trotzdem hier: Liste zeigen statt erneut laden (kein Reload-Kreis)
        if (localStorage.getItem(LS_CLIENT)) { clientsFlow(); return true; }
        if (z.length === 1 && z[0].rolle === 'stb_lesen' && z[0].id) {
            _serverClientsCache[z[0].id] = z[0];
            enterServerClient(z[0].id);
        } else if (z.length === 1 && z[0].ownerId) {
            enterClient(z[0].ownerId);
        } else {
            clientsFlow();
        }
        return true;
    }

    // ── UI: Mandanten (StB-Seite) ─────────────────────────────────────────────
    async function clientsFlow() {
        if (_noApp()) return;
        var srvFirmen = [], grants = [];
        try {
            var d = await _dataApi({ action: 'pull' });
            if (d.status === 200 && Array.isArray(d.json.firmen)) {
                srvFirmen = d.json.firmen.filter(function (f) { return f && f.rolle === 'stb_lesen'; });
            }
        } catch (e) {}
        try {
            var r = await _api({ action: 'list_grants' });
            if (r.status === 200 && Array.isArray(r.json.grants)) grants = r.json.grants;
        } catch (e) {}
        _serverClientsCache = {};
        srvFirmen.forEach(function (f) { _serverClientsCache[f.id] = f; });

        var inClient = localStorage.getItem(LS_CLIENT);
        var srvRows = srvFirmen.map(function (f) {
            return '<button class="btn btn-outline" data-action="stb-enter-server" data-args="' + _esc(JSON.stringify([f.id])).replace(/"/g, '&quot;') + '" style="width:100%;text-align:left;">' + _esc(f.name || f.id) + ' <span style="font-size:11px;color:var(--text-muted);">(Server)</span></button>';
        }).join('');
        var grantRows = grants.map(function (g) {
            return '<button class="btn btn-outline" data-action="stb-enter" data-args="' + _esc(JSON.stringify([g.ownerId])).replace(/"/g, '&quot;') + '" style="width:100%;text-align:left;">' + _esc(g.ownerName || g.ownerId) + '</button>';
        }).join('');
        var hasAny = srvFirmen.length > 0 || grants.length > 0;
        var body =
          '<div style="display:flex;flex-direction:column;gap:12px;">' +
            (hasAny
              ? '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Wähle einen Mandanten, um seine Buchhaltung <strong>read-only</strong> zu öffnen.</div>' + srvRows + grantRows
              : '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;">Dir wurde noch kein Mandant freigegeben. Löse einen Einladungscode ein oder gib deinem Mandanten deinen Freigabe-Code.</div>') +
            '<div style="border-top:1px solid var(--border);padding-top:12px;display:flex;flex-direction:column;gap:8px;">' +
              '<div style="font-size:12px;color:var(--text-secondary);">Einladungscode vom Mandanten einlösen:</div>' +
              '<div style="display:flex;gap:8px;">' +
                '<input type="text" id="stbRedeemCode" class="form-input" placeholder="STB-XXXXXXXXXXXXXXXX" autocomplete="off" style="font-family:monospace;flex:1;">' +
                '<button class="btn btn-primary" data-action="stb-redeem" style="white-space:nowrap;">Einlösen</button>' +
              '</div>' +
            '</div>' +
            (inClient ? '<button class="btn" data-action="stb-exit" style="width:100%;background:rgba(239,68,68,.1);color:var(--danger);border:1px solid rgba(239,68,68,.3);">Zurück zu meinen eigenen Daten</button>' : '') +
          '</div>';
        App.showModal('Mandanten (Steuerberater)', body, '');
    }

    async function _redeemCode() {
        var el = document.getElementById('stbRedeemCode');
        var code = (el ? el.value : '').trim().toUpperCase();
        // Auf dem Kaufbildschirm liegen Toasts hinter dem Overlay, dort steht die Meldung im Feld
        var gate = document.getElementById('stbRedeemStatus');
        var melde = function (m, t) { if (gate) gate.textContent = m; else _toast(m, t); };
        if (!/^STB-[0-9A-F]{16}$/.test(code)) {
            melde('Bitte gültigen Code im Format STB- plus 16 Zeichen eingeben.', 'warning');
            return;
        }
        try {
            var r = await _dataApi({ action: 'stb_einloesen', code: code });
            if (r.status !== 200) { melde('Einlösen fehlgeschlagen (' + r.status + ').', 'error'); return; }
            if (r.json.status === 'ungueltig') { melde('Einladungscode nicht gefunden.', 'error'); return; }
            if (r.json.status === 'abgelaufen') { melde('Einladungscode ist abgelaufen, widerrufen oder bereits eingelöst.', 'warning'); return; }
            if (r.json.status === 'eigene_firma') { melde('Das ist der Code für deine eigene Firma. Gib ihn deinem Steuerberater.', 'warning'); return; }
            if (gate) { location.reload(); return; }   // das Gate prueft neu und laesst ihn herein
            _toast('Zugang zu „' + (r.json.name || r.json.company_id) + '“ aktiviert.', 'success');
            clientsFlow();
        } catch (e) { console.error('[StbShare] redeemCode', e); melde('Einlösen fehlgeschlagen.', 'error'); }
    }

    async function enterServerClient(companyId) {
        try {
            if (typeof ServerStore === 'undefined' || !ServerStore.foreignLoad) {
                _toast('ServerStore nicht verfügbar.', 'error');
                return;
            }
            var co = _serverClientsCache[companyId] || { id: companyId, name: companyId };
            _toast('Lade Mandantendaten…', 'info');
            var safeCo = await ServerStore.foreignLoad(co);
            localStorage.setItem(LS_CLIENT, 'server:' + safeCo.id);
            localStorage.setItem('oyi_active_company', safeCo.id);
            location.reload();
        } catch (e) {
            console.error('[StbShare] enterServerClient', e);
            _toast('Mandantenansicht fehlgeschlagen: ' + (typeof Utils !== 'undefined' ? Utils.errorText(e, 'Bitte erneut versuchen.') : 'Bitte erneut versuchen.'), 'error', 6000);
        }
    }
    async function enterClient(ownerId) {
        try {
            var r = await _api({ action: 'list_grants' });
            var g = (r.json.grants || []).filter(function (x) { return x.ownerId === ownerId; })[0];
            if (!g) { _toast('Freigabe nicht gefunden.', 'error'); return; }
            var priv = await _ownPrivKey();
            if (!priv) { _toast('Kein lokaler Schlüssel — bitte neu anmelden.', 'error'); return; }
            var kb = await unwrapKey(g.envelope, priv);
            _toast('Lade Mandantendaten…', 'info');
            var cos = await CloudSync.foreignLoad(ownerId, new Uint8Array(kb));
            if (!cos.length) { _toast('Keine Daten dieses Mandanten gefunden.', 'warning'); return; }
            localStorage.setItem(LS_CLIENT, ownerId);
            localStorage.setItem('oyi_active_company', cos[0].id);
            location.reload();
        } catch (e) { console.error('[StbShare] enterClient', e); _toast('Mandantenansicht fehlgeschlagen: ' + (typeof Utils !== 'undefined' ? Utils.errorText(e, 'Bitte erneut versuchen.') : 'Bitte erneut versuchen.'), 'error', 6000); }
    }
    function exitClient() {
        try { if (typeof CloudSync !== 'undefined' && CloudSync.foreignUnload) CloudSync.foreignUnload(); } catch (e) {}
        try { if (typeof ServerStore !== 'undefined' && ServerStore.foreignUnload) ServerStore.foreignUnload(); } catch (e) {}
        localStorage.removeItem(LS_CLIENT);
        var own = _companies().filter(function (c) { return c && !c._readonly; })[0];
        if (own) localStorage.setItem('oyi_active_company', own.id); else localStorage.removeItem('oyi_active_company');
        location.reload();
    }

    // ── UI: erteilte Freigaben verwalten (Owner entzieht Zugriff) ─────────────
    async function manageFlow() {
        if (_noApp()) return;
        if (_isServerCompany()) {
            var cid = _activeCompanyId();
            var rs = await _dataApi({ action: 'stb_liste', company: cid });
            if (rs.status !== 200) { _toast('Abruf fehlgeschlagen (' + rs.status + ').', 'error'); return; }
            var mitglieder = (rs.json && rs.json.mitglieder) || [];
            var einladungen = (rs.json && rs.json.einladungen) || [];
            if (!mitglieder.length && !einladungen.length) { _toast('Du hast noch keinem Steuerberater Zugriff gewährt.', 'info'); return; }
            var mRows = mitglieder.map(function (m) {
                var date = m.created_at ? new Date(m.created_at).toLocaleDateString('de-DE') : '';
                var rev  = m.revoked_at ? new Date(m.revoked_at).toLocaleDateString('de-DE') : '';
                return '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);">' +
                    '<div><div style="font-family:monospace;font-size:12px;word-break:break-all;">' + _esc(m.user_id) + '</div>' +
                    '<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">' + (rev ? 'widerrufen am ' + _esc(rev) : (date ? 'aktiv seit ' + _esc(date) : 'aktiv')) + '</div></div>' +
                    (rev ? '' : '<button class="btn btn-outline" style="color:var(--danger);border-color:rgba(239,68,68,.3);white-space:nowrap;flex-shrink:0;" data-action="stb-do-revoke-server" data-args="' + _esc(JSON.stringify([m.user_id])).replace(/"/g, '&quot;') + '">Entziehen</button>') +
                '</div>';
            }).join('');
            var eRows = einladungen.map(function (e) {
                var bis = e.gueltig_bis ? new Date(e.gueltig_bis).toLocaleString('de-DE') : '';
                return '<div style="font-size:12px;color:var(--text-secondary);padding:6px 0;border-bottom:1px solid var(--border);">Offene Einladung — gültig bis ' + _esc(bis) + '</div>';
            }).join('');
            var bodySrv =
              '<div style="display:flex;flex-direction:column;gap:4px;">' +
                '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;margin-bottom:8px;">Steuerberater mit Nur-Lese-Zugriff auf diese Firma.</div>' +
                mRows + eRows +
                (einladungen.length ? '<button class="btn btn-outline" data-action="stb-revoke-invites" style="margin-top:8px;color:var(--danger);border-color:rgba(239,68,68,.3);">Offene Einladungen widerrufen</button>' : '') +
                '<div style="font-size:11px;color:var(--text-muted);margin-top:12px;line-height:1.5;">Hinweis: Ein entzogener Zugriff wirkt serverseitig sofort beim nächsten Abruf.</div>' +
              '</div>';
            App.showModal('Freigaben verwalten', bodySrv, '');
            return;
        }
        var r = await _api({ action: 'list_my_grantees' });
        if (r.status !== 200) { _toast('Abruf fehlgeschlagen (' + r.status + ').', 'error'); return; }
        var grantees = r.json.grantees || [];
        if (!grantees.length) { _toast('Du hast noch keinem Steuerberater Zugriff gewährt.', 'info'); return; }
        var rows = grantees.map(function (g) {
            var date = g.createdAt ? new Date(g.createdAt).toLocaleDateString('de-DE') : '';
            return '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);">' +
                '<div><div style="font-family:monospace;font-size:12px;word-break:break-all;">' + _esc(g.granteeId) + '</div>' +
                (date ? '<div style="font-size:11px;color:var(--text-muted);margin-top:2px;">seit ' + _esc(date) + '</div>' : '') + '</div>' +
                '<button class="btn btn-outline" style="color:var(--danger);border-color:rgba(239,68,68,.3);white-space:nowrap;flex-shrink:0;" data-action="stb-do-revoke" data-args="' + _esc(JSON.stringify([g.granteeId])).replace(/"/g, '&quot;') + '">Entziehen</button>' +
            '</div>';
        }).join('');
        var body =
          '<div style="display:flex;flex-direction:column;gap:4px;">' +
            '<div style="font-size:13px;color:var(--text-secondary);line-height:1.5;margin-bottom:8px;">Steuerberater mit Nur-Lese-Zugriff auf deine Buchhaltung.</div>' +
            rows +
            '<div style="font-size:11px;color:var(--text-muted);margin-top:12px;line-height:1.5;">Hinweis: Entzogener Zugriff gilt für künftige Abrufe. Bereits geladene Snapshots kann ein Steuerberater mit seinem alten Schlüssel theoretisch weiter lesen, bis du deine Daten neu verschlüsselst.</div>' +
          '</div>';
        App.showModal('Freigaben verwalten', body, '');
    }
    async function _doRevoke(granteeId) {
        try {
            var r = await _api({ action: 'revoke', granteeId: granteeId });
            if (r.status !== 200) { _toast('Entziehen fehlgeschlagen (' + r.status + ').', 'error'); return; }
            _toast('Zugriff entzogen.', 'success');
            manageFlow();
        } catch (e) { console.error('[StbShare] revoke', e); _toast('Entziehen fehlgeschlagen.', 'error'); }
    }
    async function _doRevokeServer(stbUser) {
        var cid = _activeCompanyId();
        if (!cid) return;
        try {
            var r = await _dataApi({ action: 'stb_widerrufen', company: cid, stb_user: stbUser });
            if (r.status !== 200) { _toast('Entziehen fehlgeschlagen (' + r.status + ').', 'error'); return; }
            _toast('Zugriff entzogen.', 'success');
            manageFlow();
        } catch (e) { console.error('[StbShare] revokeServer', e); _toast('Entziehen fehlgeschlagen.', 'error'); }
    }

    async function _revokeInvites() {
        var cid = _activeCompanyId();
        if (!cid) return;
        try {
            var r = await _dataApi({ action: 'stb_einladungen_widerrufen', company: cid });
            if (r.status !== 200) { _toast('Widerrufen fehlgeschlagen (' + r.status + ').', 'error'); return; }
            _toast('Offene Einladungen widerrufen.', 'success');
            App.closeModal();
            manageFlow();
        } catch (e) { console.error('[StbShare] revokeInvites', e); _toast('Widerrufen fehlgeschlagen.', 'error'); }
    }

    // ── Read-Only-Banner (beim Laden, wenn Mandantenansicht aktiv) ────────────
    // Nach einem Widerruf den geladenen Mandanten-Spiegel entfernen. Nur ein 403 zählt:
    // offline oder bei Serverfehlern bleibt alles, wie es ist.
    async function pruefeServerZugang() {
        var fremd = _companies().filter(function (c) { return c && c._readonly && c._source === 'server'; });
        for (var i = 0; i < fremd.length; i++) {
            var r = await _dataApi({ action: 'pull', company: fremd[i].id, seq: 0, limit: 1 });
            if (r.status === 403) { exitClient(); return; }
        }
    }

    function initReadonlyBanner() {
        pruefeServerZugang().catch(function (e) { console.warn('[StbShare] Zugangsprüfung', e); });
        if (!isReadonly() || document.getElementById('stbRoBanner')) return;
        document.body.classList.add('stb-readonly');
        var active = localStorage.getItem('oyi_active_company');
        var c = _companies().filter(function (x) { return x && x.id === active; })[0];
        var name = c ? (c.name || c.firmenname || 'Mandant') : 'Mandant';
        var bar = document.createElement('div');
        bar.id = 'stbRoBanner';
        bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:100000;background:#f59e0b;color:#111;font-size:13px;font-weight:600;padding:6px 14px;display:flex;align-items:center;justify-content:center;gap:14px;';
        bar.innerHTML = 'Nur-Lese-Ansicht — Mandant: ' + _esc(name) +
            ' <button data-action="stb-exit" style="background:#111;color:#fff;border:none;border-radius:6px;padding:3px 10px;font-size:12px;cursor:pointer;">Zurück zu meinen Daten</button>';
        document.body.appendChild(bar);
        // Schreib-Button-Ausblendung + padding-top liegen in css/style.css
        // (.stb-readonly …) — injiziertes <style> würde von der CSP geblockt.
    }

    return {
        genKeyPair: genKeyPair,
        wrapKey:    wrapKey,
        unwrapKey:  unwrapKey,
        fingerprint: fingerprint,
        registerPubkey: registerPubkey,
        checkGrants: checkGrants,
        isReadonly: isReadonly,
        blocks: blocks,
        showCode: showCode,
        inviteFlow: inviteFlow,
        clientsFlow: clientsFlow,
        mandantenStattOnboarding: mandantenStattOnboarding,
        enterClient: enterClient,
        enterServerClient: enterServerClient,
        exitClient: exitClient,
        manageFlow: manageFlow,
        initReadonlyBanner: initReadonlyBanner,
        pruefeServerZugang: pruefeServerZugang,
        _createServerInvite: _createServerInvite,
        _redeemCode: _redeemCode,
        _doInvite: _doInvite,
        _confirmInvite: _confirmInvite,
        _cancelInvite: _cancelInvite,
        _doRevoke: _doRevoke,
        _doRevokeServer: _doRevokeServer,
        _revokeInvites: _revokeInvites,
        _b64: _b64, _unb64: _unb64,
        _test: { genKeyPair: genKeyPair, wrapKey: wrapKey, unwrapKey: unwrapKey,
                 fingerprint: fingerprint, sharedKey: _sharedKey, ENV_V: ENV_V }
    };
})();

// ── data-action-Registrierung (CSP: keine Inline-Handler) ──
if (typeof window !== 'undefined' && window.Actions) Actions.register({
    'stb-my-code':   function () { StbShare.showCode(); },
    'stb-copy-code': function (code) { try { navigator.clipboard.writeText(code); if (typeof Utils !== 'undefined') Utils.showToast('Code kopiert', 'success'); } catch (e) {} },
    'stb-invite':         function () { StbShare.inviteFlow(); },
    'stb-create-invite':  function () { StbShare._createServerInvite ? StbShare._createServerInvite() : 0; },
    'stb-do-invite':      function () { StbShare._doInvite ? StbShare._doInvite() : 0; },
    'stb-confirm-invite': function () { StbShare._confirmInvite ? StbShare._confirmInvite() : 0; },
    'stb-cancel-invite':  function () { StbShare._cancelInvite ? StbShare._cancelInvite() : 0; },
    'stb-clients':        function () { StbShare.clientsFlow(); },
    'stb-redeem':         function () { StbShare._redeemCode ? StbShare._redeemCode() : 0; },
    'stb-enter':          function (ownerId) { StbShare.enterClient(ownerId); },
    'stb-enter-server':   function (companyId) { StbShare.enterServerClient(companyId); },
    'stb-exit':           function () { StbShare.exitClient(); },
    'stb-manage':         function () { StbShare.manageFlow(); },
    'stb-do-revoke':      function (granteeId) { StbShare._doRevoke ? StbShare._doRevoke(granteeId) : 0; },
    'stb-revoke-invites': function () { StbShare._revokeInvites(); },
    'stb-do-revoke-server': function (stbUser) { StbShare._doRevokeServer ? StbShare._doRevokeServer(stbUser) : 0; }
});
if (typeof window !== 'undefined') window.StbShare = StbShare;
if (typeof module !== 'undefined' && module.exports) module.exports = StbShare;
