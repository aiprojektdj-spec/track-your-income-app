// Verkaufsimport UI-Logik: js/verkauf-verbindung.js (Plan Task 5).
// Reine Funktionen im vm-Kontext (test/_lade-module.js), gemockter fetch, kein DOM.
// Fehlschlag beendet den Lauf mit Exit-Code 1.
'use strict';

const { ladeModule } = require('./_lade-module');

let pass = 0, total = 0, fail = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { fail++; console.error('✗ FAIL ' + name); }
}

function fakeFetch(status, body) {
    const f = async (url, opts) => {
        f.calls.push({ url, opts });
        return { ok: status >= 200 && status < 300, status, json: async () => body };
    };
    f.calls = [];
    return f;
}

let V = null;
try {
    V = ladeModule(['js/verkauf-verbindung.js']).VerkaufVerbindung;
} catch (e) {
    console.error('✗ FAIL Modul js/verkauf-verbindung.js laedt nicht: ' + e.message);
    process.exit(1);
}

const ANTWORT = { code: 'stk_ABC123', id: '11111111-2222-4333-8444-555555555555', quelle: 'extension', angelegt_am: '2026-12-18T10:00:00+00:00' };

// ── Escaping ──
check('esc maskiert Tags', !V.esc('<img src=x onerror="a">').includes('<img'));
check('esc maskiert Anfuehrungszeichen', V.esc('"x"').includes('&quot;x&quot;'));
check('esc gibt Nicht-Text leer', V.esc(null) === '');

// ── Anzeigetext ──
check('datumAnzeige ISO -> TT.MM.JJJJ', V.datumAnzeige('2026-12-18T10:00:00+00:00') === '18.12.2026');
check('datumAnzeige leer -> Strich', V.datumAnzeige(null) === '-');
check('quelleAnzeige extension', V.quelleAnzeige('extension') === 'Chrome-Extension');
check('quelleAnzeige crosso', V.quelleAnzeige('crosso') === 'Crosso');
check('quelleAnzeige unbekannt', V.quelleAnzeige('<x>') === 'Unbekannte Quelle');

// ── Code nur einmal sichtbar ──
const neu = V.zustandNeu();
check('neuer Zustand hat keinen Klartext', neu.klartext === null && neu.eintrag === null);
check('neuer Zustand zeigt keinen Code', !V.html(neu).includes('stk_'));

const frisch = V.nachErzeugen(neu, ANTWORT);
const hFrisch = V.html(frisch);
check('nach Erzeugen steht der Code genau einmal', hFrisch.split('stk_ABC123').length - 1 === 1);
check('nach Erzeugen gibt es einen kopierbaren Hinweis', /Kopieren|kopieren/.test(hFrisch));

const danach = V.nachAnzeige(frisch);
const hDanach = V.html(danach);
check('nach Anzeige ist der Code nicht mehr im Klartext', danach.klartext === null);
check('nach Anzeige taucht der Code nicht mehr auf', !hDanach.includes('stk_ABC123'));
check('nach Anzeige bleiben Quelle und Datum', hDanach.includes('Chrome-Extension') && hDanach.includes('18.12.2026'));
check('nach Anzeige erneut rendern bleibt ohne Code', !V.html(V.nachAnzeige(danach)).includes('stk_ABC123'));

const mitHtml = V.nachErzeugen(V.zustandNeu(), Object.assign({}, ANTWORT, { code: 'stk_<b>x</b>' }));
check('Code im Klartext wird escaped ausgegeben', V.html(mitHtml).includes('stk_&lt;b&gt;x&lt;/b&gt;') && !V.html(mitHtml).includes('<b>x</b>'));

// ── Widerruf-Pfad ──
const eintrag = { id: ANTWORT.id, quelle: 'extension', angelegt_am: ANTWORT.angelegt_am };
(async () => {
    const f1 = fakeFetch(200, { ok: true });
    const abgebrochen = await V.widerrufen({ eintrag, bestaetigen: () => false, fetchFn: f1, token: () => 'T' });
    check('Widerruf ohne Bestaetigung: kein Aufruf', f1.calls.length === 0 && abgebrochen.status === 'abgebrochen');

    let frage = '';
    const f2 = fakeFetch(200, { ok: true });
    const ok = await V.widerrufen({ eintrag, bestaetigen: (t) => { frage = t; return true; }, fetchFn: f2, token: () => 'T' });
    check('Bestaetigungstext nennt die Quelle', frage.includes('Chrome-Extension'));
    check('Widerruf bestaetigt: genau ein POST auf Widerruf-Route',
        f2.calls.length === 1 && f2.calls[0].url === '/api/verkauf-verbindung-widerruf' && f2.calls[0].opts.method === 'POST');
    check('Widerruf sendet nur die ID', JSON.parse(f2.calls[0].opts.body).id === ANTWORT.id && Object.keys(JSON.parse(f2.calls[0].opts.body)).length === 1);
    check('Widerruf mit Anmeldung als Bearer', f2.calls[0].opts.headers.Authorization === 'Bearer T');
    check('Widerruf Erfolg -> Status widerrufen', ok.status === 'widerrufen');

    const f3 = fakeFetch(401, {});
    const fehl = await V.widerrufen({ eintrag, bestaetigen: () => true, fetchFn: f3, token: () => 'T' });
    check('Widerruf 401 -> Status fehler', fehl.status === 'fehler');

    // ── Erzeugen ──
    const f4 = fakeFetch(200, ANTWORT);
    const er = await V.erzeugen({ quelle: 'crosso', fetchFn: f4, token: () => 'T' });
    check('Erzeugen: POST auf Erzeugungs-Route mit Quelle',
        f4.calls.length === 1 && f4.calls[0].url === '/api/verkauf-verbindung' && JSON.parse(f4.calls[0].opts.body).quelle === 'crosso');
    check('Erzeugen Erfolg liefert Antwort', er.ok === true && er.antwort.code === 'stk_ABC123');

    const f5 = fakeFetch(200, ANTWORT);
    const bad = await V.erzeugen({ quelle: 'evil', fetchFn: f5, token: () => 'T' });
    check('Erzeugen mit unbekannter Quelle: kein Aufruf', f5.calls.length === 0 && bad.ok === false);

    const f6 = fakeFetch(503, {});
    const err = await V.erzeugen({ quelle: 'extension', fetchFn: f6, token: () => 'T' });
    check('Erzeugen Serverfehler -> ok false', err.ok === false);

    console.log(`\n${pass}/${total} bestanden`);
    if (fail > 0) { console.error(`${fail} fehlgeschlagen`); process.exit(1); }
    // Fehlerhinweis ist im Modul verdrahtet und enthält keine Rohfehler
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'verkauf-verbindung.js'), 'utf8');
    check('Fehlerhinweis im Modul (kein Rohfehler)', src.indexOf('noch nicht freigeschaltet') !== -1 && src.indexOf('hinweis = r.') === -1);
    console.log(`\n${pass}/${total} bestanden (inkl. Hinweis-Check)`);
})().catch((e) => { console.error('✗ FAIL unerwartet: ' + e.message); process.exit(1); });
