// USt-Satz bei Einkaeufen: Pflichtfeld in den Anlege-Pfaden, CSV-Import ohne Abbruch,
// gleiche Regel in allen Rechenstellen. Entscheidung User 2026-11-28 (Variante A):
// ohne Satz = unklar, keine Vorsteuer; Pflicht-Auswahl 19/7/0 ohne Vorauswahl in
// Lager-Neuanlage (lager/page.js), Buchungen-Erfassung (js/buchungen.js) und Lager-CSV-Import.
//
// Laedt den echten Code (js/einkauf-ust.js, js/import-*.js, js/buchungen.js, lager/page.js-Funktion,
// js/steuer-berechnung.js, js/gbr.js-frei) in vm-Kontexte; DOM, Store und Utils sind Attrappen.
// Strikte Vergleiche. Erfundene Beispieldaten.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ladeModule } = require('./_lade-module');

let pass = 0, total = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { console.error('✗ FAIL ' + name); process.exitCode = 1; }
}

// ── Schein-DOM: Elemente entstehen bei Bedarf, Listener werden gesammelt ─────────
function dom() {
    const el = {};
    const get = id => el[id] || (el[id] = {
        id, value: '', checked: false, innerHTML: '', textContent: '', style: {}, dataset: {}, files: [],
        _h: {}, addEventListener(t, f) { this._h[t] = f; }, focus() {}, querySelectorAll: () => []
    });
    return { el, document: { getElementById: get, querySelectorAll: () => [], createElement: () => get('_neu') }, get };
}
const klick = (d, id) => d.get(id)._h.click();

// ── 1) Kern: satz / norm / selectHtml / pflicht ─────────────────────────────────
const E = ladeModule(['js/einkauf-ust.js']).EinkaufUst;
check('satz: fehlt -> unklar', E.satz({}) === 'unklar');
check("satz: '' / null / 'abc' -> unklar", E.satz({ ustSatz: '' }) === 'unklar' && E.satz({ ustSatz: null }) === 'unklar' && E.satz({ ustSatz: 'abc' }) === 'unklar');
check("satz: 0 und '0' bleiben 0", E.satz({ ustSatz: 0 }) === 0 && E.satz({ ustSatz: '0' }) === 0);
check("satz: '7' -> 7, 19 -> 19", E.satz({ ustSatz: '7' }) === 7 && E.satz({ ustSatz: 19 }) === 19);
check('satz: Bulk mwst_satz zaehlt, wenn ustSatz fehlt', E.satz({ mwst_satz: 7 }) === 7 && E.satz({ ustSatz: 19, mwst_satz: 0 }) === 19);
check("norm: '19', '7 %', '0', '19,0' gueltig", E.norm('19') === 19 && E.norm('7 %') === 7 && E.norm('0') === 0 && E.norm('19,0') === 19);
check("norm: '', '16', 'x', null ungueltig", E.norm('') === null && E.norm('16') === null && E.norm('x') === null && E.norm(null) === null);
const sel = E.selectHtml('f', '');
check('selectHtml: ohne Wert ist "Bitte wählen" ausgewaehlt (keine Vorauswahl eines Satzes)',
    /<option value="" selected disabled>Bitte wählen<\/option>/.test(sel) && !/value="(19|7|0)" selected/.test(sel));
check('selectHtml: 0-%-Option passt fuer Privatkaeufe', sel.includes('0 % / ohne Vorsteuer (z. B. Privatkauf)'));
check('selectHtml: vorhandener Satz 7 wird gezeigt', /value="7" selected/.test(E.selectHtml('f', 7)));
check('pflicht: Regelbesteuerung ja, Kleinunternehmer nein (ohne SteuerStatus ueber ustMode)',
    E.pflicht('2026-01-01', { ustMode: 'regel' }) === true && E.pflicht('2026-01-01', { ustMode: 'klein' }) === false);
check('feldHtml: Kleinunternehmer -> kein Feld', E.feldHtml('f', '', '2026-01-01', { ustMode: 'klein' }) === '');

