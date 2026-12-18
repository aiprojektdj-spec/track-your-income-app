// Format-Validator Verkaufsimport Version 1 (api/_verkauf-format.js, Plan Task 1).
// Reine Funktion, kein I/O. Fehlschlag beendet den Lauf mit Exit-Code 1.
'use strict';

let pass = 0, total = 0, fail = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { fail++; console.error('✗ FAIL ' + name); }
}

const { validiereLieferung } = require('../api/_verkauf-format.js');

function satz(extra) {
    return Object.assign({
        art: 'verkauf',
        plattform: 'Vinted',
        externeId: '123456789',
        datum: '2026-12-01',
        status: 'abgeschlossen',
        titel: "Vintage Levi's 501 W32",
        preis: 45,
    }, extra || {});
}
function lieferung(datensaetze, extra) {
    return Object.assign({ version: 1, quelle: 'extension', datensaetze: datensaetze }, extra || {});
}

// 1. Gueltige Lieferung
{
    const r = validiereLieferung(lieferung([satz()]));
    check('V1 gueltige Lieferung ist gueltig', r.gueltig === true);
    check('V1 ein Datensatz uebernommen', r.datensaetze.length === 1);
    check('V1 keine Fehler', r.fehler.length === 0);
}

// 2. Version
{
    const r = validiereLieferung(lieferung([satz()], { version: 2 }));
    check('V2 version 2 ist ungueltig', r.gueltig === false);
    check('V2 version fehlt ist ungueltig', validiereLieferung({ quelle: 'extension', datensaetze: [satz()] }).gueltig === false);
}

// 3. Body-Struktur
check('V3 Body keine Objekt -> ungueltig', validiereLieferung(null).gueltig === false);
check('V3 datensaetze kein Array -> ungueltig', validiereLieferung(lieferung('x')).gueltig === false);

// 4. Zahlen: Komma und Tausendertrenner
{
    const a = validiereLieferung(lieferung([satz({ preis: '45,00' })])).datensaetze[0];
    check('Z1 preis "45,00" -> 45', a && a.preis === 45);
    const b = validiereLieferung(lieferung([satz({ preis: '1.234,56' })])).datensaetze[0];
    check('Z2 preis "1.234,56" -> 1234.56', b && b.preis === 1234.56);
    const c = validiereLieferung(lieferung([satz({ preis: 19.9, gebuehr: '3,50' })])).datensaetze[0];
    check('Z3 gebuehr "3,50" -> 3.5', c && c.gebuehr === 3.5);
    const d = validiereLieferung(lieferung([satz()])).datensaetze[0];
    check('Z4 gebuehr fehlt -> 0', d && d.gebuehr === 0);
    check('Z5 versandKaeufer fehlt -> 0', d && d.versandKaeufer === 0);
    check('Z6 versandVerkaeufer fehlt -> 0', d && d.versandVerkaeufer === 0);
}

// 5. Datum
{
    const a = validiereLieferung(lieferung([satz({ datum: '24.11.2026' })])).datensaetze[0];
    check('D1 datum "24.11.2026" -> "2026-11-24"', a && a.datum === '2026-11-24');
    const b = validiereLieferung(lieferung([satz({ datum: 'gestern' }), satz({ externeId: '2' })]));
    check('D2 datum "gestern" -> Zeilenfehler', b.fehler.length === 1 && b.fehler[0].index === 0);
    check('D3 datum "gestern" erzeugt keinen Datensatz (keine Nullbuchung)', b.datensaetze.length === 1 && b.datensaetze[0].externeId === '2');
    const c = validiereLieferung(lieferung([satz({ datum: '31.02.2026' })]));
    check('D4 nicht existierender Tag -> Fehler', c.fehler.length === 1);
}

// 6. Preis
{
    const r = validiereLieferung(lieferung([satz({ preis: 0 }), satz({ preis: undefined, externeId: '2' })]));
    check('P1 preis 0 -> Zeilenfehler index 0', r.fehler.some(f => f.index === 0));
    check('P2 preis fehlt -> Zeilenfehler index 1', r.fehler.some(f => f.index === 1));
    check('P3 keine Zeile mit preis 0 uebernommen', r.datensaetze.length === 0);
}

// 7. Waehrung
{
    const r = validiereLieferung(lieferung([satz({ waehrung: 'USD' })]));
    check('W1 USD -> Zeilenfehler', r.fehler.length === 1 && r.datensaetze.length === 0);
    check('W2 USD -> Grund Fremdwaehrung', r.fehler[0] && /Fremdw/.test(r.fehler[0].grund));
    const e = validiereLieferung(lieferung([satz({ waehrung: 'EUR' })]));
    check('W3 EUR akzeptiert', e.datensaetze.length === 1);
    const f = validiereLieferung(lieferung([satz()]));
    check('W4 waehrung fehlt -> EUR (Annahme)', f.datensaetze[0] && f.datensaetze[0].waehrung === 'EUR');
}

// 8. Art und Status
{
    const r = validiereLieferung(lieferung([satz({ art: 'spende' })]));
    check('A1 art "spende" -> Zeilenfehler', r.fehler.length === 1 && r.datensaetze.length === 0);
    const e = validiereLieferung(lieferung([satz({ art: 'einkauf' })]));
    check('A2 art "einkauf" gueltig', e.datensaetze.length === 1);
    for (const s of ['offen', 'abgeschlossen', 'storniert', 'erstattet']) {
        const x = validiereLieferung(lieferung([satz({ status: s })]));
        check('S1 status "' + s + '" gueltig', x.datensaetze.length === 1);
    }
    const y = validiereLieferung(lieferung([satz({ status: 'kaputt' })]));
    check('S2 unbekannter status -> Zeilenfehler', y.fehler.length === 1);
}

// 9. Pflichtfelder
{
    const r = validiereLieferung(lieferung([satz({ plattform: '' }), satz({ externeId: undefined, externeId2: 1 })]));
    check('PF1 plattform leer -> Zeilenfehler', r.fehler.some(f => f.index === 0));
    check('PF2 externeId fehlt -> Zeilenfehler', r.fehler.some(f => f.index === 1));
}

// 10. Unbekannte Felder werden verworfen
{
    const r = validiereLieferung(lieferung([satz({ kaeufername: 'X', adresse: 'Y', nachricht: 'Z' })]));
    const d = r.datensaetze[0];
    check('U1 unbekanntes Feld kaeufername verworfen', d && !('kaeufername' in d));
    check('U2 keine fremden Felder im Datensatz', d && !('adresse' in d) && !('nachricht' in d));
    check('U3 Pflichtfelder bleiben', d && d.externeId === '123456789' && d.plattform === 'Vinted');
}

// 11. Fehlerform
{
    const r = validiereLieferung(lieferung([satz({ preis: 0 })]));
    check('F1 Fehler hat index und grund', r.fehler.length === 1 && typeof r.fehler[0].index === 'number' && typeof r.fehler[0].grund === 'string');
}

console.log('\n' + pass + '/' + total + ' Checks bestanden');
if (fail) { console.error(fail + ' fehlgeschlagen'); process.exit(1); }
process.exit(0);
