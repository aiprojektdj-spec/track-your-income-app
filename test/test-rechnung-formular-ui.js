// node test/test-rechnung-formular-ui.js — neues Rechnungsformular (Task 5b)
// 1) RechPruefung (aus buildInvoiceObject herausgeloest): gleiche Ergebnisse wie das alte Formular
// 2) Handy-Schritte: Weiter nur, wenn das Pflichtfeld des Schritts stimmt
// 3) Fertigstellen sperrt bei Betrag 0 / ohne Positionen (RechFormular)
// 4) Aufbau (render): Schritte, Labels, keine Inline-Styles, Escaping; Einbindung in index.html/app-loader; CSS-Klammern
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ladeModule } = require('./_lade-module');
const wurzel = path.join(__dirname, '..');
const lies = (p) => fs.readFileSync(path.join(wurzel, p), 'utf8');

const kunden = [
    { id: 'k1', firma: 'Muster <b>GmbH</b>', strasse: 'S 1', plz: '12345', ort: 'O', kundennummer: 'K-001', land: 'DE' },
    { id: 'k2', firma: 'Ohne Adresse' },
    { id: 'kfr', firma: 'Societe', strasse: 'Rue 1', plz: '75001', ort: 'Paris', land: 'FR', ustIdNr: 'FR123' },
    { id: 'kus', firma: 'Inc', strasse: 'Main 1', plz: '10001', ort: 'NYC', land: 'US' }
];
const speicher = {};
let zaehler = 0, id = 0;
const Store = {
    _rechGet: (k) => speicher[k] ? JSON.parse(JSON.stringify(speicher[k])) : undefined,
    _rechSet: (k, v) => { speicher[k] = JSON.parse(JSON.stringify(v)); },
    _isReadonlyCompany: () => false, _stampRecord: (r) => r, isPeriodLocked: () => false,
    generateId: () => 'id' + (++id),
    getSettings: () => ({ ustMode: 'regel', ustId: 'DE123' }),
    getRechCustomers: () => kunden,
    getRechUnternehmen: () => ({ steuernummer: '1/2/3', ustId: 'DE123', adresse: 'A 1', plz: '1', ort: 'O' }),
    getRechEntwuerfe: () => (speicher.dokumente || []).filter(d => d.status === 'entwurf' && !d.geloescht),
    getPurchases: () => [{ id: 'a1', status: 'verfuegbar', marke: 'Nike', artikeltyp: 'Hose', differenzbesteuert: true }],
    async nextRechInvoiceNumber() { return 'RE-2026-' + String(++zaehler).padStart(3, '0'); },
    saveRechInvoice: (d) => d
};
const Utils = {
    escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    todayISO: () => '2026-12-11'
};
const c = ladeModule(['js/rechnung-summen.js', 'rechnungen/js/rechnung-pruefung.js', 'rechnungen/js/rechnung-formular.js', 'rechnungen/js/rechnung-formular-ui.js'], { Store, Utils });
const P = c.RechPruefung, U = c.RechFormularUi;
const pos = (o) => Object.assign({ beschreibung: 'Arbeit', menge: 1, einzelpreis: 100, mwstSatz: 19 }, o || {});
const unternehmen = { steuernummer: '1/2/3', ustId: 'DE123', adresse: 'A 1', plz: '1', ort: 'O' };
const ctx = (o) => Object.assign({ kunde: kunden[0], unternehmen, ustId: 'DE123', isKlein: false, belege: [], nummerPruefen: false }, o || {});
const pruefe = (dok, o) => P.pruefe(Object.assign({ typ: 'rechnung', kundeId: 'k1', positionen: [pos()], nummer: '', id: 'x' }, dok), ctx(o));
const istLeer = (r, m) => assert.strictEqual(r.length, 0, m + ': ' + JSON.stringify(r)); // Arrays aus dem vm-Kontext: kein deepStrictEqual
const ersterText = (r) => r.length ? r[0].text : '';