// ── 2) Lager-CSV-Import: fehlender/ungueltiger Satz bricht nicht ab ────────────
const L = ladeModule(['js/einkauf-ust.js', 'js/import-kern.js', 'js/import-lager.js']);
const MAP = { datum: 'Datum', marke: 'Marke', einkaufspreis: 'EK', ustSatz: 'USt' };
const zeile = (o) => Object.assign({ Datum: '2026-03-01', Marke: 'X', EK: '10', USt: '' }, o);
let erg = L.LagerImport.einkaufsZeilen([
    zeile({ Marke: 'A', USt: '19' }), zeile({ Marke: 'B', USt: '7 %' }), zeile({ Marke: 'C', USt: '0' }),
    zeile({ Marke: 'D', USt: '' }), zeile({ Marke: 'E', USt: 'voll' })
], MAP, { datum: '2026-03-01', ustPflicht: () => true });
check('CSV: alle 5 Zeilen importierbar, nichts uebersprungen', erg.zeilen.length === 5 && erg.fehler.length === 0);
check('CSV: Saetze 19/7/0 am Datensatz', erg.zeilen[0].row.ustSatz === 19 && erg.zeilen[1].row.ustSatz === 7 && erg.zeilen[2].row.ustSatz === 0);
check('CSV: leer/ungueltig -> kein ustSatz (= unklar)', !('ustSatz' in erg.zeilen[3].row) && !('ustSatz' in erg.zeilen[4].row));
let hw = L.LagerImport.hinweise(erg);
check('CSV: 2 Hinweise mit Zeilennummer (Zeile 5 fehlt, Zeile 6 ungueltig)', hw.length === 2 && hw[0].zeile === 5 && hw[1].zeile === 6);
check('CSV: Hinweistexte nennen fehlt / ungueltigen Wert', hw.length === 2 && hw[0].grund.startsWith('USt-Satz fehlt') && hw[1].grund.includes('„voll“ ungültig'));
check('CSV: Vorschau zeigt den Hinweisblock', L.LagerImport.vorschauHtml(erg).includes('2 Zeile(n) ohne gültigen USt-Satz'));
check('CSV: Ergebnisbericht zeigt den Hinweisblock', L.LagerImport.berichtHtml(erg, 'x').includes('2 Zeile(n) ohne gültigen USt-Satz'));
check('CSV: Hinweise sind keine "nicht importiert"-Zeilen', L.LagerImport.nichtImportiert(erg).length === 0);
// Kleinunternehmer-Zeile: kein Hinweis
erg = L.LagerImport.einkaufsZeilen([zeile({ USt: '' })], MAP, { datum: '2026-03-01', ustPflicht: () => false });
check('CSV: Kleinunternehmer ohne Satz -> kein Hinweis', L.LagerImport.hinweise(erg).length === 0);
// Ohne USt-Spalte: jede Zeile kommt mit Hinweis an
erg = L.LagerImport.einkaufsZeilen([zeile({}), zeile({ Marke: 'Y' })], { datum: 'Datum', marke: 'Marke', einkaufspreis: 'EK' }, { datum: '2026-03-01', ustPflicht: () => true });
check('CSV: ohne USt-Spalte importiert, 2 Hinweise', erg.zeilen.length === 2 && L.LagerImport.hinweise(erg).length === 2);
// Abgewaehlte Dublette meldet keinen Hinweis
erg = L.LagerImport.einkaufsZeilen([zeile({})], MAP, { datum: '2026-03-01', ustPflicht: () => true,
    bestand: [{ datum: '2026-03-01', marke: 'X', einkaufspreis: 10 }] });
check('CSV: Dublette (abgewaehlt) -> kein Hinweis', erg.zeilen[0].dublette === true && L.LagerImport.hinweise(erg).length === 0);
// Einzeilen-Export traegt den Satz, leer bei unklar
const ex = L.LagerImport.einzeilenExport([{ id: '1', datum: '2026-01-01', einkaufspreis: 5, ustSatz: 7 }, { id: '2', datum: '2026-01-01', einkaufspreis: 5 }], []);
check('Export: letzte Spalte USt-Satz, 7 bzw. leer', ex.kopf[ex.kopf.length - 1] === 'USt-Satz' && ex.zeilen[0][22] === 7 && ex.zeilen[1][22] === '');

// Buchungen-CSV (gleiche Regel)
const B = ladeModule(['js/einkauf-ust.js', 'js/import-kern.js', 'js/import-lager.js', 'js/import-buchungen.js']);
erg = B.BuchungenImport.einkaufsZeilen([['2026-03-01', 'A', '10', '19'], ['2026-03-02', 'B', '10', '']],
    { datum: 0, marke: 1, einkaufspreis: 2, ustSatz: 3 }, { ustPflicht: () => true });
check('Buchungen-CSV: Satz 19 uebernommen, leere Zeile importiert mit Hinweis',
    erg.zeilen.length === 2 && erg.zeilen[0].row.ustSatz === 19 && !('ustSatz' in erg.zeilen[1].row) && B.LagerImport.hinweise(erg).length === 1);

