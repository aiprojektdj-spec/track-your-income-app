// Rechnung aus Verkauf/Lager (Task 7): Der Verkauf bleibt einzige Buchung und Steuerquelle, der Beleg ist
// nur Dokument. EUeR, UVA (Soll/Ist) und DATEV muessen nach Fertigstellen und Storno IDENTISCH bleiben.
// Gegen die echten Auswertungsfunktionen.
'use strict';
const assert = require('assert');
const { ladeModule } = require('./_lade-module.js');

let pass = 0, total = 0;
async function check(name, fn) {
    total++;
    try { await fn(); pass++; console.log('✓ ' + name); }
    catch (e) { console.error('✗ FAIL ' + name + '\n  ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n  ')); }
}

const DRITT = ['CH', 'US'];
function welt(settings) {
    const mem = {};
    const localStorage = { getItem: k => k in mem ? mem[k] : null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
    const Utils = {
        todayISO: () => '2026-12-12', isInPeriod: (x, s, e) => !!x && x >= s && x <= e, istDrittland: c => DRITT.indexOf(c) >= 0,
        getMonthName: () => 'M', formatDate: x => x, formatCurrency: n => String(n), escapeHtml: s => String(s == null ? '' : s), showToast() {}
    };
    const c = ladeModule(['js/einkauf-ust.js', 'js/eigenbeleg-status.js', 'js/steuerstatus.js', 'js/rechnung-summen.js', 'js/store.js', 'js/steuer-berechnung.js',
        'js/euer.js', 'js/ustvoranmeldung.js', 'js/datev.js', 'js/storno-vorgang.js', 'rechnungen/js/rechnung-pruefung.js', 'rechnungen/js/rechnung-formular.js',
        'rechnungen/js/rechnung-teilen.js', 'rechnungen/js/rechnung-aus-verkauf.js'],
        { localStorage, Utils, document: { getElementById: () => null, addEventListener() {} } });
    const S = c.Store;
    let nr = 0;
    S.set('settings', Object.assign({ ustMode: 'regel', ustVersteuerungsart: 'soll', firmenname: 'Muster' }, settings));
    S.getRechCustomers = () => [
        { id: 'de', firma: 'Kunde', adresse: 'Weg 1', strasse: 'Weg 1', plz: '12345', ort: 'Ort', land: 'DE' },
        { id: 'ch', firma: 'Kunde CH', adresse: 'Weg 1', strasse: 'Weg 1', plz: '8000', ort: 'Zuerich', land: 'CH' }];
    S.getRechUnternehmen = () => ({ firmenname: 'Muster', adresse: 'S 1', plz: '1', ort: 'O', steuernummer: '1/2/3' });
    S.nextRechInvoiceNumber = async () => 'RE-' + (++nr);
    S.nextStornoNumber = async () => 'SR-' + (++nr);
    return c;
}

// Alle Zahlen, die aus Belegen und Verkaeufen entstehen
function auswertungen(c) {
    const S = c.Store, alt = S.getSettings(), erg = {};
    erg.euer = JSON.stringify(c.Euer._berechne(2026, 0, 'jahr'));
    ['soll', 'ist'].forEach(art => {
        S.set('settings', Object.assign({}, S.getSettings(), { ustVersteuerungsart: art }));
        ['01-01:03-31', '04-01:12-31'].forEach(z => {
            const [a, b] = z.split(':');
            erg['uva ' + art + z] = JSON.stringify(c.UstVoranmeldung._calcPeriode('2026-' + a, '2026-' + b));
        });
        erg['datev ' + art] = c.DatevExport.buildCSV(2026, 'SKR03').split('\n').slice(1).join('\n');
    });
    S.set('settings', alt);
    return erg;
}
function gleich(a, b, wann) { Object.keys(a).forEach(k => assert.strictEqual(b[k], a[k], wann + ': ' + k)); }
const einnahmen = S => S.getSales().length;
const dok = (S, id) => S.getRechInvoices().concat(S.getRechEntwuerfe()).find(d => d.id === id);

// Verkauf anlegen, Rechnung erstellen, fertigstellen, stornieren; Auswertungen und Verkauf unveraendert
async function durchlauf(o) {
    const c = welt(o.settings), S = c.Store;
    const p = S.savePurchase(Object.assign({ datum: '2026-01-02', marke: 'A', einkaufspreis: 50, status: 'verfuegbar' }, o.einkauf));
    const v = S.saveSale(Object.assign({ datum: '2026-03-01', marke: 'A', verkaufspreis: 119, purchaseId: p.id }, o.verkauf));
    if (o.danach) o.danach(c);
    const vorher = auswertungen(c);
    const verkauf = JSON.stringify(S.getAllSalesRaw()), waren = JSON.stringify(S.getAllPurchasesRaw());
    const e = c.RechAusVerkauf.entwurfAus([v.id]);
    assert.ok(e.ok, e.fehler);
    c.RechFormular.speichereEntwurf(Object.assign({}, e.dokument, { kundeId: o.kunde || 'de' }));
    const f = await c.RechFormular.fertigstellen(e.dokument.id);
    assert.ok(f.ok, f.fehler);
    assert.strictEqual(f.dokument.status, 'bezahlt');
    gleich(vorher, auswertungen(c), 'nach Fertigstellen');
    S.autoSyncInvoices();
    S.createSaleFromInvoice(f.dokument, '', null, '5');
    assert.strictEqual(S.addRechTeilzahlung(f.dokument.id, 10, '2026-04-01'), null);
    c.RechTeilen.alsVersendet(f.dokument.id);
    gleich(vorher, auswertungen(c), 'nach Bezahlen/Sync/versendet');
    assert.ok(!c.RechTeilen.bezahltZuruecknehmen(f.dokument.id).ok, 'bezahlt nicht ruecknehmbar');
    assert.ok(!c.RechAusVerkauf.entwurfAus([p.id]).ok, 'zweite Rechnung abgelehnt');
    const st = await c.StornoVorgang.ausfuehren({ invoiceId: f.dokument.id, grund: 'fehler' });
    assert.ok(st.ok, st.fehler);
    assert.ok(st.stornoDoc.ausVerkaufIds);
    gleich(vorher, auswertungen(c), 'nach Storno');
    assert.strictEqual(JSON.stringify(S.getAllSalesRaw()), verkauf, 'Verkauf nicht geschrieben');
    assert.strictEqual(JSON.stringify(S.getAllPurchasesRaw()), waren, 'Lager nicht geschrieben');
    assert.ok(c.RechAusVerkauf.entwurfAus([v.id]).ok, 'Storno gibt den Verkauf frei');
    return { c, f };
}

(async () => {
    await check('Regel 19 %: Auswertungen unveraendert', () => durchlauf({}));
    await check('§25a: Position differenzbesteuert, Auswertungen unveraendert', async () => {
        const { f } = await durchlauf({ einkauf: { differenzbesteuert: true, warenart: 'gebraucht' } });
        assert.ok(f.dokument.positionen[0].differenzbesteuert);
    });
    await check('Ausfuhr: 0 %, Auswertungen unveraendert', async () => {
        const { f } = await durchlauf({ verkauf: { land: 'CH', ausfuhrnachweis: true }, kunde: 'ch' });
        assert.strictEqual(f.dokument.positionen[0].mwstSatz, 0);
        assert.ok(/Ausfuhr/.test(f.dokument.steuerbefreiung));
    });
    await check('KU-Verkauf, spaeter Regelbesteuerung: Beleg ohne USt', async () => {
        const { f } = await durchlauf({ settings: { ustMode: 'klein' }, danach: c => c.Store.set('settings', c.SteuerStatus.wechsel(c.Store.getSettings(), 'regel', '2026-06-01')) });
        assert.strictEqual(f.dokument.isKlein, true);
        assert.strictEqual(f.dokument.positionen[0].mwstSatz, 0);
    });
    await check('gesperrte Periode: Auswertungen unveraendert', () => durchlauf({
        danach: c => { c.Store.getUstPerioden = () => [{ year: 2026, quartal: 0, eingereichtAm: '2026-04-05' }]; }
    }));
    await check('Server-Modus: Verkauf wird nicht geschrieben', async () => {
        const c = welt(), S = c.Store;
        const v = S.saveSale({ datum: '2026-03-01', verkaufspreis: 119 });
        const geschrieben = [];
        const set = S.set.bind(S);
        S.set = (k, val) => { geschrieben.push(k); return set(k, val); };
        const e = c.RechAusVerkauf.entwurfAus([v.id]);
        c.RechFormular.speichereEntwurf(Object.assign({}, e.dokument, { kundeId: 'de' }));
        assert.ok((await c.RechFormular.fertigstellen(e.dokument.id)).ok);
        assert.strictEqual(geschrieben.filter(k => k === 'sales' || k === 'purchases').length, 0);
    });
    await check('Abweichungen und unklare Faelle abgelehnt', async () => {
        const c = welt(), S = c.Store, A = c.RechAusVerkauf, F = c.RechFormular;
        const v = S.saveSale({ datum: '2026-03-01', verkaufspreis: 119 });
        const e = A.entwurfAus([v.id]).dokument;
        for (const aenderung of [{ positionen: [Object.assign({}, e.positionen[0], { einzelpreis: 90 })] },
            { lieferdatum: '2026-05-01' }, { typ: 'angebot' }, { typ: 'gutschrift' }]) {
            F.speichereEntwurf(Object.assign({}, e, { kundeId: 'de' }, aenderung));
            const r = await F.fertigstellen(e.id);
            assert.ok(!r.ok, 'angenommen: ' + JSON.stringify(aenderung));
            assert.strictEqual(dok(S, e.id).nummer, '');
        }
        const eu = S.saveSale({ datum: '2026-03-01', verkaufspreis: 119, land: 'FR' });
        const x = A.entwurfAus([eu.id]); assert.ok(/EU-Ausland/.test(x.fehler), JSON.stringify(x));
        const r = S.saveSale({ datum: '2026-03-01', verkaufspreis: 119 });
        S.saveRetoure({ datum: '2026-04-01', saleId: r.id, erstattungBetrag: 10 });
        assert.ok(/Retoure/.test(A.entwurfAus([r.id]).fehler));
    });
    await check('mehrere Artikel: mehrere Positionen; Lager erst beim Fertigstellen', async () => {
        const c = welt(), S = c.Store;
        const a1 = S.savePurchase({ datum: '2026-01-02', marke: 'A', einkaufspreis: 5, status: 'verfuegbar' });
        const a2 = S.savePurchase({ datum: '2026-01-02', marke: 'B', einkaufspreis: 5, status: 'verfuegbar' });
        const e = c.RechAusVerkauf.entwurfAus([a1.id, a2.id]);
        assert.ok(e.ok && e.dokument.positionen.length === 2 && !e.dokument.ausVerkaufIds);
        assert.ok(S.getPurchases().every(p => p.status === 'verfuegbar'));
        const s1 = S.saveSale({ datum: '2026-03-01', verkaufspreis: 20 }), s2 = S.saveSale({ datum: '2026-03-05', verkaufspreis: 30 });
        const m = c.RechAusVerkauf.entwurfAus([s1.id, s2.id]).dokument;
        assert.ok(m.positionen.length === 2 && m.lieferVon === '2026-03-01' && m.lieferBis === '2026-03-05');
    });
    await check('normale Rechnung: versendet und bezahlt ruecknehmbar, festgeschrieben abgelehnt', async () => {
        const c = welt({ ustMode: 'klein' }), S = c.Store;
        const a = S.savePurchase({ datum: '2026-01-02', marke: 'A', einkaufspreis: 5, status: 'verfuegbar' });
        const e = c.RechAusVerkauf.entwurfAus([a.id]).dokument;
        c.RechFormular.speichereEntwurf({ id: e.id, typ: 'rechnung', kundeId: 'de', datumsOption: 'nur_datum', positionen: [Object.assign({}, e.positionen[0], { einzelpreis: 20 })] });
        const rid = (await c.RechFormular.fertigstellen(e.id)).dokument.id;
        assert.ok(c.RechTeilen.alsVersendet(rid));
        assert.ok(c.RechTeilen.versendetZuruecknehmen(rid).ok && dok(S, rid).status === 'offen');
        const bezahle = () => {
            S.savePurchase(Object.assign(S.getPurchases()[0], { status: 'verkauft' }));
            S.saveRechInvoice(Object.assign(dok(S, rid), { status: 'bezahlt', bezahltAm: '2026-05-01' }));
            S.createSaleFromInvoice(dok(S, rid), '', a.id, null);
        };
        bezahle();
        assert.ok(!c.RechTeilen.alsVersendet(rid));
        assert.ok(c.RechTeilen.bezahltZuruecknehmen(rid).ok);
        assert.ok(einnahmen(S) === 0 && S.getAllSalesRaw().length === 1 && dok(S, rid).status === 'offen');
        assert.strictEqual(S.getPurchases()[0].status, 'verkauft');
        bezahle();
        assert.strictEqual(einnahmen(S), 1);
        S.getClosedYears = () => [2026];
        assert.ok(!c.RechTeilen.bezahltZuruecknehmen(rid).ok);
    });
    await check('Sperre: Verkauf mit gestelltem Beleg nicht stornierbar/loeschbar/retournierbar/aenderbar', async () => {
        const c = welt(), S = c.Store;
        const v = S.saveSale({ datum: '2026-03-01', verkaufspreis: 119 });
        const e = c.RechAusVerkauf.entwurfAus([v.id]).dokument;
        assert.strictEqual(S._belegSperre(v.id), '', 'Entwurf zaehlt nicht');
        c.RechFormular.speichereEntwurf(Object.assign({}, e, { kundeId: 'de' }));
        assert.ok((await c.RechFormular.fertigstellen(e.id)).ok);
        const vorher = JSON.stringify(S.getAllSalesRaw());
        for (const r of [S.stornoSale(v.id, 'x'), S.deleteSale(v.id), S.saveSale(Object.assign({}, v, { verkaufspreis: 100 })),
            S.saveSale(Object.assign({}, v, { datum: '2026-03-02' }))]) {
            assert.ok(r.blocked && /Storniere zuerst die Rechnung/.test(r.text), JSON.stringify(r));
        }
        assert.strictEqual(S.saveRetoure({ datum: '2026-04-01', saleId: v.id, erstattungBetrag: 10 }), null);
        assert.strictEqual(S.getRetouren().length, 0);
        assert.strictEqual(JSON.stringify(S.getAllSalesRaw()), vorher, 'Verkauf unveraendert');
        const n = S.saveSale(Object.assign({}, v, { notizen: 'ok' }));
        assert.ok(!n.blocked && S.getSales()[0].notizen === 'ok', 'andere Felder bleiben aenderbar');
        assert.ok((await c.StornoVorgang.ausfuehren({ invoiceId: e.id, grund: 'fehler' })).ok);
        assert.ok(S.stornoSale(v.id, 'x').storniert, 'nach Rechnungsstorno frei');
    });
    await check('Entwurf zu geaendertem/geloeschtem Verkauf wird beim Fertigstellen abgelehnt', async () => {
        const c = welt(), S = c.Store;
        for (const aendere of [v => S.saveSale(Object.assign({}, v, { verkaufspreis: 50 })), v => S.deleteSale(v.id), v => S.stornoSale(v.id, 'x')]) {
            const v = S.saveSale({ datum: '2026-03-01', verkaufspreis: 119 });
            const e = c.RechAusVerkauf.entwurfAus([v.id]).dokument;
            c.RechFormular.speichereEntwurf(Object.assign({}, e, { kundeId: 'de' }));
            aendere(v);
            assert.ok(!(await c.RechFormular.fertigstellen(e.id)).ok);
            assert.strictEqual(dok(S, e.id).nummer, '');
        }
    });
    await check('Seiten mit Verkaufsbearbeitung laden die Sperre', () => {
        const fs = require('fs'), path = require('path');
        ['js/app-loader.js', 'lager/index.html', 'rechnungen/index.html'].forEach(f =>
            assert.ok(fs.readFileSync(path.join(__dirname, '..', f), 'utf8').includes('rechnung-aus-verkauf.js'), f));
    });
    await check('mailto kodiert', () => {
        const c = welt();
        c.RechFormularUi = { firmaDaten: () => ({ firmenname: 'A & B' }) };
        c.Store.getRechCustomers = () => [{ id: 'k', email: 'a@b.de' }];
        const m = c.RechTeilen.mailLink({ typ: 'rechnung', nummer: 'RE-1', kundeId: 'k' });
        assert.ok(m.indexOf('mailto:a%40b.de?subject=') === 0 && m.indexOf('A%20%26%20B') > 0);
    });

    await check('Regel: Beleg zu Verkauf wird abgelehnt, normale Rechnung nicht', () => {
        const regeln = [];
        const Store = { generateId: () => 'r-' + regeln.length, getRechRecurringRules: () => regeln,
            saveRechRecurringRules: r => { const kopie = r.slice(); regeln.length = 0; kopie.forEach(x => regeln.push(x)); } };
        const wk = ladeModule(['rechnungen/js/wiederkehrend.js'], { Store, Utils: { todayISO: () => '2026-12-12', showToast() {} } }).Wiederkehrend;
        const verkauf = { id: 'b1', typ: 'rechnung', kundeId: 'de', positionen: [], ausVerkaufIds: ['s1'], datum: '2026-03-01' };
        assert.strictEqual(wk.regelAnlegen(verkauf, 'monatlich'), null);
        assert.strictEqual(regeln.length, 0, 'keine Regel gespeichert');
        assert.ok(wk.regelAnlegen(Object.assign({}, verkauf, { id: 'b2', ausVerkaufIds: undefined }), 'monatlich'));
        assert.strictEqual(regeln.length, 1);
    });
    await check('Regel-Vorlagenauswahl filtert Belege zu Verkauf aus', () => {
        const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'rechnungen/js/wiederkehrend.js'), 'utf8');
        assert.ok(/var validInvoices = invoices\.filter\([^\n]*!i\.ausVerkaufIds/.test(src));
    });
    await check('Steuerberater-Belegliste: Verkaufsbeleg gekennzeichnet, Summen unveraendert', () => {
        const st = ladeModule(['js/steuerberater.js'], { Utils: { escapeHtml: s => String(s == null ? '' : s), showToast() {} }, Store: {} }).Steuerberater;
        const normal = { nummer: 'RE-1', datum: '2026-02-01', kundeId: 'de', status: 'bezahlt', positionen: [{ menge: 1, einzelpreis: 100 }] };
        const verkauf = Object.assign({}, normal, { nummer: 'RE-2', ausVerkaufIds: ['s1'] });
        const html = st._buildInvoicesSection([normal, verkauf], { de: { firma: 'Kunde' } });
        const marke = 'Beleg zu Verkauf, in EÜR nicht zusätzlich zählen';
        assert.strictEqual(html.split(marke).length - 1, 1, 'genau eine Markierung');
        const zeilen = html.split('<tr>');
        assert.ok(zeilen.find(z => z.indexOf('RE-2') >= 0).indexOf(marke) >= 0, 'Markierung bei RE-2');
        assert.ok(zeilen.find(z => z.indexOf('RE-1') >= 0).indexOf(marke) < 0, 'keine Markierung bei RE-1');
        assert.ok(/Rechnungen \(2\)/.test(html));
        assert.strictEqual((html.match(/100,00/g) || []).length, 2, 'Netto-Werte unveraendert');
    });

    console.log(pass + '/' + total);
    process.exit(pass === total ? 0 : 1);
})().catch(err => { console.error(err); process.exit(1); });
