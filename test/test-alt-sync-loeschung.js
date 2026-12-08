// 30-Tage-Loeschung des alten E2E-Cloud-Sync-Stands nach Umzug & 6-Monats-Stichtag:
//   node test/test-alt-sync-loeschung.js
// =============================================================================
// Geprueft wird api/_loeschung.js (altSyncTageslauf / altSyncLaufen) mit Attrappen:
//   1) Probelauf (Standard): meldet faellige Umzuege (>= 30 Tage), loescht nichts
//   2) Scharf (ALT_SYNC_LOESCHUNG=aktiv): loescht nur migrierten Scope + Anhaenge; bei letzter
//      Firma auch __account, clearScopes, Grants, Pubkey (nicht als Empfaenger); sync_anchors
//      und Server-Tabellen bleiben unberuehrt
//   3) 6-Monats-Stichtag (ALT_SYNC_STICHTAG): 28-Tage-Vorwarnung, Probelauf, scharfe Loeschung
//   4) Migration 20261207000003_alt_sync_loeschung.sql & api/blob-cleanup.js
// =============================================================================
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'api', '_loeschung.js'));

let pass = 0, total = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else      { console.log('✗ ' + name); }
}

const TAG = 86400000;
const T0 = Date.parse('2027-01-15T04:00:00Z');

function welt(o) {
    o = o || {};
    const w = {
        umzuege: (o.umzuege || []).map(x => Object.assign({}, x)),
        scopes: JSON.parse(JSON.stringify(o.scopes || {})),
        grantsBy: JSON.parse(JSON.stringify(o.grantsBy || {})),
        grantsFor: JSON.parse(JSON.stringify(o.grantsFor || {})),
        ops: [],
        alarme: [],
        erledigt: []
    };
    w.d = {
        env: Object.assign({}, o.env || {}),
        now: o.now || T0,
        melden: async function (s, e, d) { w.alarme.push(s + ':' + e + ': ' + d); },
        db: {
            isConfigured: () => true,
            rpc: async function (name, a) {
                w.ops.push(name);
                if (name === 'sync_umgezogene_firmen') return w.umzuege.filter(x => !x.erledigt);
                if (name === 'sync_alt_sync_erledigt') {
                    w.erledigt.push(a.p_company);
                    w.umzuege.forEach(x => { if (x.company_id === a.p_company) x.erledigt = true; });
                    return null;
                }
                throw new Error('unerwarteter rpc: ' + name);
            }
        },
        store: {
            configProblem: () => '',
            listUsers: async () => Object.keys(w.scopes).filter(u => (w.scopes[u] || []).length > 0),
            listScopesAlle: async (u) => (w.scopes[u] || []).slice(),
            del: async (u, s) => { w.ops.push('del ' + u + ' ' + s); },
            releaseScope: async (u, s) => {
                w.ops.push('releaseScope ' + u + ' ' + s);
                w.scopes[u] = (w.scopes[u] || []).filter(x => x !== s);
            },
            clearScopes: async (u) => {
                w.ops.push('clearScopes ' + u);
                delete w.scopes[u];
            },
            listGranteesBy: async (u) => w.grantsBy[u] || [],
            listGrantsFor: async (u) => w.grantsFor[u] || [],
            revokeGrant: async (o, g) => { w.ops.push('revoke ' + o + ' ' + g); },
            delPubkey: async (u) => { w.ops.push('delPubkey ' + u); }
        },
        storage: {
            sweep: async (prefix, age) => { w.ops.push('sweep ' + prefix + ' ' + age); return 0; }
        }
    };
    return w;
}
const hat = (w, s) => w.ops.indexOf(s) !== -1;

