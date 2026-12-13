// 30-Tage-Loeschung des alten E2E-Cloud-Sync-Stands nach Umzug & 6-Monats-Stichtag:
//   node test/test-alt-sync-loeschung.js
// =============================================================================
// Geprueft wird api/_loeschung.js (altSyncTageslauf / altSyncLaufen) mit Attrappen:
//   1) Probelauf (Standard): meldet faellige Umzuege (>= 30 Tage), loescht nichts
//   2) Scharf (ALT_SYNC_LOESCHUNG=aktiv): loescht nur migrierten Scope + Anhaenge; bei letzter
//      Firma auch __account, clearScopes, Grants, Pubkey (nicht als Empfaenger); sync_anchors
//      und Server-Tabellen bleiben unberuehrt
//   3) 6-Monats-Stichtag (ALT_SYNC_STICHTAG): Vorwarn-Mail, 28-Tage-Schutz, Ausnahme frische Umzuege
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
        mails: [],
        warn: JSON.parse(JSON.stringify(o.warn || {})),
        alarme: [],
        erledigt: []
    };
    w.d = {
        env: Object.assign({}, o.env || {}),
        now: o.now || T0,
        melden: async function (s, e, d) { w.alarme.push(s + ':' + e + ': ' + d); },
        emails: async () => {
            if (o.emailFehler) throw new Error('Whop members HTTP 500');
            return o.emails || {};
        },
        mail: async function (email, text) {
            if (o.mailKaputt) return false;
            w.mails.push({ email: email, betreff: text.betreff, text: text.text });
            return true;
        },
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
                const iso = new Date(w.d.now).toISOString();
                if (name === 'sync_alt_vorwarnung_liste')
                    return Object.keys(w.warn).map(u => Object.assign({ user_id: u }, w.warn[u]));
                if (name === 'sync_alt_vorwarnung_vormerken') {
                    a.p_users.forEach(u => { w.warn[u] = w.warn[u] || { vorgemerkt_am: iso, mail_am: null }; });
                    return null;
                }
                if (name === 'sync_alt_vorwarnung_mail') { w.warn[a.p_user].mail_am = iso; return null; }
                if (name === 'sync_alt_vorwarnung_entfernen') { delete w.warn[a.p_user]; return null; }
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

    // 4) 6-Monats-Stichtag: Vorwarn-Mail, 28-Tage-Schutz, frisch Umgezogene ausgenommen
    const STICHTAG = '2027-07-01T00:00:00Z';
    const AM_STICHTAG = Date.parse('2027-07-01T04:00:00Z');
    const vor = n => new Date(AM_STICHTAG - n * TAG).toISOString();
    const alt = o => welt(Object.assign({
        scopes: { u_alt: ['co_vergessen', '__account'] },
        emails: { u_alt: 'a@example.test' },
        now: AM_STICHTAG
    }, o, { env: Object.assign({ ALT_SYNC_STICHTAG: STICHTAG, ALT_SYNC_LOESCHUNG: 'aktiv' }, o && o.env) }));
    const weg = x => hat(x, 'clearScopes u_alt');

    w = alt({ now: Date.parse('2027-06-10T04:00:00Z') });
    r = await L.altSyncTageslauf(w.d);
    check('4a vor dem Stichtag: Mail an Kunden, Versand gemerkt, nichts geloescht',
          w.mails.length === 1 && w.mails[0].email === 'a@example.test' && !!w.warn.u_alt.mail_am && !weg(w));
    check('4b Mail nennt fruehestens 28 Tage ab Versand', /8\. Juli 2027/.test(w.mails[0].betreff));
    await L.altSyncTageslauf(w.d);
    check('4c keine zweite Mail', w.mails.length === 1);

    w = alt({ now: Date.parse('2027-05-01T04:00:00Z') });
    await L.altSyncTageslauf(w.d);
    check('4d frueher als 28 Tage vor Stichtag: keine Mail', w.mails.length === 0 && !w.warn.u_alt);

    w = alt({ env: { ALT_SYNC_LOESCHUNG: '' } });
    r = await L.altSyncTageslauf(w.d);
    check('4e Probelauf: keine Mail, nichts gemerkt, nichts geloescht, nur gemeldet',
          w.mails.length === 0 && !w.warn.u_alt && !weg(w) && r.bericht.stichtagFaellig.join() === 'u_alt');

    w = alt({});
    await L.altSyncTageslauf(w.d);
    check('4f Stichtag ohne fruehere Warnung: erst warnen, nicht loeschen', w.mails.length === 1 && !weg(w));
    w.d.now = AM_STICHTAG + 27 * TAG;
    await L.altSyncTageslauf(w.d);
    check('4g 27 Tage nach Mail: noch nichts geloescht', !weg(w));
    w.d.now = AM_STICHTAG + 28 * TAG;
    r = await L.altSyncTageslauf(w.d);
    check('4h 28 Tage nach Mail: gesamter Alt-Stand geloescht, Merker entfernt',
          r.bericht.stichtagGeloescht === 1 && weg(w) && hat(w, 'del u_alt co_vergessen') &&
          hat(w, 'del u_alt __account') && hat(w, 'sweep stackr/attachments/u_alt/ null') && !w.warn.u_alt);

    w = alt({ mailKaputt: true, warn: { u_alt: { vorgemerkt_am: vor(90), mail_am: null } } });
    await L.altSyncTageslauf(w.d);
    check('4i Mailversand scheitert: nichts geloescht', !weg(w) && !w.warn.u_alt.mail_am);

    w = alt({ emails: { anderer: 'b@example.test' } });
    await L.altSyncTageslauf(w.d);
    w.d.now = AM_STICHTAG + 28 * TAG;
    await L.altSyncTageslauf(w.d);
    check('4j ohne Adresse: Loeschung 28 Tage nach Vormerken', w.mails.length === 0 && weg(w));

    const gewarnt = { u_alt: { vorgemerkt_am: vor(40), mail_am: vor(40) } };
    w = alt({ emailFehler: true, warn: gewarnt });
    await L.altSyncTageslauf(w.d);
    check('4k Whop-Fehler: Abbruch, nichts geloescht', !weg(w) && w.alarme.some(a => /stichtag-whop/.test(a)));
    w = alt({ emails: {}, warn: gewarnt });
    await L.altSyncTageslauf(w.d);
    check('4l Whop liefert keine Adresse: Abbruch, nichts geloescht', !weg(w) && w.alarme.some(a => /stichtag-whop/.test(a)));

    w = alt({ warn: gewarnt, umzuege: [{ company_id: 'co_vergessen', user_id: 'u_alt', umgezogen_am: vor(10) }] });
    await L.altSyncTageslauf(w.d);
    check('4m Umzug juenger als 30 Tage: am Stichtag ausgenommen', !weg(w) && !hat(w, 'del u_alt co_vergessen'));

    w = alt({ warn: { u_weg: { vorgemerkt_am: vor(40), mail_am: null } } });
    await L.altSyncTageslauf(w.d);
    check('4n Merker ohne Alt-Daten wird entfernt', !w.warn.u_weg);

    // 5) Migration & blob-cleanup.js statisch
    const mig = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261207000003_alt_sync_loeschung.sql'), 'utf8');
    check('5a Migration legt alt_sync_umzug, Trigger und RPCs an',
          /create table if not exists alt_sync_umzug/.test(mig) &&
          /alt_sync_umzug_merken/.test(mig) &&
          /sync_umgezogene_firmen/.test(mig) &&
          /sync_alt_sync_erledigt/.test(mig));
    // Kontoloeschung: die zuletzt definierte sync_server_rest_loeschen muss alt_sync_umzug leeren
    const migDir = path.join(ROOT, 'supabase/migrations');
    const rest = fs.readdirSync(migDir).sort()
        .map(f => fs.readFileSync(path.join(migDir, f), 'utf8'))
        .join('\n').split('create or replace function sync_server_rest_loeschen').pop().split('$$;')[0];
    check('5c Kontoloeschung leert alt_sync_umzug',
          /delete from alt_sync_umzug\s+where user_id\s*=\s*p_user/.test(rest) &&
          /delete from alt_sync_vorwarnung\s+where user_id\s*=\s*p_user/.test(rest));
    const bc = fs.readFileSync(path.join(ROOT, 'api/blob-cleanup.js'), 'utf8');
    check('5b blob-cleanup ruft loeschung.altSyncLaufen(now)', /await loeschung\.altSyncLaufen\(now\)/.test(bc));

    console.log('\n' + pass + '/' + total + ' Tests bestanden');
    assert.strictEqual(pass, total);
})();