// ── 3) Anlege-Pfad Buchungen-Erfassung (js/buchungen.js) ───────────────────────
function buchungen(settings) {
    const d = dom(), gespeichert = [], toasts = [];
    const Store = new Proxy({
        getSettings: () => settings, savePurchase: p => { gespeichert.push(p); return p; },
        generateId: () => 'sess1'
    }, { get: (t, k) => k in t ? t[k] : (/^[A-Z_]+$/.test(String(k)) ? [] : () => []) });
    const Utils = { showToast: (m, t) => toasts.push([t, m]), todayISO: () => '2026-11-28', escapeHtml: s => String(s),
        getDateInputValue: id => d.get(id).value, formatCurrency: n => String(n) };
    const ctx = ladeModule(['js/einkauf-ust.js', 'js/buchungen.js'], { Store, Utils, document: d.document, App: {}, confirm: () => true });
    const Bu = ctx.Buchungen;
    Bu._renderTab = () => {}; Bu._refreshSessionItemsTable = () => {};
    Bu._sessionItems = []; Bu._sessionMeta = null;
    Bu._bindEinkaufForm();
    d.get('sess_datum').value = '2026-11-28';
    return { d, Bu, gespeichert, toasts };
}
const REGEL = { ustMode: 'regel' };
let w = buchungen(REGEL);
w.d.get('item_marke').value = 'Nike'; w.d.get('item_preis').value = '20'; w.d.get('item_anzahl').value = '2';
w.d.get('item_ustSatz').value = '';
klick(w.d, 'addItemBtn');
check('Buchungen: ohne Satz -> Artikel nicht aufgenommen, Warnung', w.Bu._sessionItems.length === 0 && w.toasts.some(t => t[0] === 'warning' && /USt-Satz/.test(t[1])));
w.d.get('item_ustSatz').value = '0';
klick(w.d, 'addItemBtn');
klick(w.d, 'saveSessionBtn');
check('Buchungen: Satz 0 gewaehlt -> 2 Datensaetze mit ustSatz 0', w.gespeichert.length === 2 && w.gespeichert.every(p => p.ustSatz === 0));
// Kleinunternehmer: Feld existiert nicht (feldHtml leer) -> ausFeld undefined -> kein Satz, keine Warnung
w = buchungen({ ustMode: 'klein' });
delete w.d.el.item_ustSatz;
w.d.get('item_marke').value = 'Nike'; w.d.get('item_preis').value = '20';
const getOrig = w.d.document.getElementById;
w.d.document.getElementById = id => id === 'item_ustSatz' ? null : getOrig(id);
klick(w.d, 'addItemBtn'); klick(w.d, 'saveSessionBtn');
check('Buchungen: Kleinunternehmer ohne Feld -> gespeichert, ohne ustSatz', w.gespeichert.length === 1 && !('ustSatz' in w.gespeichert[0]));
// Bearbeiten-Dialog: Altdaten ohne Satz werden nicht mehr still auf 19 % vorbelegt
const bsrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'buchungen.js'), 'utf8');
check('Bearbeiten-Dialog: kein 19-%-Default mehr (EinkaufUst.selectHtml, kein "?? 19")',
    bsrc.includes("EinkaufUst.selectHtml('ep_ustSatz', EinkaufUst.satz(p) === 'unklar' ? '' : EinkaufUst.satz(p))") && !bsrc.includes("document.getElementById('ep_ustSatz').value) ?? 19"));

// ── 4) Anlege-Pfad Lager-Neuanlage (lager/page.js, openNeuArtikelModal) ─────────
const psrc = fs.readFileSync(path.join(__dirname, '..', 'lager', 'page.js'), 'utf8');
const fnSrc = psrc.slice(psrc.indexOf('function openNeuArtikelModal()'), psrc.indexOf('// ── Kategorien verwalten'));
function lagerNeu(settings) {
    const d = dom(), gespeichert = [], toasts = [], modale = [];
    const Store = new Proxy({ getSettings: () => settings, savePurchase: p => { gespeichert.push(p); return p; }, isArtikelNrTaken: () => false },
        { get: (t, k) => k in t ? t[k] : (/^[A-Z_]+$/.test(String(k)) ? [] : () => []) });
    const Utils = { showToast: (m, t) => toasts.push([t, m]), todayISO: () => '2026-11-28', escapeHtml: s => String(s),
        getDateInputValue: id => d.get(id).value };
    const ctx = ladeModule(['js/einkauf-ust.js'], {
        Store, Utils, document: d.document, localStorage: { getItem: () => null, setItem() {} },
        App: { showModal: (t, b) => modale.push(b), closeModal() {} },
        Lager: { _farbenFieldHtml: () => '', _bindFarbenPicker() {}, _getFarben: () => [], _filters: {} },
        renderPage() {}
    });
    vm.runInContext(fnSrc, ctx);
    ctx.openNeuArtikelModal();
    d.get('neu_datum').value = '2026-11-28'; d.get('neu_marke').value = 'Levis'; d.get('neu_preis').value = '12';
    return { d, gespeichert, toasts, modal: modale[0] || '' };
}
w = lagerNeu(REGEL);
check('Lager-Neuanlage: Pflichtfeld USt-Satz im Formular, ohne Vorauswahl',
    w.modal.includes('id="neu_ustSatz"') && w.modal.includes('USt-Satz der Rechnung *') && !/neu_ustSatz[^>]*>[\s\S]*?value="(19|7|0)" selected/.test(w.modal.slice(w.modal.indexOf('neu_ustSatz'), w.modal.indexOf('neu_ustSatz') + 600)));
