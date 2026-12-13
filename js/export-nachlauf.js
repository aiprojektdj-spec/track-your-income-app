// ============================================================================
// ExportNachlauf — reiner Lese-Export für Gekündigte in der 30-Tage-Löschfrist
// ============================================================================
// Entscheidung User (plan/02-ENTSCHEIDUNGEN.md): je Firma alle Serverdaten als JSON, dazu
// eine CSV je Datenart und die Belege als Dateien, dazu das Änderungsprotokoll (protokoll.json
// unverändert samt Hash-Kette, protokoll.csv), zusammen in einem ZIP (js/zip.js).
//
// Wer darf, entscheidet allein der Server (api/data.js: pull ohne Abo nur mit Eintrag im
// loeschplan). Dieses Modul zeigt den Knopf nur, wenn der Server eigene Firmen liefert.
// Es startet die App nicht, schreibt nichts (weder Server noch localStorage) und ruft nur
// 'pull' und 'audit' auf. Eingehängt wird es vom Kaufbildschirm in js/whop-auth.js.
// ============================================================================
var ExportNachlauf = (function () {
    'use strict';

    var API = '/api/data';
    var DATA_URL = /^data:[^;,]*;base64,/;

    function sicher(s) { return String(s || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'x'; }

    // Excel (deutsch): Dezimalkomma. Tab/CR am Anfang gelten auch als Formelstart; den Rest
    // der Formel-Absicherung macht Utils.buildCSV.
    function zelle(v) {
        if (v == null) return '';
        if (typeof v === 'number') return String(v).replace('.', ',');
        var s = typeof v === 'object' ? JSON.stringify(v) : String(v);
        if (/^[\t\r]/.test(s)) s = "'" + s;
        return s.replace(/\r\n?/g, '\n');
    }

    // Zeilen aus pull → Dateiliste fürs ZIP. werkzeug = { buildCSV, ausDataUrl }
    function dateien(firma, zeilen, werkzeug, protokoll) {
        var belege = [], fehlend = 0;

        // Data-URLs als eigene Datei ablegen und durch den Dateinamen ersetzen
        function auslagern(wert, name) {
            if (typeof wert === 'string') {
                if (!DATA_URL.test(wert)) return wert;
                var b = werkzeug.ausDataUrl(wert);
                if (!b) return wert;
                var pfad = 'belege/' + sicher(name) + '_' + (belege.length + 1) + b.endung;
                belege.push({ name: pfad, data: b.bytes });
                return pfad;
            }
            if (!wert || typeof wert !== 'object') return wert;
            if (wert.__blobref__) fehlend++;
            var neu = Array.isArray(wert) ? [] : {};
            Object.keys(wert).forEach(function (k) { neu[k] = auslagern(wert[k], name); });
            return neu;
        }

        var records = zeilen.filter(function (z) { return z.t === 'r'; });
        var settings = zeilen.filter(function (z) { return z.t === 's'; });
        var arten = {};
        records.forEach(function (r) {
            if (r.geloescht) return;
            var d = auslagern(r.data, r.art + '_' + r.id);
            (arten[r.art] = arten[r.art] || []).push({ id: r.id, d: d });
        });
        settings.forEach(function (s) { auslagern(s.data, s.key); });

        var out = [{
            name: 'daten.json',
            // Vollständig und unverändert, auch gelöschte Datensätze und Belege als Base64
            data: JSON.stringify({ firma: firma, datensaetze: records, einstellungen: settings }, null, 2)
        }];
        Object.keys(arten).sort().forEach(function (art) {
            var spalten = [], gesehen = Object.create(null);
            arten[art].forEach(function (r) {
                Object.keys(r.d || {}).forEach(function (k) {
                    if (k !== 'id' && !gesehen[k]) { gesehen[k] = true; spalten.push(k); }
                });
            });
            var rows = [['id'].concat(spalten).map(zelle)].concat(arten[art].map(function (r) {
                return [zelle(r.id)].concat(spalten.map(function (k) { return zelle((r.d || {})[k]); }));
            }));
            out.push({ name: 'csv/' + sicher(art) + '.csv', data: werkzeug.buildCSV(rows) });
        });
        if (protokoll) {
            out.push({ name: 'protokoll.json', data: JSON.stringify(protokoll, null, 2) });
            var felder = ['seq', 'ts', 'user_id', 'aktion', 'art', 'entity_id', 'details', 'alt', 'neu', 'prev_hash', 'hash'];
            out.push({ name: 'protokoll.csv', data: werkzeug.buildCSV([felder].concat(protokoll.map(function (p) {
                // Belege stehen schon als Dateien bzw. in protokoll.json, in der CSV nur ein Hinweis
                return felder.map(function (k) {
                    var v = p[k];
                    if (v && typeof v === 'object') v = JSON.stringify(v, function (_, w) { return typeof w === 'string' && DATA_URL.test(w) ? '[Datei]' : w; });
                    return zelle(v);
                });
            }))) });
        }
        return { dateien: out.concat(belege), belege: belege.length, fehlend: fehlend };
    }

    function _token() {
        var auth = typeof AuthUI !== 'undefined' ? AuthUI : null;
        return Promise.resolve(auth && auth.validToken ? auth.validToken() : null)
            .then(function (t) { return t || localStorage.getItem('whop_access_token') || ''; });
    }

    async function _api(body, holen) {
        for (var versuch = 0; ; versuch++) {
            var r = await (holen || fetch)(API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + await _token() },
                body: JSON.stringify(body)
            });
            if (r.status === 429 && versuch < 3) {
                await new Promise(function (ok) { setTimeout(ok, 30000); });
                continue;
            }
            if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
            return r.json();
        }
    }

    // Alle Zeilen einer Firma. Wird eine Antwort zu groß (Belege inline), kleinere Seiten.
    // action: 'pull' (Daten) oder 'audit' (Änderungsprotokoll), beide nur lesend.
    async function ladeZeilen(company, holen, action) {
        var zeilen = [], seq = 0, limit = 100;
        for (;;) {
            var s;
            try { s = await _api({ action: action || 'pull', company: company, seq: seq, limit: limit }, holen); }
            catch (e) {
                if (limit > 1 && e.status !== 403 && e.status !== 401) { limit = Math.max(1, Math.floor(limit / 5)); continue; }
                throw e;
            }
            zeilen = zeilen.concat(s.rows || []);
            if (!s.mehr) return zeilen;
            if (!(s.bis > seq)) throw new Error('Abruf kommt nicht voran');
            seq = s.bis;
        }
    }

    function _zip() {
        if (typeof StackrZip !== 'undefined') return Promise.resolve();
        return new Promise(function (ok, nein) {
            var s = document.createElement('script');
            s.src = '/js/zip.js';
            s.onload = function () { ok(); };
            s.onerror = function () { nein(new Error('zip.js nicht geladen')); };
            document.head.appendChild(s);
        });
    }

    async function exportiere(firma, status) {
        status.textContent = 'Lade Daten von ' + (firma.name || firma.id) + ' …';
        await _zip();
        var zeilen = await ladeZeilen(firma.id);
        status.textContent = 'Lade Änderungsprotokoll …';
        var protokoll = await ladeZeilen(firma.id, null, 'audit');
        var erg = dateien(firma, zeilen, { buildCSV: Utils.buildCSV, ausDataUrl: StackrZip.ausDataUrl }, protokoll);
        Utils.downloadBytes(StackrZip.build(erg.dateien),
            'stackr-export-' + sicher(firma.name || firma.id) + '.zip', 'application/zip');
        status.textContent = 'Export erstellt. Belege als Dateien: ' + erg.belege + '.' +
            (erg.fehlend ? ' Achtung: ' + erg.fehlend + ' Anhänge fehlen, bitte melde dich bei uns.' : '');
    }

    // Hängt die Knöpfe in den Kaufbildschirm, nur wenn der Server den Lesezugriff gewährt.
    async function anbieten(kasten) {
        var firmen;
        try { firmen = (await _api({ action: 'pull' })).firmen || []; }
        catch (e) { return; }   // 403: nicht in der Frist; sonst kein Angebot ohne Server
        firmen = firmen.filter(function (f) { return f.rolle === 'owner'; });
        if (!firmen.length || !kasten.isConnected || kasten.querySelector('[data-nachlauf]')) return;

        var box = document.createElement('div');
        box.setAttribute('data-nachlauf', '');
        box.style.cssText = 'border:1px solid var(--accent,#10b981);border-radius:12px;padding:12px 14px;margin:0 0 18px;text-align:left;';
        var text = document.createElement('p');
        text.style.cssText = 'color:var(--text-primary,#fff);font-size:12.5px;margin:0 0 8px;line-height:1.6;';
        text.textContent = 'Deine Daten in der Stackr-Cloud werden nach der Löschfrist endgültig gelöscht. Bis dahin kannst du sie exportieren (nur lesen).';
        var status = document.createElement('div');
        status.setAttribute('role', 'status');
        status.style.cssText = 'color:var(--text-muted,#888);font-size:12px;line-height:1.5;';
        box.appendChild(text);
        firmen.forEach(function (f) {
            var b = document.createElement('button');
            b.type = 'button';
            b.textContent = 'Daten exportieren: ' + (f.name || f.id);
            b.style.cssText = 'display:block;width:100%;margin:0 0 6px;padding:9px 12px;background:var(--surface-2,rgba(255,255,255,.04));border:1px solid var(--border,#2e2e42);border-radius:8px;color:var(--text-primary,#fff);font-size:13px;cursor:pointer;';
            b.addEventListener('click', function () {
                b.disabled = true;
                exportiere(f, status)
                    .catch(function (e) { status.textContent = 'Export fehlgeschlagen (' + e.message + '). Bitte versuch es erneut.'; })
                    .then(function () { b.disabled = false; });
            });
            box.appendChild(b);
        });
        box.appendChild(status);
        kasten.insertBefore(box, kasten.children[1] || null);
        // Der Kaufbildschirm scrollt nicht; mit dem Zusatzblock braucht er das auf kleinen Geräten
        kasten.style.maxHeight = '92vh';
        kasten.style.overflowY = 'auto';
    }

    return { anbieten: anbieten, dateien: dateien, ladeZeilen: ladeZeilen };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ExportNachlauf;
