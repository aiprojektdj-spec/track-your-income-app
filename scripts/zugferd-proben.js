// Erzeugt ZUGFeRD-Proben (PDF/A-3b + eingebettete CII-XML) mit dem echten RechZugferd.erzeuge,
// fuer Validatorlaeufe (veraPDF, Factur-X-Schematron, KoSIT). Nur erfundene Musterdaten.
//   node scripts/zugferd-proben.js [zielordner]     (Standard: ./zugferd-proben/)
// Je Probe: <name>.pdf und die eingebettete <name>.xml. Probe 08 muss abgelehnt werden:
// das dokumentiert das Pflichtfeld-Gate, es entsteht keine Datei.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ladeModule } = require('../test/_lade-module');

const root = path.join(__dirname, '..');
const lies = p => fs.readFileSync(path.join(root, p));

// pdf-lib und fontkit im SELBEN Kontext wie die Module (wie im Browser ein Realm)
const ctx = ladeModule(['js/rechnung-summen.js', 'js/rechnung-hinweise.js', 'rechnungen/js/rechnung-layout.js',
    'rechnungen/js/xrechnung.js', 'rechnungen/js/rechnung-pdf.js', 'rechnungen/js/rech-zugferd.js'],
    { TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, crypto: globalThis.crypto, atob, Buffer });
ctx.self = ctx; ctx.globalThis = ctx;
vm.runInContext(lies('js/vendor/pdf-lib.min.js').toString('utf8'), ctx);
vm.runInContext(lies('js/vendor/fontkit.umd.min.js').toString('utf8'), ctx);
const libs = {
    PDFLib: ctx.PDFLib, fontkit: ctx.fontkit,
    fonts: { regular: lies('js/vendor/fonts/Inter-Regular.ttf'), semibold: lies('js/vendor/fonts/Inter-SemiBold.ttf') },
    icc: lies('js/vendor/sRGB-v2-micro.icc')
};
const { RechLayout, RechZugferd } = ctx;

const FIRMA = { firmenname: 'Musterbetrieb Stackr', name: 'Maria Muster', adresse: 'Musterweg 1', plz: '10115', ort: 'Berlin',
    land: 'DE', steuernummer: '11/222/33333', ustId: 'DE123456789', telefon: '+49 30 1234567', email: 'rechnung@example.org',
    iban: 'DE02120300000000202051', bic: 'BELADEBEXXX', ustMode: 'regel' };
const KUNDE = { firma: 'Beispiel Kunde GmbH', strasse: 'Kundenstrasse 2', plz: '20095', ort: 'Hamburg', land: 'DE', email: 'einkauf@example.com' };

const pos = (beschreibung, menge, einzelpreis, mwstSatz, extra) =>
    Object.assign({ beschreibung, menge, einzelpreis, mwstSatz, einheit: 'Stk' }, extra || {});
const beleg = (nummer, positionen, extra) => Object.assign({
    typ: 'rechnung', nummer, datum: '2026-12-01', lieferdatum: '2026-11-28', datumsOption: 'lieferdatum',
    faelligkeit: '2026-12-15', zahlungsbedingungen: 'Zahlbar innerhalb von 14 Tagen ohne Abzug.', positionen
}, extra || {});

const LANG = 'Ausführliche Leistungsbeschreibung für größere Maßnahmen: Überprüfung, Änderung und Übergabe der Straßenbeleuchtung '
    + 'inklusive Prüfprotokoll, Wartungsvertrag über 12 Monate und Rückerstattung von Gebühren in € nach Aufwand';
const lange = Array.from({ length: 40 }, (_, i) => pos((i + 1) + '. ' + LANG, 1 + (i % 3), 12.5 + i, i % 2 ? 7 : 19));

const PROBEN = [
    ['01-standard-19-7', beleg('RE-2026-001', [pos('Beratungsleistung', 2, 95, 19), pos('Fachbuch', 1, 39.9, 7)]), FIRMA, KUNDE],
    ['02-25a-gebraucht', beleg('RE-2026-002', [pos('Gebrauchte Kamera', 1, 250, 0, { differenzbesteuert: true, warenart: 'gebraucht' })]), FIRMA, KUNDE],
    ['03-gutschrift', beleg('GS-2026-001', [pos('Gutschrift Beratungsleistung', 1, 95, 19)],
        { typ: 'gutschrift', originalRechnungNummer: 'RE-2026-001', originalDatum: '2026-12-01' }), FIRMA, KUNDE],
    // Storno im ZUGFeRD-Modus: Wasserzeichen darf keine Transparenz erzeugen (PDF/A)
    ['04-storno', beleg('ST-2026-001', [pos('Beratungsleistung', -2, 95, 19)],
        { typ: 'stornorechnung', status: 'storniert', originalRechnungNummer: 'RE-2026-001', originalDatum: '2026-12-01',
          stornierungsGrund: 'fehler' }), FIRMA, KUNDE],
    ['05-lange-liste', beleg('RE-2026-005', lange), FIRMA, KUNDE],
    ['06-null-euro-zeile', beleg('RE-2026-006', [pos('Beigabe Muster (kostenlos)', 1, 0, 19), pos('Beratungsleistung', 1, 95, 19), pos('Fachbuch', 2, 19.9, 7)]), FIRMA, KUNDE],
    ['07-ohne-adresse-artikel', beleg('RE-2026-007', [pos('Freie Position ohne Lagerbezug', 3, 33.33, 19)]), FIRMA,
        { firma: 'Sparsam Kunde KG', plz: '50667', ort: 'Köln', land: 'DE' }],
    // Kleinunternehmer ohne Steuernummer/USt-IdNr. und ohne Adresse: muss abgelehnt werden
    ['08-kleinunternehmer-pflichtfehler', beleg('RE-2026-008', [pos('Beratungsleistung', 1, 100, 0)],
        { isKlein: true }), { firmenname: 'Klein Muster', ustMode: 'klein' }, KUNDE, true]
];

(async () => {
    const ziel = path.resolve(process.argv[2] || path.join(process.cwd(), 'zugferd-proben'));
    fs.mkdirSync(ziel, { recursive: true });
    let abweichung = 0;
    for (const [name, inv, settings, kunde, sollAbgelehnt] of PROBEN) {
        try {
            const layout = RechLayout.bauen(inv, settings, kunde, {});
            const bytes = await RechZugferd.erzeuge(layout, 'modern', { inv, settings, kunde }, libs);
            // eingebettete XML wie im Produktpfad erzeugen (identisch zu dem, was erzeuge einbettet)
            const xml = ctx.XRechnung.generate(inv, settings, kunde, { profil: 'en16931' });
            fs.writeFileSync(path.join(ziel, name + '.pdf'), bytes);
            fs.writeFileSync(path.join(ziel, name + '.xml'), xml, 'utf8');
            console.log('ok       ' + name + '  ' + bytes.length + ' Bytes');
            if (sollAbgelehnt) { abweichung++; console.error('  UNERWARTET erzeugt, Gate hat nicht gegriffen'); }
        } catch (e) {
            if (e && e.fehlend) {
                console.log('rejected ' + name + '  0 Bytes');
                e.fehlend.forEach(f => console.log('    - ' + f));
                if (!sollAbgelehnt) abweichung++;
            } else { abweichung++; console.error('FEHLER   ' + name + ': ' + (e && e.stack || e)); }
        }
    }
    if (abweichung) process.exit(1);
})();
