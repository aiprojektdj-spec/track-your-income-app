// Rechnung aus Verkauf/Lager (Task 7): keine zweite Einnahme, keine zweite Rechnung,
// "versendet" und "bezahlt" ruecknehmbar. Gegen die echte Store-Logik.
'use strict';
const { ladeModule } = require('./_lade-module.js');

let pass = 0, total = 0;
function check(name, cond) { total++; if (cond) { pass++; console.log('✓ ' + name); } else console.error('✗ FAIL ' + name); }

function neu() {
    const ctx = ladeModule(['js/rechnung-summen.js', 'js/store.js', 'rechnungen/js/rechnung-pruefung.js',
        'rechnungen/js/rechnung-formular.js', 'rechnungen/js/rechnung-teilen.js', 'rechnungen/js/rechnung-aus-verkauf.js'],
        { Utils: { showToast() {}, escapeHtml: String } });
    const S = ctx.Store;
    const mem = {};
    let nr = 0, id = 0;
    // Speicher durch eine Map ersetzen, die Fachlogik bleibt die echte
    Object.assign(S, {
        get: k => mem[k] ? JSON.parse(mem[k]) : null,
        set: (k, v) => { mem[k] = JSON.stringify(v); },
        _rechGet: k => mem['r_' + k] ? JSON.parse(mem['r_' + k]) : null,
        _rechSet: (k, v) => { mem['r_' + k] = JSON.stringify(v); },
        _isReadonlyCompany: () => false,
        generateId: () => 'id' + (++id),
        _addAuditEntry() {}, _addTombstone() {}, _warnIfPeriodLocked() {}, _ustStempel() {},
        getSettings: () => ({ ustMode: 'klein', firmenname: 'Muster' }),
        getRechCustomers: () => [{ id: 'k1', firma: 'Kunde GmbH', strasse: 'Weg 1', plz: '12345', ort: 'Ort', email: 'a@b.de', land: 'DE' }],
        getRechUnternehmen: () => ({ firmenname: 'Muster', adresse: 'S 1', plz: '1', ort: 'O', steuernummer: '1/2/3' }),
        getRetouren: () => [],
        getClosedYears: () => mem.closed ? [2020] : [],
        getUstPerioden: () => [],
        nextRechInvoiceNumber: async () => 'RE-' + (++nr)
    });
    ctx.mem = mem;
    return ctx;
}
const einnahme = S => S.getSales().reduce((a, s) => a + s.verkaufspreis, 0);
const dok = (S, id) => S._rechGet('dokumente').find(d => d.id === id);