(async function () {
    // 1) Probelauf: < 30 Tage nicht faellig, >= 30 Tage nur gemeldet
    let w = welt({
        umzuege: [
            { company_id: 'co_neu', user_id: 'u1', umgezogen_am: new Date(T0 - 29 * TAG).toISOString() },
            { company_id: 'co_alt', user_id: 'u1', umgezogen_am: new Date(T0 - 30 * TAG).toISOString() }
        ],
        scopes: { u1: ['co_neu', 'co_alt', '__account'] }
    });
    let r = await L.altSyncTageslauf(w.d);
    check('1a Probelauf ist Standard', r.status === 'probelauf');
    check('1b nur >= 30 Tage als faellig gemeldet', r.bericht.umzugFaellig.join() === 'co_alt' && r.bericht.umzugGeloescht === 0);
    check('1c Probelauf loescht nichts und markiert nicht erledigt',
          !w.ops.some(x => x.indexOf('del ') === 0) && w.erledigt.length === 0);
    check('1d Probelauf-Alarm enthaelt PROBELAUF', w.alarme.some(a => /PROBELAUF/.test(a) && /co_alt/.test(a)));

    // 2) Scharf: Mehr-Firmen-Nutzer -> nur migrierte Firma weg, Rest bleibt bis letzte Firma weg
    w = welt({
        env: { ALT_SYNC_LOESCHUNG: 'aktiv' },
        umzuege: [
            { company_id: 'co_1', user_id: 'u1', umgezogen_am: new Date(T0 - 31 * TAG).toISOString() },
            { company_id: 'co_2', user_id: 'u1', umgezogen_am: new Date(T0 - 10 * TAG).toISOString() }
        ],
        scopes: { u1: ['co_1', 'co_2', '__account'] },
        grantsBy: { u1: [{ id: 'stb_1' }] }
    });
    r = await L.altSyncTageslauf(w.d);
    check('2a scharf loescht nur co_1', r.status === 'aktiv' && r.bericht.umzugGeloescht === 1);
    check('2b co_1 Snapshot, Scope und Anhaenge geloescht',
          hat(w, 'del u1 co_1') && hat(w, 'releaseScope u1 co_1') && hat(w, 'sweep stackr/attachments/u1/co_1/ null'));
    check('2c __account, co_2, Grants und Pubkey bleiben solange co_2 noch da ist',
          !hat(w, 'del u1 __account') && !hat(w, 'clearScopes u1') && !hat(w, 'revoke u1 stb_1') && !hat(w, 'delPubkey u1'));
    check('2d co_1 als erledigt markiert', w.erledigt.join() === 'co_1');

    // Jetzt erreicht auch co_2 die 30 Tage
    w.d.now = T0 + 20 * TAG;
    w.ops = [];
    r = await L.altSyncTageslauf(w.d);
    check('2e letzte Firma weg -> __account, clearScopes, Grants und Pubkey geloescht',
          hat(w, 'del u1 co_2') && hat(w, 'del u1 __account') && hat(w, 'clearScopes u1') &&
          hat(w, 'revoke u1 stb_1') && hat(w, 'delPubkey u1'));
    check('2f sync_anchors und server_loeschen werden nie aufgerufen',
          !w.ops.some(x => /anchor|server_loeschen/i.test(x)));

    // 3) Nutzer ohne Cloud-Sync-Daten wird im Scharf-Lauf sauber abgehakt; Grantee behaelt Pubkey
    w = welt({
        env: { ALT_SYNC_LOESCHUNG: 'aktiv' },
        umzuege: [
            { company_id: 'co_lokal', user_id: 'u2', umgezogen_am: new Date(T0 - 40 * TAG).toISOString() },
            { company_id: 'co_stb',   user_id: 'u3', umgezogen_am: new Date(T0 - 40 * TAG).toISOString() }
        ],
        scopes: { u3: ['co_stb', '__account'] },
        grantsFor: { u3: [{ id: 'mandant_1' }] }
    });
    r = await L.altSyncTageslauf(w.d);
    check('3a lokale Firma ohne Cloud-Sync-Scope abgehakt', w.erledigt.indexOf('co_lokal') !== -1 && !hat(w, 'del u2 co_lokal'));
    check('3b StB-Empfaenger behaelt eigenen Pubkey', hat(w, 'clearScopes u3') && !hat(w, 'delPubkey u3'));

    // 4) 6-Monats-Stichtag: 4-Wochen-Vorwarnung, Probelauf, scharfe Loeschung
    const STICHTAG = '2027-07-01T00:00:00Z';
    w = welt({
        env: { ALT_SYNC_STICHTAG: STICHTAG },
        now: Date.parse('2027-06-10T04:00:00Z'), // 21 Tage vor Stichtag (< 28)
        scopes: { u_alt: ['co_vergessen', '__account'] }
    });
    r = await L.altSyncTageslauf(w.d);
    check('4a 4-Wochen-Vorwarnung zaehlt Rest-Nutzer', r.bericht.stichtagVorwarnung === 1 && !hat(w, 'clearScopes u_alt'));

    w = welt({
        env: { ALT_SYNC_STICHTAG: STICHTAG },
        now: Date.parse('2027-07-01T04:00:00Z'),
        scopes: { u_alt: ['co_vergessen', '__account'] }
    });
    r = await L.altSyncTageslauf(w.d);
    check('4b Stichtag im Probelauf loescht nichts, meldet stichtagFaellig',
          r.bericht.stichtagFaellig.join() === 'u_alt' && !hat(w, 'clearScopes u_alt'));

    w = welt({
        env: { ALT_SYNC_STICHTAG: STICHTAG, ALT_SYNC_LOESCHUNG: 'aktiv' },
        now: Date.parse('2027-07-01T04:00:00Z'),
        scopes: { u_alt: ['co_vergessen', '__account'] }
    });
    r = await L.altSyncTageslauf(w.d);
    check('4c Stichtag scharf loescht gesamten Alt-Cloud-Sync des Nutzers',
          r.bericht.stichtagGeloescht === 1 && hat(w, 'del u_alt co_vergessen') &&
          hat(w, 'del u_alt __account') && hat(w, 'clearScopes u_alt') &&
          hat(w, 'sweep stackr/attachments/u_alt/ null'));

    // 5) Migration & blob-cleanup.js statisch
    const mig = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261207000003_alt_sync_loeschung.sql'), 'utf8');
    check('5a Migration legt alt_sync_umzug, Trigger und RPCs an',
          /create table if not exists alt_sync_umzug/.test(mig) &&
          /alt_sync_umzug_merken/.test(mig) &&
          /sync_umgezogene_firmen/.test(mig) &&
          /sync_alt_sync_erledigt/.test(mig));
    const bc = fs.readFileSync(path.join(ROOT, 'api/blob-cleanup.js'), 'utf8');
    check('5b blob-cleanup ruft loeschung.altSyncLaufen(now)', /await loeschung\.altSyncLaufen\(now\)/.test(bc));

    console.log('\n' + pass + '/' + total + ' Tests bestanden');
    assert.strictEqual(pass, total);
})();
