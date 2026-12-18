// Format-Validator fuer den Verkaufsimport, Version 1 (Spec docs/superpowers/specs/2026-12-13-verkaufsimport-crosso-extension-design.md).
// Reiner Validator ohne I/O: kein Supabase, kein fetch, kein Zugriff auf Verbindungs-Codes.
//
// Zahlen- und Datumsregeln sind eine KOPIE aus js/import-kern.js (ImportKern.zahl, ImportKern.datum).
// Grund: js/import-kern.js exportiert nur window.ImportKern und laesst sich in Node nicht laden.
// Bei Aenderung dort hier nachziehen; test/test-verkauf-format.js prueft die Faelle.
'use strict';

const ERLAUBTE_ARTEN = ['verkauf', 'einkauf'];
const ERLAUBTE_STATUS = ['offen', 'abgeschlossen', 'storniert', 'erstattet'];
const ERLAUBTE_WAEHRUNG = 'EUR';

// Kopie von ImportKern.zahl (js/import-kern.js). leer: Rueckgabe bei leerer/ungueltiger Eingabe.
function zahl(v, leer) {
    const fallback = leer === undefined ? 0 : leer;
    if (typeof v === 'number') return isFinite(v) ? v : fallback;
    if (v == null || v === '') return fallback;
    let s = String(v).replace(/[^\d.,\-]/g, '');
    if (!s) return fallback;
    if (s.indexOf(',') > -1 && s.indexOf('.') > -1) {
        s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (s.indexOf(',') > -1) {
        s = s.replace(',', '.');
    }
    const n = parseFloat(s);
    return isNaN(n) ? fallback : n;
}

// Kopie von ImportKern.datum (js/import-kern.js), ohne Date-Zweig (JSON kommt als Text oder Zahl).
function _iso(y, m, d) {
    const t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
function datum(v) {
    if (v == null || v === '') return null;
    const s = String(v).trim();
    if (!s) return null;
    let m;
    if (/^\d{5}(\.\d+)?$/.test(s)) {
        const d = new Date(Math.round((parseFloat(s) - 25569) * 86400000));
        return _iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/);
    if (m) return _iso(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2}|\d{4})(?!\d)/);
    if (m) {
        const a = +m[1], b = +m[2], y = m[3].length === 2 ? 2000 + (+m[3]) : +m[3];
        let tag = a, mon = b;
        if (b > 12 && a <= 12) { tag = b; mon = a; }
        return _iso(y, mon, tag);
    }
    return null;
}

function text(v) {
    return v == null ? '' : String(v).trim();
}

// Einen Datensatz pruefen. Gibt { satz } oder { grund } zurueck.
function pruefeSatz(roh) {
    if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return { grund: 'Datensatz ist kein Objekt' };

    const art = text(roh.art);
    if (!ERLAUBTE_ARTEN.includes(art)) return { grund: 'art muss verkauf oder einkauf sein' };

    const plattform = text(roh.plattform);
    if (!plattform) return { grund: 'plattform fehlt' };

    const externeId = text(roh.externeId);
    if (!externeId) return { grund: 'externeId fehlt' };

    const status = text(roh.status);
    if (!ERLAUBTE_STATUS.includes(status)) return { grund: 'status ungueltig' };

    const tag = datum(roh.datum);
    if (!tag) return { grund: 'Datum ungueltig (erwartet YYYY-MM-DD oder TT.MM.JJJJ)' };

    const waehrung = text(roh.waehrung) || ERLAUBTE_WAEHRUNG;
    if (waehrung !== ERLAUBTE_WAEHRUNG) return { grund: 'Fremdwaehrung ' + waehrung + ' wird nicht unterstuetzt' };

    const preis = zahl(roh.preis, null);
    if (preis === null || preis <= 0) return { grund: 'preis fehlt oder ist nicht groesser 0' };

    // Optionale Betraege: fehlt = 0, ungueltig = Zeilenfehler.
    const betrag = (feld) => {
        if (roh[feld] === undefined || roh[feld] === null || roh[feld] === '') return 0;
        const n = zahl(roh[feld], null);
        return n === null || n < 0 ? null : n;
    };
    const gebuehr = betrag('gebuehr');
    if (gebuehr === null) return { grund: 'gebuehr ungueltig' };
    const versandKaeufer = betrag('versandKaeufer');
    if (versandKaeufer === null) return { grund: 'versandKaeufer ungueltig' };
    const versandVerkaeufer = betrag('versandVerkaeufer');
    if (versandVerkaeufer === null) return { grund: 'versandVerkaeufer ungueltig' };

    const satz = {
        art, plattform, konto: text(roh.konto), externeId, artikelId: text(roh.artikelId),
        datum: tag, status, titel: text(roh.titel), marke: text(roh.marke), groesse: text(roh.groesse),
        waehrung: ERLAUBTE_WAEHRUNG, preis, versandKaeufer, versandVerkaeufer, gebuehr, artikelNr: text(roh.artikelNr),
    };
    // Unbekannte Felder fallen weg: der Datensatz wird nur aus den bekannten Feldern neu aufgebaut.
    return { satz: satz };
}

// Ganze Lieferung pruefen. Struktur-Fehler (version, datensaetze) machen die Lieferung ungueltig;
// Zeilenfehler werden einzeln gemeldet, gueltige Zeilen bleiben in datensaetze.
function validiereLieferung(body) {
    const fehler = [];
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return { gueltig: false, datensaetze: [], fehler: [{ index: -1, grund: 'Lieferung ist kein Objekt' }] };
    }
    if (body.version !== 1) {
        return { gueltig: false, datensaetze: [], fehler: [{ index: -1, grund: 'version muss 1 sein' }] };
    }
    if (!Array.isArray(body.datensaetze)) {
        return { gueltig: false, datensaetze: [], fehler: [{ index: -1, grund: 'datensaetze muss eine Liste sein' }] };
    }
    const datensaetze = [];
    body.datensaetze.forEach(function (roh, index) {
        const r = pruefeSatz(roh);
        if (r.satz) datensaetze.push(r.satz);
        else fehler.push({ index: index, grund: r.grund });
    });
    return { gueltig: true, datensaetze: datensaetze, fehler: fehler };
}

module.exports = { validiereLieferung };
