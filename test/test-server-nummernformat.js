// Rechnungs-Nummernformat im Server-Modus: node test/test-server-nummernformat.js
// =============================================================================
// SQL laeuft hier NICHT (keine Datenbank). Geprueft wird statisch:
//   1. 20261215000001_rechnung_nummernformat.sql: Konventionen (Eigentuemer stackr_app, set_config
//      zuerst, Rechte), Kreis/Sperren/Doppelschutz/Audit unveraendert, Muster aus rech_unternehmen
//   2. Paritaet Server-Pruefung ↔ RechNummer.pruefeMuster: die Regex-Ausdruecke aus der Migration
//      in JS nachgebaut und gegen dieselben Muster laufen lassen (PG-ARE und JS verhalten sich fuer
//      diese einfachen Ausdruecke gleich — gegen echte DB unbestaetigt)
//   3. Formatierung wie in der Migration (replace-Kette, lpad ohne Abschneiden) = RechNummer.format
//   4. ServerStore._zaehlerNachziehen nutzt praefix/jahr/lfd aus der Antwort
// Gegen echte Datenbank offen: Pruefliste im Kopf der Migration.
// =============================================================================
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { ladeModule } = require('./_lade-module');

const ROOT = path.join(__dirname, '..');
const MIG = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261215000001_rechnung_nummernformat.sql'), 'utf8')
    .replace(/--[^\n]*/g, '');

// ── 1. Konventionen ──────────────────────────────────────────────────────────
const nv = /create or replace function nummer_vergeben\(p_user text, p_company text, p_praefix text\)([\s\S]*?)end \$\$;/.exec(MIG);
assert.ok(nv, 'nummer_vergeben fehlt');
const b = nv[1];
assert.ok(/security definer set search_path = public, pg_temp/.test(b));
assert.ok(/begin\s+perform set_config\('stackr\.user', p_user, true\);/.test(b), 'set_config zuerst');
assert.ok(/ist_owner\(c\.id\)/.test(b), 'nur Owner');
assert.ok(/v_kreis := lower\(p_praefix\) \|\| '_' \|\| v_jahr;/.test(b), 'Kreis unveraendert');
assert.ok(/pg_advisory_xact_lock\(hashtext\('stackr-nr:'/.test(b) && /for update/.test(b), 'Sperren');
assert.ok(/exit when not exists[\s\S]*r\.nummer = v_nummer or r\.data->>'nummer' = v_nummer/.test(b), 'Doppelschutz');
assert.ok(/'rech_invoice_counter'/.test(b), 'Startwert aus Zaehler wie bisher');
assert.ok(/insert into audit_log[\s\S]*'nummer_vergeben'/.test(b), 'Audit');
assert.ok(/s\.key = 'rech_unternehmen'/.test(b) && /->'nummernformat'/.test(b), 'Muster aus settings');
assert.ok(/not rech_nummernmuster_gueltig\(v_muster\)/.test(b), 'Server prueft selbst');
assert.ok(/collate "C"/.test(b), 'Stichtag-Vergleich bytegenau wie JS');
assert.ok(/'lfd', v_n/.test(b) && /'jahr', v_jahr/.test(b) && /'praefix', p_praefix/.test(b));
assert.ok(!/nummer_ziehen|datensatz_schreiben/.test(MIG), 'nichts anderes ersetzt');
for (const f of ['rech_nummernmuster_gueltig(text)', 'nummer_vergeben(text, text, text)'])
    assert.ok(new RegExp('alter function ' + f.replace(/[()]/g, '\\$&') + '\\s+owner to stackr_app;').test(MIG), 'owner ' + f);
assert.ok(/revoke all on function rech_nummernmuster_gueltig\(text\)\s+from public, anon, authenticated, service_role;/.test(MIG));
assert.ok(/grant execute on function rech_nummernmuster_gueltig\(text\)\s+to stackr_app;/.test(MIG));
assert.ok(/revoke all on function nummer_vergeben\(text, text, text\) from public, anon, authenticated;/.test(MIG));
assert.ok(/grant execute on function nummer_vergeben\(text, text, text\) to service_role;/.test(MIG));
assert.ok(!/security definer/.test(/function rech_nummernmuster_gueltig[\s\S]*?\$\$;/.exec(MIG)[0]));

// ── 2. Paritaet der Muster-Pruefung ──────────────────────────────────────────
const gv = /function rech_nummernmuster_gueltig\(p_muster text\)[\s\S]*?as \$\$([\s\S]*?)\$\$;/.exec(MIG)[1];
const zeichen = new RegExp(/~ '(\^\[[^']*\]\*\$)'/.exec(gv)[1], 'u');
const zaehle = (tok) => { assert.ok(gv.includes("regexp_matches(p_muster, '" + tok + "', 'g')) = 1"), tok); return new RegExp(tok, 'g'); };
const LFD = zaehle('\\{LFD:[1-9]\\}'), TYP = zaehle('\\{TYP\\}'), JJ = zaehle('\\{JJJJ\\}');
const nachbar = new RegExp(/p_muster !~ '([^']*)'/.exec(gv)[1]);
assert.ok(/char_length\(p_muster\) <= 40/.test(gv) && /p_muster = btrim\(p_muster\)/.test(gv));
const sqlGueltig = (m) => typeof m === 'string' && m !== '' && m === m.replace(/^ +| +$/g, '') && m.length <= 40
    && zeichen.test(m.replace(TYP, '').replace(JJ, '').replace(LFD, ''))
    && (m.match(LFD) || []).length === 1 && (m.match(TYP) || []).length === 1 && (m.match(JJ) || []).length === 1
    && !nachbar.test(m);