// ---- 1) Pruefroutine: dieselben Faelle wie buildInvoiceObject vorher
istLeer(pruefe({}), 'gueltige Rechnung');
assert.ok(/Kundenadresse unvollst/.test(ersterText(pruefe({}, { kunde: kunden[1] }))), 'Kundenadresse');
assert.ok(/Keine Steuernummer/.test(ersterText(pruefe({}, { unternehmen: { adresse: 'A', plz: '1', ort: 'O' } }))), 'Steuernummer');
assert.ok(/Deine Anschrift/.test(ersterText(pruefe({}, { unternehmen: { steuernummer: '1' } }))), 'eigene Anschrift');
istLeer(pruefe({ typ: 'angebot' }, { kunde: kunden[1], unternehmen: {} }), 'Angebot braucht die Paragraf-14-Angaben nicht');
assert.ok(/Beschreibung der Leistung/.test(ersterText(pruefe({ positionen: [pos({ beschreibung: '' })] }))), 'Beschreibung');
assert.ok(/Mindestens eine Position/.test(ersterText(pruefe({ positionen: [] }))), 'ohne Position');
let r = pruefe({ positionen: [pos(), pos({ menge: -1, _zeile: 4 })] });
assert.ok(/^Position 4: Menge und Einzelpreis/.test(r[0].text) && r[0].feld.zeile === 4 && r[0].feld.spalte === 'menge', 'Zahlenbereich mit Zeilennummer der Ansicht');
r = pruefe({ positionen: [pos({ mwstSatz: 0 })] }, { kunde: kunden[2] });
assert.ok(/„Art des Umsatzes“/.test(r[0].text) && r[0].feld.spalte === 'igart', 'EU-B2B 0 % ohne Art des Umsatzes');
istLeer(pruefe({ positionen: [pos({ mwstSatz: 0, igArt: 'ware' })] }, { kunde: kunden[2] }), 'EU-B2B mit Art des Umsatzes');
r = pruefe({ positionen: [pos({ mwstSatz: 19, igArt: 'ware' })] }, { kunde: kunden[2] });
assert.ok(/Reverse-Charge/.test(r[0].text) && r[0].feld.spalte === 'mwst', 'Reverse Charge mit deutscher USt');
assert.ok(/USt-IdNr\. ist Pflichtangabe/.test(ersterText(pruefe({ positionen: [pos({ mwstSatz: 0, igArt: 'ware' })] }, { kunde: kunden[2], ustId: '' }))), 'eigene USt-IdNr. bei EU-B2B');
r = pruefe({ positionen: [pos({ mwstSatz: 0 })] });
assert.ok(/Grund der Steuerbefreiung/.test(r[0].text) && r[0].feld.art === 'steuerbefreiung', '0 % ohne Befreiungsgrund im Inland');
istLeer(pruefe({ positionen: [pos({ mwstSatz: 0 })], steuerbefreiung: '§ 4 Nr. 14' }), 'mit Befreiungsgrund');
istLeer(pruefe({ positionen: [pos({ mwstSatz: 0 })] }, { kunde: kunden[3] }), 'Drittland braucht keinen Grund');
istLeer(pruefe({ positionen: [pos({ mwstSatz: 0 })] }, { isKlein: true }), 'Kleinunternehmer braucht keinen Grund');
istLeer(pruefe({ positionen: [pos({ mwstSatz: null, differenzbesteuert: true })] }), '25a ohne Grund');
r = pruefe({ nummer: 'RE-1' }, { nummerPruefen: true, belege: [{ id: 'andere', nummer: 'RE-1' }] });
assert.ok(/bereits vergeben/.test(r[0].text) && r[0].feld.art === 'nummer', 'Doppelnummer');
istLeer(pruefe({ nummer: 'RE-1' }, { nummerPruefen: true, belege: [{ id: 'x', nummer: 'RE-1' }] }), 'eigene Nummer ist keine Doppelnummer');
istLeer(pruefe({ nummer: 'RE-1' }, { nummerPruefen: false, belege: [{ id: 'andere', nummer: 'RE-1' }] }), 'Auto-Nummer wird nicht auf Doppelt geprueft');
// streng (nur neues Formular)
assert.ok(/Kunde/.test(ersterText(pruefe({ kundeId: '' }, { streng: true, kunde: null }))), 'streng: Kunde Pflicht');
assert.ok(/0 EUR/.test(ersterText(pruefe({ positionen: [pos({ einzelpreis: 0, beschreibung: 'Gratis' })] }, { streng: true }))), 'streng: Betrag 0');
istLeer(pruefe({ positionen: [pos({ einzelpreis: 0, beschreibung: 'Gratis' })] }), 'altes Formular: Betrag 0 bleibt wie bisher erlaubt');
// Kein toter Verweis mehr auf DOM-Logik im alten Formular
const alt = lies('rechnungen/js/rechnung.js');
assert.ok(/RechPruefung\.pruefe\(/.test(alt) && !/isEuB2B13b/.test(alt), 'rechnung.js nutzt RechPruefung');

// ---- 2) Handy-Schritte
const z0 = U.neuerZustand('rechnung', '2026-12-11', false);
assert.strictEqual(U.schrittPruefung(1, z0).ok, false, 'Schritt 1 ohne Kunde');
assert.strictEqual(U.schrittPruefung(1, Object.assign({}, z0, { kundeId: 'k1' })).ok, true);
assert.strictEqual(U.schrittPruefung(1, Object.assign({}, z0, { kundeId: '__new__' })).ok, false, 'neuer Kunde ohne Namen');
assert.strictEqual(U.schrittPruefung(1, Object.assign({}, z0, { kundeId: '__new__', neuerKunde: { firma: 'X' } })).ok, true);
assert.strictEqual(U.schrittPruefung(2, z0).ok, false, 'Schritt 2 ohne Position');
const mitPos = (p) => Object.assign({}, z0, { positionen: [Object.assign({ beschreibung: 'A', menge: 1, einzelpreis: 5 }, p)] });
assert.strictEqual(U.schrittPruefung(2, mitPos()).ok, true);
assert.strictEqual(U.schrittPruefung(2, mitPos({ einzelpreis: 0, beschreibung: 'Nur Text' })).ok, false, 'Betrag 0 sperrt Weiter');
assert.strictEqual(U.schrittPruefung(2, mitPos({ menge: 0 })).ok, false, 'Menge 0 sperrt Weiter');
assert.strictEqual(U.schrittPruefung(3, z0).ok, true);
assert.strictEqual(U.schrittFuerFeld({ art: 'kunde' }), 1);
assert.strictEqual(U.schrittFuerFeld({ art: 'position', zeile: 2 }), 2);
assert.strictEqual(U.schrittFuerFeld({ art: 'steuerbefreiung' }), 3);
assert.strictEqual(U.feldId({ art: 'position', zeile: 3, spalte: 'igart' }), 'rfPos3IgArt');

// ---- Felder nach Einstellung, Dokument aus Zustand
assert.strictEqual(U.felderFuer({ isKlein: true, typ: 'rechnung' }).mwstWahl, false, 'KU: keine MwSt-Wahl');
assert.strictEqual(U.felderFuer({ isKlein: false, typ: 'rechnung' }).mwstWahl, true);
assert.strictEqual(U.felderFuer({ isKlein: false, euB2B: true, typ: 'rechnung' }).igArt, true, 'B2B: Art des Umsatzes');
assert.strictEqual(U.felderFuer({ isKlein: false, typ: 'rechnung' }).igArt, false);
assert.strictEqual(U.felderFuer({ isKlein: false, hat25a: true, typ: 'rechnung' }).diff25a, true);
assert.strictEqual(U.felderFuer({ isKlein: true, hat25a: true, typ: 'rechnung' }).diff25a, false, 'KU: kein 25a');
assert.strictEqual(U.felderFuer({ typ: 'angebot' }).leitweg, false);
const zz = Object.assign({}, z0, { kundeId: 'k1', positionen: [pos({ einzelpreis: '10,5' }), { beschreibung: '', menge: 1, einzelpreis: '' }] });
let dok = U.dokumentAusZustand(zz, { isKlein: false, euB2B: false });
assert.strictEqual(dok.positionen.length, 1, 'leere Zeile faellt weg');
assert.strictEqual(dok.positionen[0].einzelpreis, 10.5, 'Komma-Preis');
assert.strictEqual(U.dokumentAusZustand(zz, { isKlein: true }).positionen[0].mwstSatz, 0, 'KU: 0 %');
assert.strictEqual(U.dokumentAusZustand(zz, { isKlein: false, euB2B: true }).positionen[0].mwstSatz, 0, 'Reverse Charge: 0 %');
assert.strictEqual(U.dokumentAusZustand(Object.assign({}, zz, { positionen: [pos({ differenzbesteuert: true })] }), {}).positionen[0].mwstSatz, null, '25a: kein Steuersatz');
assert.strictEqual(U.zeigeBefreiung([pos({ mwstSatz: 0 })], { typ: 'rechnung' }), true);
assert.strictEqual(U.zeigeBefreiung([pos({ mwstSatz: 0 })], { typ: 'rechnung', euB2B: true }), false);
assert.strictEqual(U.zeigeBefreiung([pos()], { typ: 'rechnung' }), false);

// ---- Datumsangebot beim Fertigstellen eines alten Entwurfs
assert.strictEqual(U.datumsFrage('2026-12-11', '2026-12-11', false, ''), null, 'heute: keine Frage');
assert.strictEqual(U.datumsFrage('2026-10-01', '2026-12-11', false, ''), 'alt');
assert.strictEqual(U.datumsFrage('2026-10-01', '2026-12-11', false, '2026-10-01'), null, 'bewusst behalten');
assert.strictEqual(U.datumsFrage('2020-01-01', '2026-12-11', true, ''), 'gesperrt');

// ---- 3) Fertigstellen sperrt bei Betrag 0 / ohne Positionen
const main = async () => {
    const R = c.RechFormular;
    const basis = { typ: 'rechnung', kundeId: 'k1', datum: '2026-12-11' };
    const leer = R.speichereEntwurf(Object.assign({ positionen: [] }, basis));
    assert.ok(leer.ok);
    const f1 = await R.fertigstellen(leer.dokument.id);
    assert.ok(!f1.ok && /Position/.test(f1.fehler) && f1.fehlerDetails[0].feld.art === 'position', 'ohne Positionen gesperrt, Fehlerort mitgegeben');
    const null0 = R.speichereEntwurf(Object.assign({ positionen: [pos({ einzelpreis: 0 })] }, basis));
    const f2 = await R.fertigstellen(null0.dokument.id);
    assert.ok(!f2.ok && /0 EUR/.test(f2.fehler), 'Betrag 0 gesperrt');
    assert.strictEqual(zaehler, 0, 'gesperrt = keine Nummer verbraucht');
    const ok = R.speichereEntwurf(Object.assign({ positionen: [pos()] }, basis));
    const f3 = await R.fertigstellen(ok.dokument.id);
    assert.ok(f3.ok && f3.dokument.nummer === 'RE-2026-001', JSON.stringify(f3));

    // ---- 4) Aufbau
    const html = U.render({ typ: 'rechnung' });
    assert.strictEqual((html.match(/class="rf-karte rf-schritt"/g) || []).length, 3, 'drei Schritte');
    ['Wer?', 'Was?', 'Fertig?', 'Datum, Zahlungsziel, Texte', 'Als Entwurf', 'Fertigstellen', 'Wiederholen', 'Aus dem Lager', 'Freie Zeile'].forEach(t => assert.ok(html.includes(t), 'fehlt: ' + t));
    ['schlicht', 'modern', 'klassisch'].forEach(v => assert.ok(html.includes('value="' + v + '"'), 'Vorlage ' + v));
    assert.ok(!/\sstyle=/.test(html), 'keine Inline-Styles');
    assert.ok(!html.includes('<b>GmbH</b>') && html.includes('&lt;b&gt;GmbH&lt;/b&gt;'), 'Nutzerdaten escaped');
    assert.ok(/id="rfFehler"[^>]*role="alert"[^>]*aria-live="assertive"/.test(html), 'Fehlerbereich aria-live');
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
    for (const m of html.matchAll(/<label[^>]*\sfor="([^"]+)"/g)) {
        // Felder je Position entstehen erst in init() (zeichnePositionen), nicht in render()
        if (!/^rfPos/.test(m[1])) assert.ok(ids.has(m[1]), 'label for ohne Feld: ' + m[1]);
    }
    const pHtml = (U.render({ typ: 'angebot' }), html);
    assert.ok(!/id="rfWiederholen"/.test(U.render({ typ: 'angebot' })), 'Angebot ohne Wiederholen');
    assert.ok(pHtml.length > 0);

    // ---- Gutschrift: Weg ueber "Neu", eigene Nummer erst beim Fertigstellen, kein Lager
    const liste = lies('rechnungen/js/rechnung-liste.js');
    assert.ok(/eintrag\('neu-gutschrift', '', 'Gutschrift'\)/.test(liste) && /navigate\('beleg-neu', \{ typ: 'gutschrift' \}\)/.test(liste));
    const gh = U.render({ typ: 'gutschrift' });
    assert.ok(gh.includes('Neue Gutschrift') && !gh.includes('Aus dem Lager'));
    const g = R.speichereEntwurf(U.dokumentAusZustand(Object.assign(U.neuerZustand('gutschrift', '2026-12-11', false), { kundeId: 'k1', positionen: [pos()] }), {}));
    const gf = await R.fertigstellen(g.dokument.id);
    assert.ok(gf.ok && gf.dokument.typ === 'gutschrift', JSON.stringify(gf));

    // ---- Wiederholen/Intervall und Plattform bleiben im Entwurf
    const zw = Object.assign(U.neuerZustand('rechnung', '2026-12-11', false), { kundeId: 'k1', positionen: [pos()], wiederholen: true, intervall: 'quartal', verkaufsplattform: 'eBay' });
    const we = R.speichereEntwurf(U.dokumentAusZustand(zw, {}));
    const zurueck = U.zustandAusEntwurf(we.dokument, '2026-12-11', false);
    assert.ok(zurueck.wiederholen === true && zurueck.intervall === 'quartal' && zurueck.verkaufsplattform === 'eBay');
    const wf = await R.fertigstellen(we.dokument.id);
    assert.ok(wf.ok && wf.dokument.verkaufsplattform === 'eBay' && wf.dokument.wiederholen === undefined && wf.dokument.intervall === undefined);

    // ---- Produktvorlage und Plattformfeld
    Store.getRechProducts = () => [{ id: 'p1', name: 'Beratung <x>', preis: 80, einheit: 'Std.', mwstSatz: 7 }];
    Store.getPlatforms = () => ['eBay', 'Vinted'];
    const ph = U.render({ typ: 'rechnung' });
    assert.ok(ph.includes('id="rfProdukt"') && ph.includes('Beratung &lt;x&gt;') && ph.includes('id="rfPlattform"') && ph.includes('Vinted'));
    const pp = U.positionAusProdukt(Store.getRechProducts()[0], false);
    assert.ok(pp.einzelpreis === 80 && pp.einheit === 'Std.' && pp.mwstSatz === 7);
    assert.strictEqual(U.positionAusProdukt(Store.getRechProducts()[0], true).mwstSatz, 0);

    // ---- Einbindung
    const idx = lies('rechnungen/index.html');
    const reihenfolge = ['rechnung-pruefung.js', 'rechnung.js"', 'rechnung-layout.js', 'rechnung-pdf.js', 'rechnung-formular.js', 'rechnung-formular-ui.js', 'js/app.js'].map(n => idx.indexOf('js/' + n.replace(/^js\//, '')));
    assert.ok(reihenfolge.every(i => i > 0), 'Skripte in index.html vorhanden: ' + reihenfolge);
    assert.ok(reihenfolge.slice(1).every((v, i) => i === 0 ? true : v > reihenfolge[i]) && idx.indexOf('rechnung-pruefung.js') < idx.indexOf('js/rechnung.js"'), 'Reihenfolge');
    assert.ok(idx.indexOf('rechnung-formular-ui.js') < idx.indexOf('src="js/app.js"'), 'UI vor app.js');
    assert.ok(/css\/rechnung-formular\.css/.test(idx) && /css\/rechnung-vorschau\.css/.test(idx));
    assert.ok(/'beleg-neu':\s+RechFormularUi/.test(lies('rechnungen/js/app.js')), 'Route beleg-neu');
    const css = lies('css/rechnung-formular.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.strictEqual((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length, 'CSS-Klammern');
    console.log('OK test-rechnung-formular-ui');
};
main().catch((e) => { console.error(e); process.exit(1); });