klick(w.d, 'saveNeuArtikel');
check('Lager-Neuanlage: ohne Satz -> nicht gespeichert, Warnung', w.gespeichert.length === 0 && w.toasts.some(t => t[0] === 'warning' && /USt-Satz/.test(t[1])));
w.d.get('neu_ustSatz').value = '19';
klick(w.d, 'saveNeuArtikel');
check('Lager-Neuanlage: Satz 19 -> gespeichert mit ustSatz 19', w.gespeichert.length === 1 && w.gespeichert[0].ustSatz === 19);
// §25a: differenzbesteuert ohne Wahl -> 0, mit 19 -> Widerspruch
w = lagerNeu(REGEL);
w.d.get('neu_differenzbesteuert').checked = true;
klick(w.d, 'saveNeuArtikel');
check('Lager-Neuanlage: §25a ohne Wahl -> ustSatz 0', w.gespeichert.length === 1 && w.gespeichert[0].ustSatz === 0);
w = lagerNeu(REGEL);
w.d.get('neu_differenzbesteuert').checked = true; w.d.get('neu_ustSatz').value = '19';
klick(w.d, 'saveNeuArtikel');
check('Lager-Neuanlage: §25a mit 19 % -> abgelehnt', w.gespeichert.length === 0);
w = lagerNeu({ ustMode: 'klein' });
check('Lager-Neuanlage: Kleinunternehmer -> kein Feld', !w.modal.includes('id="neu_ustSatz"'));
const origK = w.d.document.getElementById;
w.d.document.getElementById = id => id === 'neu_ustSatz' ? null : origK(id);
klick(w.d, 'saveNeuArtikel');
check('Lager-Neuanlage: Kleinunternehmer gespeichert ohne ustSatz', w.gespeichert.length === 1 && !('ustSatz' in w.gespeichert[0]));

// ── 4b) Wechsel Kleinunternehmer -> Regelbesteuerung (echtes js/steuerstatus.js) ───────
const KS = ladeModule(['js/steuerstatus.js', 'js/einkauf-ust.js']);
const wechsel = KS.SteuerStatus.wechsel({ ustMode: 'klein' }, 'regel', '2026-07-01');
check('Wechsel: vor dem Stichtag kein Pflichtfeld, ab dem Stichtag Pflicht',
    KS.EinkaufUst.pflicht('2026-06-30', wechsel) === false && KS.EinkaufUst.pflicht('2026-07-01', wechsel) === true);
const wl = KS.EinkaufUst.ohneSatz([
    { id: 'vor', datum: '2026-03-01', einkaufspreis: 10 },
    { id: 'nach', datum: '2026-08-01', einkaufspreis: 10 },
    { id: 'gestempelt', datum: '2026-08-02', einkaufspreis: 10, ustBehandlung: 'klein' }
], wechsel);
check('Wechsel: Liste zeigt nur den Einkauf ab Stichtag (KU-Zeitraum und KU-Stempel bleiben draussen)',
    wl.length === 1 && wl[0].id === 'nach');
check('Wechsel: vorher als KU ohne Liste', KS.EinkaufUst.ohneSatz([{ id: 'x', datum: '2026-08-01', einkaufspreis: 10 }], { ustMode: 'klein' }).length === 0);

