// Versionierter JSON-Import fuer Reseller-Automatisierung (ADR-0002 Variante b, schemaVersion: 1).
// Reine Pruef- und Anlagefunktionen ohne DOM/Store-Bindung (Store kommt als Parameter);
// nur oeffneDialog() und beispielHerunterladen() fassen das DOM an.
// Abhaengig von js/import-kern.js, js/import-lager.js, js/einkauf-ust.js.
// Test: test/test-import-json-automation.js.
const JsonAutomationImport = (function () {
    'use strict';
    var K = ImportKern;
    var L = LagerImport;

    var SCHEMA = 'stackr-import';
    var SCHEMA_VERSION = 1;
    var MAX_DATENSAETZE = 2000;
    var MAX_DATEI_BYTES = 5 * 1024 * 1024;
    var MAX_EXT_ID = 120;

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function text(v) { return v == null ? '' : String(v).trim(); }
    function upper(s) { return text(s).toUpperCase(); }
    function aktiv(r) { return r && !r.storniert && !r.gegengebucht && r.status !== 'gegenbuchung'; }
    function istObjekt(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

    function extIdVonRecord(r) {
        if (!r) return '';
        if (r.quelle && typeof r.quelle === 'object' && r.quelle.ext_id) return text(r.quelle.ext_id);
        return text(r.ext_id);
    }

    function tagsNormalisieren(v) {
        if (Array.isArray(v)) {
            var gesehen = {}, out = [];
            v.forEach(function (t) {
                var s = text(t);
                if (s && !gesehen[s.toLowerCase()]) { gesehen[s.toLowerCase()] = true; out.push(s); }
            });
            return out;
        }
        var s = text(v);
        if (!s) return [];
        var seen = {}, res = [];
        s.split(',').forEach(function (t) {
            t = t.trim();
            if (t && !seen[t.toLowerCase()]) { seen[t.toLowerCase()] = true; res.push(t); }
        });
        return res;
    }

    function kategorieSperre(k) {
        if (k === 'Geschenke an Geschäftsfreunde') return 'Geschenke brauchen einen Empfänger (§4 Abs. 7 EStG) und lassen sich nur im Formular erfassen';
        if (/^Umsatzsteuer/.test(k)) return 'Umsatzsteuer-Zahlungen/-Erstattungen (Zeitraum, Zehn-Tage-Regel) lassen sich nur im Formular erfassen';
        return '';
    }

    function ausgabenUstSatz(roh, normUst) {
        var norm = typeof normUst === 'function' ? normUst : function (v) { return v; };
        if (roh === undefined || roh === null || text(roh) === '') return 'unklar';
        var s = text(roh).toLowerCase().replace(/\s+/g, ' ');
        if (s === 'rc' || s === 'unklar') return norm(s);
        if (/^(reverse charge|§ ?13b.*|13b)$/.test(s)) return norm('rc');
        var n = K.zahl(s.replace('%', ''), null);
        if (n === null || [19, 7, 0].indexOf(n) < 0) return null;
        return norm(n);
    }

    function einkaufUstPruefen(row, roh, ustPflicht) {
        if (roh === undefined || roh === null || text(roh) === '' || text(roh).toLowerCase() === 'unklar') {
            if (ustPflicht && !ustPflicht(row.datum)) return { ok: true, hinweis: '' };
            return { ok: true, hinweis: 'USt-Satz fehlt, importiert als unklar — keine Vorsteuer, bitte nachtragen' };
        }
        var satz = typeof EinkaufUst !== 'undefined' ? EinkaufUst.norm(roh) : null;
        if (satz !== null) {
            row.ustSatz = satz;
            return { ok: true, hinweis: '' };
        }
        return { ok: false, grund: 'Unzulässiger USt-Satz „' + text(roh) + '“ (erlaubt: 19, 7, 0, unklar)' };
    }

    function quellObjekt(extId, metaQuelle) {
        return {
            art: 'import-json',
            schemaVersion: SCHEMA_VERSION,
            ext_id: extId,
            quelle: metaQuelle || 'json-automation'
        };
    }

    function bestandExtIds(liste, fallbackPrefix) {
        var map = {};
        (liste || []).forEach(function (r) {
            if (!aktiv(r)) return;
            var id = extIdVonRecord(r);
            if (id) map[K.norm(id)] = r;
            if (fallbackPrefix && r.id) map[K.norm(fallbackPrefix + text(r.id))] = r;
        });
        return map;
    }

    function pruefeExtId(item) {
        var id = text(item && item.ext_id);
        if (!id) return { ok: false, grund: 'Pflichtfeld ext_id fehlt' };
        if (id.length > MAX_EXT_ID) return { ok: false, grund: 'ext_id zu lang (max. ' + MAX_EXT_ID + ' Zeichen)' };
        return { ok: true, wert: id };
    }

    // Prueft ein JSON-Dokument (String oder Objekt).
    // opt: { firma, heute, gesperrt(datum), ustPflicht(datum), kategorien, normUstSatz(v),
    //        purchases, sales, expenses }
    function pruefen(input, opt) {
        opt = opt || {};
        var doc = input;
        if (typeof input === 'string') {
            try { doc = JSON.parse(input); }
            catch (e) {
                return { ok: false, kopfFehler: ['Ungültiges JSON: ' + (e && e.message ? e.message : 'Parse-Fehler')], firmaWarnung: '', meta: {}, zeilen: [], fehler: [] };
            }
        }
        if (!istObjekt(doc)) {
            return { ok: false, kopfFehler: ['Wurzelelement muss ein JSON-Objekt sein'], firmaWarnung: '', meta: {}, zeilen: [], fehler: [] };
        }
        var kopfFehler = [];
        if (doc.schema !== undefined && doc.schema !== SCHEMA) {
            kopfFehler.push('Unbekanntes Schema „' + text(doc.schema) + '“ (erwartet: „' + SCHEMA + '“)');
        }
        if (doc.schemaVersion !== SCHEMA_VERSION) {
            kopfFehler.push('Nicht unterstützte schemaVersion „' + text(doc.schemaVersion) + '“ (erwartet: ' + SCHEMA_VERSION + ')');
        }
        var felder = ['einkaeufe', 'verkaeufe', 'ausgaben'];
        felder.forEach(function (f) {
            if (doc[f] !== undefined && !Array.isArray(doc[f])) {
                kopfFehler.push('Feld „' + f + '“ muss ein Array sein');
            }
        });
        if (kopfFehler.length) {
            return { ok: false, kopfFehler: kopfFehler, firmaWarnung: '', meta: {}, zeilen: [], fehler: [] };
        }

        var ekList = doc.einkaeufe || [];
        var vkList = doc.verkaeufe || [];
        var auList = doc.ausgaben || [];
        var gesamt = ekList.length + vkList.length + auList.length;
        if (gesamt === 0) {
            return { ok: false, kopfFehler: ['Keine Datensätze enthalten (einkaeufe, verkaeufe, ausgaben sind leer)'], firmaWarnung: '', meta: {}, zeilen: [], fehler: [] };
        }
        if (gesamt > MAX_DATENSAETZE) {
            return { ok: false, kopfFehler: ['Zu viele Datensätze (' + gesamt + ', maximal erlaubt: ' + MAX_DATENSAETZE + ')'], firmaWarnung: '', meta: {}, zeilen: [], fehler: [] };
        }

        var metaFirma = text(doc.firma);
        var aktivFirma = text(opt.firma);
        var firmaWarnung = (metaFirma && aktivFirma && K.norm(metaFirma) !== K.norm(aktivFirma))
            ? 'Hinweis: Datei nennt Firma „' + metaFirma + '“, aktiv ist jedoch „' + aktivFirma + '“. Import erfolgt ausschließlich in die aktive Firma.'
            : '';
        var metaQuelle = text(doc.quelle).slice(0, 80) || 'json-automation';

        var gesperrt = opt.gesperrt || function () { return false; };
        var ustPflicht = opt.ustPflicht || function (d) { return typeof EinkaufUst !== 'undefined' ? EinkaufUst.pflicht(d) : true; };
        var kategorien = opt.kategorien || (typeof Ausgaben !== 'undefined' && Ausgaben._kategorien) || [];
        var normUstSatz = opt.normUstSatz || (typeof Ausgaben !== 'undefined' && function (v) { return Ausgaben._normUstSatz(v); }) || function (v) { return v; };

        var katMap = {};
        kategorien.forEach(function (k) { katMap[K.norm(k)] = k; });

        var ekBestand = L._bestandEinkauf(opt.purchases);
        var ekExtBestand = bestandExtIds(opt.purchases, 'stackr-ek-');
        var vkExtBestand = bestandExtIds(opt.sales, 'stackr-vk-');
        var auExtBestand = bestandExtIds(opt.expenses, 'stackr-au-');

        var gesehenEkExt = {}, gesehenVkExt = {}, gesehenAuExt = {};
        var neueEkByExt = {};
        var zeilen = [], fehler = [];

        // 1. Einkaeufe
        ekList.forEach(function (item, idx) {
            var zeileLabel = 'Einkauf #' + (idx + 1);
            if (!istObjekt(item)) { fehler.push({ zeile: zeileLabel, grund: 'Eintrag ist kein Objekt' }); return; }
            var ext = pruefeExtId(item);
            if (!ext.ok) { fehler.push({ zeile: zeileLabel, grund: ext.grund }); return; }
            var extKey = K.norm(ext.wert);

            var datum = K.datum(item.datum);
            if (!datum) { fehler.push({ zeile: zeileLabel, grund: 'Datum fehlt oder ist ungültig' }); return; }
            var marke = text(item.marke), beschr = text(item.beschreibung);
            if (!marke && !beschr) { fehler.push({ zeile: zeileLabel, grund: 'Marke und Beschreibung fehlen' }); return; }
            var preis = K.zahl(item.einkaufspreis, null);
            if (preis === null) { fehler.push({ zeile: zeileLabel, grund: 'EK-Preis fehlt oder ist keine Zahl' }); return; }
            if (preis < 0) { fehler.push({ zeile: zeileLabel, grund: 'EK-Preis ist negativ' }); return; }
            if (gesperrt(datum)) { fehler.push({ zeile: zeileLabel, grund: 'Periode festgeschrieben (Kaufdatum ' + datum + ')' }); return; }

            var anzahl = 1;
            if (item.anzahl !== undefined && item.anzahl !== null && item.anzahl !== '') {
                var anzN = parseInt(String(item.anzahl), 10);
                if (!isFinite(anzN) || anzN < 1 || anzN > 9999) {
                    fehler.push({ zeile: zeileLabel, grund: 'Anzahl ungültig (erlaubt: 1..9999)' });
                    return;
                }
                anzahl = anzN;
            }

            var lo = istObjekt(item.lagerort) ? item.lagerort : {};
            var row = {
                datum: datum,
                status: 'verfuegbar',
                artikelNr: text(item.artikelNr).slice(0, 60),
                marke: marke.slice(0, 120),
                artikeltyp: text(item.artikeltyp).slice(0, 80) || 'Sonstiges',
                groesse: text(item.groesse).slice(0, 40),
                beschreibung: beschr.slice(0, 300),
                einkaufspreis: preis,
                einkaufsquelle: text(item.einkaufsquelle).slice(0, 120),
                anzahl: anzahl,
                lagerort: { bereich: text(lo.bereich).slice(0, 60), regal: text(lo.regal).slice(0, 40), fach: text(lo.fach).slice(0, 40) },
                warenkategorie: text(item.warenkategorie).slice(0, 80),
                tags: tagsNormalisieren(item.tags),
                notizen: text(item.notizen).slice(0, 1000),
                quelle: quellObjekt(ext.wert, metaQuelle)
            };

            var ustRes = einkaufUstPruefen(row, item.ustSatz, ustPflicht);
            if (!ustRes.ok) { fehler.push({ zeile: zeileLabel, grund: ustRes.grund }); return; }

            var dublette = !!(ekExtBestand[extKey] || gesehenEkExt[extKey] || (row.artikelNr && ekBestand.nrs[upper(row.artikelNr)]));
            gesehenEkExt[extKey] = true;
            if (!dublette) neueEkByExt[extKey] = true;

            zeilen.push({
                zeile: zeileLabel,
                bereich: 'einkauf',
                ext_id: ext.wert,
                key: 'ek:' + extKey + '#' + (idx + 1),
                dublette: dublette,
                importieren: !dublette,
                hinweis: ustRes.hinweis,
                purchase: row,
                label: datum + ' · ' + (marke + ' ' + beschr).trim() + ' · EK ' + preis.toFixed(2).replace('.', ',') + ' € [' + ext.wert + ']'
            });
        });

        // Hilfs-Map fuer artikelNr-Zuordnung bei Verkaeufen
        var artNrMap = {};
        (opt.purchases || []).forEach(function (p) {
            if (p && p.artikelNr) artNrMap[upper(p.artikelNr)] = p;
        });

        // 2. Verkaeufe
        vkList.forEach(function (item, idx) {
            var zeileLabel = 'Verkauf #' + (idx + 1);
            if (!istObjekt(item)) { fehler.push({ zeile: zeileLabel, grund: 'Eintrag ist kein Objekt' }); return; }
            var ext = pruefeExtId(item);
            if (!ext.ok) { fehler.push({ zeile: zeileLabel, grund: ext.grund }); return; }
            var extKey = K.norm(ext.wert);

            var datum = K.datum(item.datum);
            if (!datum) { fehler.push({ zeile: zeileLabel, grund: 'Datum fehlt oder ist ungültig' }); return; }
            var preis = K.zahl(item.verkaufspreis, null);
            if (preis === null || preis <= 0) { fehler.push({ zeile: zeileLabel, grund: 'Verkaufspreis fehlt oder muss größer 0 sein' }); return; }

            var vsk = K.zahl(item.versandkostenKaeufer, 0);
            var vskVk = K.zahl(item.versandkostenVerkaufer, 0);
            if (vsk < 0 || vskVk < 0) { fehler.push({ zeile: zeileLabel, grund: 'Versandkosten dürfen nicht negativ sein' }); return; }

            var gebPct = 0;
            if (item.plattformgebuehrProzent !== undefined && item.plattformgebuehrProzent !== null && item.plattformgebuehrProzent !== '') {
                var pVal = K.zahl(item.plattformgebuehrProzent, null);
                if (pVal === null || pVal < 0 || pVal > 100) {
                    fehler.push({ zeile: zeileLabel, grund: 'Plattformgebühr (%) ungültig (0..100)' });
                    return;
                }
                gebPct = pVal;
            } else if (item.gebuehrEur !== undefined && item.gebuehrEur !== null && item.gebuehrEur !== '') {
                var gVal = K.zahl(item.gebuehrEur, null);
                if (gVal === null || gVal < 0) {
                    fehler.push({ zeile: zeileLabel, grund: 'Gebühr (EUR) darf nicht negativ sein' });
                    return;
                }
                gebPct = L.gebuehrProzent(gVal, preis, vsk);
            }

            if (gesperrt(datum)) { fehler.push({ zeile: zeileLabel, grund: 'Periode festgeschrieben (Verkaufsdatum ' + datum + ')' }); return; }

            var einkaufExtId = text(item.einkauf_ext_id);
            var artNr = upper(item.artikelNr);
            var matchedPurchase = null;
            if (einkaufExtId && ekExtBestand[K.norm(einkaufExtId)]) {
                matchedPurchase = ekExtBestand[K.norm(einkaufExtId)];
            } else if (artNr && artNrMap[artNr]) {
                matchedPurchase = artNrMap[artNr];
            }

            var beschr = text(item.beschreibung).slice(0, 300);
            var plattform = text(item.verkaufsplattform).slice(0, 80) || 'Sonstiges';
            var sale = {
                datum: datum,
                verkaufsplattform: plattform,
                verkaufspreis: preis,
                versandkostenKaeufer: vsk,
                plattformgebuehrProzent: gebPct,
                versandkostenVerkaufer: vskVk,
                kaeufer: text(item.kaeufer).slice(0, 200),
                marke: text(item.marke).slice(0, 120) || (matchedPurchase ? (matchedPurchase.marke || '') : ''),
                artikeltyp: text(item.artikeltyp).slice(0, 80) || (matchedPurchase ? (matchedPurchase.artikeltyp || '') : ''),
                groesse: text(item.groesse).slice(0, 40) || (matchedPurchase ? (matchedPurchase.groesse || '') : ''),
                beschreibung: beschr || (matchedPurchase ? (matchedPurchase.beschreibung || '') : ''),
                notizen: text(item.notizen).slice(0, 1000),
                quelle: quellObjekt(ext.wert, metaQuelle)
            };
            if (matchedPurchase && matchedPurchase.id && aktiv(matchedPurchase) && !matchedPurchase.gesperrt) {
                sale.purchaseId = matchedPurchase.id;
            }

            var dublette = !!(vkExtBestand[extKey] || gesehenVkExt[extKey]);
            gesehenVkExt[extKey] = true;

            zeilen.push({
                zeile: zeileLabel,
                bereich: 'verkauf',
                ext_id: ext.wert,
                einkauf_ext_id: einkaufExtId && neueEkByExt[K.norm(einkaufExtId)] ? einkaufExtId : '',
                key: 'vk:' + extKey + '#' + (idx + 1),
                dublette: dublette,
                importieren: !dublette,
                sale: sale,
                label: datum + ' · ' + (sale.beschreibung || plattform) + ' · ' + preis.toFixed(2).replace('.', ',') + ' € [' + ext.wert + ']'
            });
        });

        // 3. Ausgaben
        auList.forEach(function (item, idx) {
            var zeileLabel = 'Ausgabe #' + (idx + 1);
            if (!istObjekt(item)) { fehler.push({ zeile: zeileLabel, grund: 'Eintrag ist kein Objekt' }); return; }
            var ext = pruefeExtId(item);
            if (!ext.ok) { fehler.push({ zeile: zeileLabel, grund: ext.grund }); return; }
            var extKey = K.norm(ext.wert);

            var datum = K.datum(item.datum);
            if (!datum) { fehler.push({ zeile: zeileLabel, grund: 'Datum fehlt oder ist ungültig' }); return; }
            var katRoh = text(item.kategorie);
            if (!katRoh) { fehler.push({ zeile: zeileLabel, grund: 'Kategorie fehlt' }); return; }
            var kanonKat = katMap[K.norm(katRoh)];
            if (!kanonKat) { fehler.push({ zeile: zeileLabel, grund: 'Unbekannte Kategorie „' + katRoh + '“' }); return; }
            var sperre = kategorieSperre(kanonKat);
            if (sperre) { fehler.push({ zeile: zeileLabel, grund: 'Kategorie „' + kanonKat + '“ nicht per Import zulässig: ' + sperre }); return; }

            var betrag = K.zahl(item.betrag, null);
            if (betrag === null) { fehler.push({ zeile: zeileLabel, grund: 'Betrag fehlt oder ist keine Zahl' }); return; }
            if (betrag <= 0 || betrag > 99999999) { fehler.push({ zeile: zeileLabel, grund: 'Betrag muss größer 0 sein' }); return; }

            var ust = ausgabenUstSatz(item.ustSatz, normUstSatz);
            if (ust === null) { fehler.push({ zeile: zeileLabel, grund: 'Unzulässiger USt-Satz „' + text(item.ustSatz) + '“ (erlaubt: 19, 7, 0, rc, unklar)' }); return; }
            if (gesperrt(datum)) { fehler.push({ zeile: zeileLabel, grund: 'Periode festgeschrieben (Datum ' + datum + ')' }); return; }

            var row = {
                datum: datum,
                kategorie: kanonKat,
                beschreibung: text(item.beschreibung).slice(0, 300),
                betrag: betrag,
                ustSatz: ust,
                belegNr: text(item.belegNr).slice(0, 100),
                lieferant: text(item.lieferant).slice(0, 200),
                notizen: text(item.notizen).slice(0, 1000),
                quelle: quellObjekt(ext.wert, metaQuelle)
            };

            var dublette = !!(auExtBestand[extKey] || gesehenAuExt[extKey]);
            gesehenAuExt[extKey] = true;

            zeilen.push({
                zeile: zeileLabel,
                bereich: 'ausgabe',
                ext_id: ext.wert,
                key: 'au:' + extKey + '#' + (idx + 1),
                dublette: dublette,
                importieren: !dublette,
                expense: row,
                label: datum + ' · ' + (row.beschreibung || kanonKat) + ' · ' + betrag.toFixed(2).replace('.', ',') + ' € [' + ext.wert + ']'
            });
        });

        return {
            ok: true,
            kopfFehler: [],
            firmaWarnung: firmaWarnung,
            meta: { schemaVersion: SCHEMA_VERSION, firma: metaFirma, quelle: metaQuelle },
            zeilen: zeilen,
            fehler: fehler
        };
    }

    // Legt ausgewaehlte Datensaetze ueber Store.savePurchase/saveSale/saveExpense an.
    // GoBD: Datensaetze landen immer offen/unverbucht; niemals festschreiben, stornieren oder loeschen.
    function anlegen(erg, store, opt) {
        opt = opt || {};
        var n = { einkauf: 0, verkauf: 0, ausgaben: 0, gesamt: 0 };
        if (!erg || !erg.zeilen) return n;
        var neueEkIds = {};

        erg.zeilen.forEach(function (z) {
            if (!z.importieren) return;
            if (z.bereich === 'einkauf' && z.purchase) {
                var p = Object.assign({}, z.purchase);
                if (p.marke && typeof store.addBrand === 'function') store.addBrand(p.marke);
                if (p.einkaufsquelle && typeof store.addEinkaufsquelle === 'function') store.addEinkaufsquelle(p.einkaufsquelle);
                var savedP = store.savePurchase(p);
                if (savedP && savedP.id) {
                    n.einkauf++;
                    n.gesamt++;
                    if (z.ext_id) neueEkIds[K.norm(z.ext_id)] = savedP.id;
                }
            } else if (z.bereich === 'verkauf' && z.sale) {
                var s = Object.assign({}, z.sale);
                if (!s.purchaseId && z.einkauf_ext_id && neueEkIds[K.norm(z.einkauf_ext_id)]) {
                    s.purchaseId = neueEkIds[K.norm(z.einkauf_ext_id)];
                }
                if (s.verkaufsplattform && typeof store.addPlatform === 'function') store.addPlatform(s.verkaufsplattform);
                var savedS = store.saveSale(s);
                if (savedS && savedS.id) {
                    n.verkauf++;
                    n.gesamt++;
                }
            } else if (z.bereich === 'ausgabe' && z.expense) {
                var e = Object.assign({}, z.expense);
                var savedE = store.saveExpense(e);
                if (savedE && savedE.id) {
                    n.ausgaben++;
                    n.gesamt++;
                }
            }
        });

        if (n.gesamt > 0 && typeof store._addAuditEntry === 'function') {
            store._addAuditEntry(
                'import',
                'system',
                'import-json',
                null,
                {
                    schemaVersion: SCHEMA_VERSION,
                    quelle: (erg.meta && erg.meta.quelle) || 'json-automation',
                    dateiname: text(opt.dateiname),
                    einkauf: n.einkauf,
                    verkauf: n.verkauf,
                    ausgaben: n.ausgaben
                },
                'JSON-Automation-Import (' + n.einkauf + ' Einkäufe, ' + n.verkauf + ' Verkäufe, ' + n.ausgaben + ' Ausgaben)'
            );
        }
        return n;
    }

    var MAX_VORSCHAU = 50;

    function neuTabelle(zeilen) {
        if (!zeilen.length) return '';
        var reihen = zeilen.slice(0, MAX_VORSCHAU).map(function (z) {
            var r = z.purchase || z.sale || z.expense;
            var art = z.purchase ? 'Einkauf' : z.sale ? 'Verkauf' : 'Ausgabe';
            var bez = z.purchase ? (r.marke + ' ' + r.beschreibung).trim() : (r.beschreibung || r.kategorie || r.verkaufsplattform);
            var betrag = z.purchase ? r.einkaufspreis : z.sale ? r.verkaufspreis : r.betrag;
            return '<tr title="' + esc(z.ext_id) + '"><td>' + art + '</td><td>' + esc(r.datum.split('-').reverse().join('.')) +
                '</td><td class="jauto-bez">' + esc(bez) + '</td><td class="jauto-betrag">' + betrag.toFixed(2).replace('.', ',') + ' €</td></tr>';
        }).join('');
        var rest = zeilen.length - MAX_VORSCHAU;
        return '<div class="jauto-neu"><table><thead><tr><th>Art</th><th>Datum</th><th>Bezeichnung</th><th class="jauto-betrag">Betrag</th></tr></thead><tbody>' +
            reihen + '</tbody></table>' + (rest > 0 ? '<div class="jauto-rest">… und ' + rest + ' weitere</div>' : '') + '</div>';
    }

    function vorschauHtml(erg) {
        if (!erg) return '';
        if (erg.kopfFehler && erg.kopfFehler.length) {
            return '<div style="border:1px solid rgba(239,68,68,.4);background:rgba(239,68,68,.08);border-radius:8px;padding:10px;font-size:12px;">' +
                '<div style="font-weight:700;margin-bottom:4px;">Datei abgelehnt</div>' +
                erg.kopfFehler.map(function (k) { return '<div>' + esc(k) + '</div>'; }).join('') + '</div>';
        }
        var dubl = erg.zeilen.filter(function (z) { return z.dublette; });
        var neu = erg.zeilen.length - dubl.length;
        var h = '';
        if (erg.firmaWarnung) {
            h += '<div style="border:1px solid rgba(245,158,11,.45);background:rgba(245,158,11,.10);border-radius:8px;padding:8px 10px;font-size:12px;margin-bottom:8px;">' +
                esc(erg.firmaWarnung) + '</div>';
        }
        h += '<div class="imp-summary" style="font-size:12px;line-height:1.6;margin-bottom:8px;">' +
            '<strong>' + neu + '</strong> neu' +
            (dubl.length ? ' · <strong>' + dubl.length + '</strong> bereits vorhanden (ext_id-Dubletten)' : '') +
            (erg.fehler.length ? ' · <strong>' + erg.fehler.length + '</strong> übersprungen' : '') + '</div>';
        h += neuTabelle(erg.zeilen.filter(function (z) { return !z.dublette; }));
        if (dubl.length) {
            h += '<div style="border:1px solid rgba(245,158,11,.35);background:rgba(245,158,11,.08);border-radius:8px;padding:8px 10px;font-size:12px;margin-bottom:8px;max-height:140px;overflow:auto;">' +
                '<div style="font-weight:600;margin-bottom:4px;">Bereits vorhanden — übersprungen (Haken setzen zum erneuten Import)</div>' +
                dubl.map(function (z) {
                    return '<label style="display:flex;gap:6px;align-items:center;padding:2px 0;"><input type="checkbox" class="jauto-dup" data-key="' + esc(z.key) + '"' + (z.importieren ? ' checked' : '') + '> ' +
                        esc(z.zeile) + ': ' + esc(z.label) + '</label>';
                }).join('') + '</div>';
        }
        var hinw = erg.zeilen.filter(function (z) { return z.importieren && z.hinweis; });
        if (hinw.length) {
            h += '<div style="border:1px solid rgba(245,158,11,.35);background:rgba(245,158,11,.08);border-radius:8px;padding:8px 10px;font-size:12px;margin-bottom:8px;max-height:120px;overflow:auto;">' +
                '<div style="font-weight:600;margin-bottom:4px;">Hinweise (ohne Vorsteuer)</div>' +
                hinw.map(function (z) { return '<div>' + esc(z.zeile) + ': ' + esc(z.hinweis) + '</div>'; }).join('') + '</div>';
        }
        if (erg.fehler.length) {
            h += '<div style="border:1px solid rgba(239,68,68,.35);background:rgba(239,68,68,.06);border-radius:8px;padding:8px 10px;font-size:12px;margin-bottom:8px;max-height:140px;overflow:auto;">' +
                '<div style="font-weight:600;margin-bottom:4px;">Übersprungene Datensätze</div>' +
                erg.fehler.map(function (f) { return '<div>' + esc(f.zeile) + ': ' + esc(f.grund) + '</div>'; }).join('') +
                '<button type="button" class="btn btn-sm jauto-fehlerdatei" style="margin-top:6px;">Fehlerdatei (CSV) herunterladen</button></div>';
        }
        return h;
    }

    function nichtImportiert(erg) {
        if (!erg) return [];
        var liste = (erg.fehler || []).slice();
        (erg.zeilen || []).forEach(function (z) {
            if (z.dublette && !z.importieren) {
                liste.push({ zeile: z.zeile, grund: 'Dublette: bereits vorhanden (' + z.label + ')' });
            }
        });
        return liste;
    }

    // Exportiert den aktiven Bestand im versionierten schemaVersion-1-Format (stornierte/gegengebuchte entfallen).
    // Freitextfelder bleiben klar als eigene Datenfelder getrennt (ADR-0002).
    function exportObjekt(opt) {
        opt = opt || {};
        var ekExtById = {};
        var einkaeufe = [];
        (opt.purchases || []).forEach(function (p) {
            if (!aktiv(p)) return;
            var extId = extIdVonRecord(p) || ('stackr-ek-' + text(p.id || (einkaeufe.length + 1)));
            if (p.id) ekExtById[p.id] = extId;
            var ust = typeof EinkaufUst !== 'undefined' ? EinkaufUst.satz(p) : (p.ustSatz != null && p.ustSatz !== '' ? p.ustSatz : 'unklar');
            var lo = istObjekt(p.lagerort) ? p.lagerort : {};
            einkaeufe.push({
                ext_id: extId,
                datum: text(p.datum),
                marke: text(p.marke),
                artikeltyp: text(p.artikeltyp) || 'Sonstiges',
                groesse: text(p.groesse),
                beschreibung: text(p.beschreibung),
                einkaufspreis: Number(p.einkaufspreis) || 0,
                ustSatz: ust,
                artikelNr: text(p.artikelNr),
                einkaufsquelle: text(p.einkaufsquelle),
                anzahl: Number(p.anzahl) || 1,
                warenkategorie: text(p.warenkategorie),
                tags: Array.isArray(p.tags) ? p.tags.slice() : [],
                lagerort: { bereich: text(lo.bereich), regal: text(lo.regal), fach: text(lo.fach) },
                notizen: text(p.notizen)
            });
        });

        var verkaeufe = [];
        (opt.sales || []).forEach(function (s) {
            if (!aktiv(s)) return;
            var extId = extIdVonRecord(s) || ('stackr-vk-' + text(s.id || (verkaeufe.length + 1)));
            var item = {
                ext_id: extId,
                datum: text(s.datum),
                beschreibung: text(s.beschreibung),
                verkaufspreis: Number(s.verkaufspreis) || 0,
                verkaufsplattform: text(s.verkaufsplattform) || 'Sonstiges',
                versandkostenKaeufer: Number(s.versandkostenKaeufer) || 0,
                plattformgebuehrProzent: Number(s.plattformgebuehrProzent) || 0,
                versandkostenVerkaufer: Number(s.versandkostenVerkaufer) || 0,
                kaeufer: text(s.kaeufer),
                marke: text(s.marke),
                artikeltyp: text(s.artikeltyp),
                groesse: text(s.groesse),
                notizen: text(s.notizen)
            };
            if (s.purchaseId && ekExtById[s.purchaseId]) item.einkauf_ext_id = ekExtById[s.purchaseId];
            verkaeufe.push(item);
        });

        var ausgaben = [];
        (opt.expenses || []).forEach(function (e) {
            if (!aktiv(e)) return;
            var extId = extIdVonRecord(e) || ('stackr-au-' + text(e.id || (ausgaben.length + 1)));
            ausgaben.push({
                ext_id: extId,
                datum: text(e.datum),
                kategorie: text(e.kategorie),
                beschreibung: text(e.beschreibung),
                betrag: Number(e.betrag) || 0,
                ustSatz: e.ustSatz != null && e.ustSatz !== '' ? e.ustSatz : 'unklar',
                belegNr: text(e.belegNr || e.belegnummer),
                lieferant: text(e.lieferant),
                notizen: text(e.notizen)
            });
        });

        return {
            schema: SCHEMA,
            schemaVersion: SCHEMA_VERSION,
            firma: text(opt.firma),
            quelle: 'stackr-export',
            einkaeufe: einkaeufe,
            verkaeufe: verkaeufe,
            ausgaben: ausgaben
        };
    }

    function exportHerunterladen(opt) {
        var data = exportObjekt(opt);
        var datum = new Date().toLocaleDateString('sv-SE');
        Utils.downloadFile(JSON.stringify(data, null, 2), 'Stackr_Automation_' + datum + '.json', 'application/json;charset=utf-8');
        Utils.showToast('JSON-Bestand exportiert', 'success');
    }

    function beispielObjekt() {
        return {
            schema: SCHEMA,
            schemaVersion: SCHEMA_VERSION,
            firma: 'Muster Reselling',
            quelle: 'ki-vorbereitung',
            einkaeufe: [{
                ext_id: 'ek-2026-001',
                datum: '2026-03-05',
                marke: 'Nike',
                artikeltyp: 'Schuhe',
                groesse: '42',
                beschreibung: 'BEISPIEL - Air Max 90 White',
                einkaufspreis: 80.00,
                ustSatz: 0,
                einkaufsquelle: 'Privatkauf',
                tags: ['Sneaker', 'Vintage'],
                lagerort: { bereich: 'Regal A', regal: '1', fach: '2' }
            }],
            verkaeufe: [{
                ext_id: 'vk-2026-001',
                datum: '2026-03-12',
                einkauf_ext_id: 'ek-2026-001',
                beschreibung: 'BEISPIEL - Air Max 90 White',
                verkaufspreis: 149.90,
                verkaufsplattform: 'Vinted',
                versandkostenKaeufer: 4.99,
                gebuehrEur: 7.74,
                versandkostenVerkaufer: 4.99,
                kaeufer: 'Max Muster'
            }],
            ausgaben: [{
                ext_id: 'au-2026-001',
                datum: '2026-03-10',
                kategorie: 'Versand',
                beschreibung: 'BEISPIEL - Paketmarken',
                betrag: 23.80,
                ustSatz: 19,
                belegNr: 'RE-2026-001',
                lieferant: 'Beispiel Post GmbH'
            }]
        };
    }

    function beispielHerunterladen() {
        var json = JSON.stringify(beispielObjekt(), null, 2);
        Utils.downloadFile(json, 'stackr-automation-vorlage.json', 'application/json;charset=utf-8');
        Utils.showToast('JSON-Beispiel heruntergeladen', 'success');
    }

    // ── Dialog (Browser) ───────────────────────────────────────────────────────
    function oeffneDialog(d) {
        var body = '<div class="section">' +
            '<p style="color:var(--text-secondary);font-size:12px;margin-bottom:10px;line-height:1.5;">' +
            'Importiert eine versionierte JSON-Datei (<code>schemaVersion: 1</code>) mit Einkäufen, Verkäufen und Ausgaben in die aktive Firma <strong>' + esc(d.firma || '') + '</strong>. ' +
            'Datensätze landen immer offen (nie automatisch festgeschrieben); Dubletten über <code>ext_id</code> und gesperrte Perioden werden übersprungen.<br>' +
            '<em>Stackr sendet nie Daten an eine KI; was du in deine KI kopierst, entscheidest du.</em></p>' +
            '<div style="margin-bottom:10px;"><button type="button" class="btn btn-small" id="jautoVorlageBtn">JSON-Beispiel herunterladen</button></div>' +
            '<input type="file" accept=".json,application/json" id="jautoDatei" class="form-input"></div>' +
            '<div id="jautoVorschau" style="margin-top:12px;"></div>' +
            '<div class="form-actions"><button type="button" class="btn btn-primary" id="jautoGo" style="display:none;">Ausgewählte importieren</button></div>';

        App.showModal('JSON-Automation-Import (v1)', body, '<button type="button" class="btn" data-action="close-modal">Schließen</button>');

        var erg = null, dateiname = '';
        var goBtn = document.getElementById('jautoGo');
        var vorschauEl = document.getElementById('jautoVorschau');

        document.getElementById('jautoVorlageBtn').addEventListener('click', beispielHerunterladen);
        document.getElementById('jautoDatei').addEventListener('change', function (e) {
            var file = e.target.files && e.target.files[0];
            if (!file) return;
            dateiname = file.name;
            if (file.size > MAX_DATEI_BYTES) {
                erg = { ok: false, kopfFehler: ['Datei zu groß (maximal 5 MB erlaubt)'], zeilen: [], fehler: [] };
                vorschauEl.innerHTML = vorschauHtml(erg);
                goBtn.style.display = 'none';
                return;
            }
            var reader = new FileReader();
            reader.onload = function (ev) {
                erg = pruefen(String(ev.target.result || ''), {
                    firma: d.firma,
                    heute: d.heute,
                    gesperrt: d.gesperrt,
                    ustPflicht: d.ustPflicht,
                    kategorien: d.kategorien,
                    normUstSatz: d.normUstSatz,
                    purchases: d.store.getAllPurchasesRaw(),
                    sales: d.store.getAllSalesRaw(),
                    expenses: d.store.getAllExpensesRaw()
                });
                vorschauEl.innerHTML = vorschauHtml(erg);
                vorschauEl.querySelectorAll('.jauto-fehlerdatei').forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        Utils.downloadFile(K.fehlerCsv(nichtImportiert(erg)), 'import-fehler.csv', 'text/csv;charset=utf-8');
                    });
                });
                vorschauEl.querySelectorAll('.jauto-dup').forEach(function (cb) {
                    cb.addEventListener('change', function () {
                        erg.zeilen.forEach(function (z) { if (z.key === cb.dataset.key) z.importieren = cb.checked; });
                        var cnt = erg.zeilen.filter(function (z) { return z.importieren; }).length;
                        goBtn.style.display = cnt > 0 ? '' : 'none';
                    });
                });
                var anzahlNeu = erg.zeilen.filter(function (z) { return z.importieren; }).length;
                goBtn.style.display = erg.ok && anzahlNeu > 0 ? '' : 'none';
            };
            reader.readAsText(file, 'utf-8');
        });

        goBtn.addEventListener('click', function () {
            if (!erg || !erg.ok) return;
            var res = anlegen(erg, d.store, { dateiname: dateiname });
            App.closeModal();
            Utils.showToast('JSON-Import: ' + res.einkauf + ' Einkäufe, ' + res.verkauf + ' Verkäufe, ' + res.ausgaben + ' Ausgaben importiert', 'success');
            if (typeof d.nachImport === 'function') d.nachImport(res);
        });
    }

    return {
        SCHEMA: SCHEMA,
        SCHEMA_VERSION: SCHEMA_VERSION,
        MAX_DATENSAETZE: MAX_DATENSAETZE,
        MAX_DATEI_BYTES: MAX_DATEI_BYTES,
        pruefen: pruefen,
        anlegen: anlegen,
        vorschauHtml: vorschauHtml,
        nichtImportiert: nichtImportiert,
        exportObjekt: exportObjekt,
        exportHerunterladen: exportHerunterladen,
        beispielObjekt: beispielObjekt,
        beispielHerunterladen: beispielHerunterladen,
        oeffneDialog: oeffneDialog
    };
})();
if (typeof window !== 'undefined') window.JsonAutomationImport = JsonAutomationImport;