const { RechNummer: R } = ladeModule(['rechnungen/js/rechnung-nummer.js'], { Store: { getRechUnternehmen: () => ({}) } });
const proben = ['', 'RE-{JJJJ}', '{TYP}-{LFD:3}{LFD:3}', '{LFD:3}', '{TYP}/{LFD:3}', '{TYP}\\{LFD:3}',
    '<b>{TYP}</b>{LFD:3}', '{TYP}-{LFD:0}', '{TYP}-{XYZ}-{LFD:3}', '{TYP}"{LFD:3}', 'x'.repeat(41) + '{TYP}{LFD:3}',
    '{TYP}-{JJJJ}{JJJJ}{LFD:3}', '{TYP}-{LFD:3}', '{TYP}{LFD:3}-{JJJJ}', ' {TYP}-{JJJJ}-{LFD:3}', '{TYP}-{JJJJ}-{LFD:3}\t',
    "{TYP}'{JJJJ}-{LFD:3}", '{TYP}-{JJJJ}-{LFD:3}', '{TYP}-{LFD:3}-{JJJJ}', '{TYP}{JJJJ}-{LFD:5}', 'Rg. {TYP} {JJJJ}_{LFD:9}',
    'Müller-{TYP}-{JJJJ}-{LFD:4}', 'ß{TYP}.{JJJJ}{LFD:1}', 'x'.repeat(26) + '{TYP}-{JJJJ}{LFD:3}', '{TYP}-{JJJJ}-{LFD:3}{}'];
for (const m of proben)
    assert.strictEqual(sqlGueltig(m), R.pruefeMuster(m) === '', 'Paritaet: ' + JSON.stringify(m));

// ── 3. Formatierung wie Migration ────────────────────────────────────────────
const sqlFormat = (muster, praefix, jahr, n) => {
    const tok = /\{LFD:[1-9]\}/.exec(muster)[0], pad = Number(/[1-9]/.exec(tok)[0]);
    const s = String(n);
    return muster.split('{TYP}').join(praefix).split('{JJJJ}').join(String(jahr)).split(tok).join(s.length >= pad ? s : s.padStart(pad, '0'));
};
const std = (p) => '{TYP}-{JJJJ}-{LFD:' + (p === 'SR' ? 4 : 3) + '}';
assert.ok(b.includes("v_muster := '{TYP}-{JJJJ}-{LFD:' || case when p_praefix = 'SR' then 4 else 3 end || '}';"), 'Standard');
const typen = { RE: 'rechnung', AN: 'angebot', GU: 'gutschrift', SR: 'stornorechnung' };
for (const p of Object.keys(typen)) for (const n of [1, 12, 999, 1000, 123456]) {
    assert.strictEqual(sqlFormat(std(p), p, 2026, n), R.format(typen[p], 2026, n, null), 'Standard ' + p + n);
    for (const m of ['{TYP}-{LFD:4}-{JJJJ}', 'Rg. {TYP} {JJJJ}_{LFD:9}', '{TYP}{JJJJ}-{LFD:1}'])
        assert.strictEqual(sqlFormat(m, p, 2027, n), R.format(typen[p], 2027, n, { muster: m }), m + p + n);
}
assert.strictEqual(sqlFormat(std('SR'), 'SR', 2026, 3), 'SR-2026-0003', 'bisherige Nummern unveraendert');

// ── 4. Browser: Vorschau-Zaehler folgt der Server-Antwort ────────────────────
const SS = fs.readFileSync(path.join(ROOT, 'js/server-store.js'), 'utf8');
assert.ok(/this\._zaehlerNachziehen\(company, nr, r\.json\);/.test(SS));
{
    let z = { _year: 2026, RE: 3 };
    const St = { _companyId: 'co_a', getRechInvoiceCounter: () => z, _rechSet: (k, v) => { z = v; },
        _resetCounterIfNewYear: (c, j) => { if (c._year !== j) { c._year = j; c.RE = 0; c.SR = 0; } } };
    const { ServerStore } = ladeModule(['js/server-store.js'], { Store: St });
    ServerStore._zaehlerNachziehen('co_a', 'RE-0007-2026', { nummer: 'RE-0007-2026', praefix: 'RE', jahr: 2026, lfd: 7 });
    assert.strictEqual(z.RE, 7, 'eigenes Format');
    ServerStore._zaehlerNachziehen('co_a', 'RE-2026-009', { nummer: 'RE-2026-009' });
    assert.strictEqual(z.RE, 9, 'alte Antwort ohne lfd');
    ServerStore._zaehlerNachziehen('co_a', 'X', { praefix: 'XX', jahr: 2026, lfd: 99 });
    assert.strictEqual(z.RE, 9, 'ungueltige Angaben ignoriert');
}
console.log('test-server-nummernformat: ok');