// ── 4c) Excel-Datenvorlage (js/import-excel-vorlage.js): Spalte USt-Satz ──────────
const XV = ladeModule(['js/einkauf-ust.js', 'js/import-kern.js', 'js/import-lager.js', 'js/import-excel-vorlage.js']);
const XS = XV.ExcelVorlageImport.SPALTEN.einkauf;
check('Excel-Vorlage: letzte Einkaufsspalte "USt-Satz (19/7/0)", Beispiel 0', XS[XS.length - 1].titel === 'USt-Satz (19/7/0)' && XS[XS.length - 1].beispiel === '0' && XS.length === 10);
const xkopf = XS.map(s => s.titel);
const xek = (ust) => ['2026-03-01', 'Nike', 'Schuhe', '42', 'Air', '80', '1', 'Privatkauf', '', ust];
let xe = XV.ExcelVorlageImport.einkaeufe([xkopf, xek('19'), xek('0'), xek(''), xek('voll')], { heute: '2026-11-28', ustPflicht: () => true });
check('Excel: 4 Zeilen importiert, keine uebersprungen', xe.zeilen.length === 4 && xe.fehler.length === 0);
check('Excel: Saetze 19 / 0 am Einkauf, leer/ungueltig ohne ustSatz',
    xe.zeilen[0].purchase.ustSatz === 19 && xe.zeilen[1].purchase.ustSatz === 0 && !('ustSatz' in xe.zeilen[2].purchase) && !('ustSatz' in xe.zeilen[3].purchase));
const xb = XV.ExcelVorlageImport.bericht([{ blatt: 'Einkäufe', erg: xe }]);
const xh = XV.LagerImport.hinweise(xb);
check('Excel: Bericht nennt Zeile 4 (fehlt) und 5 (ungueltig) mit Blattname',
    xh.length === 2 && xh[0].zeile === 4 && xh[1].zeile === 5 && xh[0].grund.startsWith('Einkäufe: USt-Satz fehlt') && xh[1].grund.includes('„voll“'));
check('Excel: Ergebnisfenster zeigt den Hinweisblock', XV.LagerImport.berichtHtml(xb, 'x').includes('2 Zeile(n) ohne gültigen USt-Satz'));
// Alte Vorlage ohne Spalte: importierbar, Hinweis je Zeile
xe = XV.ExcelVorlageImport.einkaeufe([xkopf.slice(0, 9), xek('').slice(0, 9)], { heute: '2026-11-28', ustPflicht: () => true });
check('Excel: alte Vorlage (9 Spalten) bleibt importierbar, mit Hinweis', xe.zeilen.length === 1 && XV.LagerImport.hinweise(xe).length === 1);
// Kleinunternehmer: kein Hinweis
xe = XV.ExcelVorlageImport.einkaeufe([xkopf, xek('')], { heute: '2026-11-28', ustPflicht: () => false });
check('Excel: Kleinunternehmer ohne Satz -> kein Hinweis', XV.LagerImport.hinweise(xe).length === 0);
// Flache Liste mit MwSt-Spalte
xe = XV.ExcelVorlageImport.flach([['Kaufdatum', 'Was', 'Einkauf', 'Verkauf', 'MwSt'], ['2026-03-01', 'Jacke', '10', '', '7'], ['2026-03-02', 'Hose', '5', '', '']],
    { heute: '2026-11-28', ustPflicht: () => true });
check('Excel flach: MwSt-Spalte erkannt (7), leer -> Hinweis', xe.zeilen[0].purchase.ustSatz === 7 && XV.LagerImport.hinweise(xe).length === 1);
const asrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
check('Excel: Ergebnisfenster auch bei nur Hinweisen (app.js)', asrc.includes('if (nicht || LagerImport.hinweise(bericht).length) LagerImport.zeigeBericht('));

// ── 5) Rechenstellen stimmen ueberein: ohne Satz ueberall 0 Vorsteuer ──────────
const S = ladeModule(['js/einkauf-ust.js', 'js/steuer-berechnung.js']).SteuerBerechnung;
const np = S.nettoPurchases([{ einkaufspreis: 119, anzahl: 1, ustSatz: 19 }, { einkaufspreis: 119, anzahl: 2 }]);
check('SteuerBerechnung (EUER/Bilanz): ohne Satz netto = brutto, ust nur aus 19-%-Einkauf (19)', np.brutto === 357 && np.netto === 338 && np.ust === 19);
const dsrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'datev.js'), 'utf8');
check('DATEV: Kontenwahl ueber EinkaufUst.satz (unklar -> Wareneingang ohne Vorsteuer)', dsrc.includes('var ustSatz = EinkaufUst.satz(p);'));
// Kein Rest des 19-%-Fallbacks fuer Einkaeufe in den Rechenmodulen
['js/vorsteuer.js', 'js/ustvoranmeldung.js', 'js/gbr.js', 'js/datev.js', 'js/steuer-berechnung.js'].forEach(f => {
    const t = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    check(f + ': kein "p.ustSatz ... : 19"-Fallback mehr', !/p\.ustSatz[^;\n]*:\s*19\b/.test(t));
});

console.log('\n' + pass + '/' + total + ' Tests bestanden ' + (pass === total ? '✅' : '❌'));