(async () => {
    // --- aus bezahltem Verkauf ---
    let c = neu(), S = c.Store, A = c.RechAusVerkauf;
    const p1 = S.savePurchase({ datum: '2026-01-02', marke: 'A', einkaufspreis: 5, status: 'verfuegbar' });
    const p2 = S.savePurchase({ datum: '2026-01-02', marke: 'B', einkaufspreis: 5, status: 'verfuegbar' });
    const v1 = S.saveSale({ datum: '2026-03-01', marke: 'A', verkaufspreis: 20, purchaseId: p1.id, kaeufer: 'Kunde GmbH' });
    const v2 = S.saveSale({ datum: '2026-03-02', marke: 'B', verkaufspreis: 30, purchaseId: p2.id, kaeufer: 'Kunde GmbH' });
    const e = A.entwurfAus([p1.id, v2.id]);
    check('Entwurf mit zwei Positionen aus Artikel und Verkauf', e.ok && e.dokument.positionen.length === 2 && e.dokument.verkaufIds.length === 2);
    check('Kunde aus Kaeufer uebernommen', e.dokument.kundeId === 'k1');
    check('zweite Rechnung abgelehnt (Entwurf)', !A.entwurfAus([v1.id]).ok);
    const f = await c.RechFormular.fertigstellen(e.dokument.id);
    check('fertiggestellt und direkt bezahlt', f.ok && f.dokument.status === 'bezahlt' && f.dokument.bezahltAm === '2026-03-02');
    check('keine zweite Einnahme nach Fertigstellen', S.getSales().length === 2 && einnahme(S) === 50);
    S.autoSyncInvoices();
    S.createSaleFromInvoice(f.dokument, '', null, '5');
    check('bezahlt/Sync erzeugen keine Buchung', S.getSales().length === 2 && S.getPurchases().length === 2);
    check('zweite Rechnung abgelehnt (festgestellt)', !A.entwurfAus([p2.id]).ok);

    let r = c.RechTeilen.bezahltZuruecknehmen(f.dokument.id);
    check('bezahlt ruecknehmbar, Verkauf bleibt', r.ok && dok(S, f.dokument.id).status === 'versendet' && einnahme(S) === 50);
    S.addRechTeilzahlung(f.dokument.id, 10, '2026-04-01');
    check('Teilzahlung bucht nichts', einnahme(S) === 50);
    check('wieder bezahlt ohne Buchung', A.bezahltSetzen(dok(S, f.dokument.id)) && S.getSales().length === 2);

    S.stornoRechInvoice(f.dokument.id, 'Test');
    check('Storno gibt den Verkauf wieder frei', A.entwurfAus([v1.id]).ok);

    // --- abweichender Betrag ---
    c = neu(); S = c.Store;
    const v = S.saveSale({ datum: '2026-03-01', marke: 'A', verkaufspreis: 20 });
    const e2 = c.RechAusVerkauf.entwurfAus([v.id]).dokument;
    c.RechFormular.speichereEntwurf({ id: e2.id, typ: 'rechnung', kundeId: 'k1', positionen: [Object.assign({}, e2.positionen[0], { einzelpreis: 25 })] });
    const f2 = await c.RechFormular.fertigstellen(e2.id);
    check('abweichender Betrag: abgelehnt ohne Nummer', !f2.ok && dok(S, e2.id).nummer === '');

    // --- normale Rechnung aus Lager: versendet und bezahlt ruecknehmen ---
    c = neu(); S = c.Store;
    const a1 = S.savePurchase({ datum: '2026-01-02', marke: 'A', einkaufspreis: 5, status: 'verfuegbar' });
    const a2 = S.savePurchase({ datum: '2026-01-02', marke: 'B', einkaufspreis: 5, status: 'verfuegbar' });
    const e3 = c.RechAusVerkauf.entwurfAus([a1.id, a2.id]);
    check('mehrere Artikel: mehrere Positionen', e3.ok && e3.dokument.positionen.length === 2);
    check('Lager durch Entwurf nicht verkauft', S.getPurchases().every(p => p.status === 'verfuegbar'));
    c.RechFormular.speichereEntwurf({ id: e3.dokument.id, typ: 'rechnung', kundeId: 'k1', datumsOption: 'nur_datum',
        positionen: e3.dokument.positionen.map(p => Object.assign({}, p, { einzelpreis: 10 })) });
    const f3 = await c.RechFormular.fertigstellen(e3.dokument.id);
    const rid = f3.dokument && f3.dokument.id;
    check('normale Rechnung bleibt offen', f3.ok && f3.dokument.status === 'offen');
    check('versendet gesetzt', c.RechTeilen.alsVersendet(rid) && dok(S, rid).status === 'versendet');
    check('versendet ruecknehmbar', c.RechTeilen.versendetZuruecknehmen(rid).ok && dok(S, rid).status === 'offen' && !dok(S, rid).versendet);

    const bezahle = () => {
        S.getPurchases().forEach(p => S.savePurchase(Object.assign(p, { status: 'verkauft' })));
        S.saveRechInvoice(Object.assign(dok(S, rid), { status: 'bezahlt', bezahltAm: '2026-05-01' }));
        S.createSaleFromInvoice(dok(S, rid), '', a1.id, null);
    };
    bezahle();
    check('versendet bei bezahlt wird nicht gesetzt', !c.RechTeilen.alsVersendet(rid));
    r = c.RechTeilen.bezahltZuruecknehmen(rid);
    check('bezahlt ruecknehmbar: Einnahme storniert, nicht geloescht', r.ok && einnahme(S) === 0 && S.getAllSalesRaw().length === 1 && dok(S, rid).status === 'offen');
    check('Artikel auf der Rechnung bleiben verkauft', S.getPurchases().every(p => p.status === 'verkauft'));
    bezahle();
    check('erneut bezahlt: genau eine Einnahme', einnahme(S) === 20);
    c.mem.closed = '1';
    const sales = S.getAllSalesRaw(); sales.forEach(s => { s.datum = '2020-05-01'; }); S.set('sales', sales);
    check('festgeschriebene Periode: abgelehnt', !c.RechTeilen.bezahltZuruecknehmen(rid).ok && dok(S, rid).status === 'bezahlt' && einnahme(S) === 20);

    c.RechFormularUi = { firmaDaten: () => ({ firmenname: 'A & B' }) };
    const m = c.RechTeilen.mailLink({ typ: 'rechnung', nummer: 'RE-1', kundeId: 'k1' });
    check('mailto kodiert', m.indexOf('mailto:a%40b.de?subject=') === 0 && m.indexOf('A%20%26%20B') > 0);

    console.log(pass + '/' + total);
    process.exit(pass === total ? 0 : 1);
})().catch(err => { console.error(err); process.exit(1); });
