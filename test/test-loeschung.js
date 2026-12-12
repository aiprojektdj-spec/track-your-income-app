// Cloud-Daten 30 Tage nach Abo-Ende löschen:  node test/test-loeschung.js
//
// Geprüft wird api/_loeschung.js mit Attrappen für Whop, Speicher, Supabase und Make:
//    1) Probelauf (Standard): vormerken, keine Kunden-Mail, nichts gelöscht, Bericht „würde löschen“
//    2) scharf: Mail 1 sofort, Mail 2 ab Tag 23, Löschung erst Tag 30 UND 7 Tage nach Mail 2
//    3) gelöscht werden Snapshots aller Scopes + __account, Scopes, Anhänge, erteilte Freigaben,
//       Pubkey (nicht, wenn selbst Freigabe-Empfänger); Prüfliste wird nie angefasst
//    4) wieder aktiv → aus dem Plan; Owner nie vorgemerkt; past_due zählt als gültig
//    5) Schutz: Whop-Fehler / keine gültige Mitgliedschaft / Massen-Vormerkung → Abbruch ohne Änderung
//    6) ohne E-Mail-Adresse: Löschung an Tag 30 ohne Mail; gescheiterte Mail verschiebt die Löschung
//    7) Migration: Funktionen, Rechte, keine E-Mail-Spalte; blob-cleanup ruft den Lauf auf
'use strict';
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
const T0 = Date.parse('2026-11-01T04:00:00Z');

function welt(o) {
    o = o || {};
    const w = {
        members: o.members || [
            { status: 'active',   user: { id: 'user_A', email: 'a@x.de' } },
            { status: 'canceled', user: { id: 'user_B', email: 'B@x.de' } },
            { status: 'past_due', user: { id: 'user_C', email: 'c@x.de' } },
            { status: 'expired',  user: { id: 'user_D' } },
            { status: 'active',   user: { id: 'user_E', email: 'e@x.de' } }
        ],
        nutzer: o.nutzer || ['user_A', 'user_B', 'user_C', 'user_D', 'user_O', 'user_E'],
        scopes: { user_B: ['co_1'], user_D: [] },
        grantsBy: { user_B: [{ id: 'user_S' }] },
        grantsFor: o.grantsFor || {},
        plan: {}, mails: [], alarme: [], ops: [], whopFail: false
    };
    w.d = {
        env: Object.assign({ WHOP_API_KEY: 'k', SYNC_OWNER_IDS: 'user_O' }, o.env || {}),
        now: T0,
        fetch: async function (url) {
            if (w.whopFail) return { ok: false, status: 500 };
            return { ok: true, json: async () => ({ data: w.members, page_info: { has_next_page: false } }) };
        },
        melden: async function (s, e, d) { w.alarme.push(e + ': ' + d); },
        mail: async function (email, nr, m) { if (w.mailFail) return false; w.mails.push({ email, nr, m }); return true; },
        db: {
            isConfigured: () => true,
            rpc: async function (name, a) {
                w.ops.push(name);
                if (name === 'sync_admin_nutzer') return w.adminNutzer || [];
                if (name === 'sync_server_nutzer') return w.serverNutzer || [];
                if (name === 'server_loeschen') { if (w.serverFail) throw new Error('db'); w.ops.push('server ' + a.p_user); return {}; }
                if (name === 'sync_server_rest_loeschen') { w.ops.push('rest ' + a.p_user); return null; }
                if (name === 'sync_loeschplan_liste') return Object.values(w.plan).map(r => Object.assign({}, r));
                if (name === 'sync_loeschplan_vormerken') { a.p_users.forEach(u => { if (!w.plan[u]) w.plan[u] = { user_id: u, inaktiv_seit: new Date(w.d.now).toISOString(), mail1_am: null, mail2_am: null }; }); return a.p_users.length; }
                if (name === 'sync_loeschplan_mail') { w.plan[a.p_user]['mail' + a.p_nr + '_am'] = new Date(w.d.now).toISOString(); return null; }
                if (name === 'sync_loeschplan_entfernen') { delete w.plan[a.p_user]; return null; }
                throw new Error('rpc ' + name);
            }
        },
        store: {
            configProblem: () => '',
            listUsers: async () => w.nutzer.slice(),
            listScopesAlle: async (u) => (w.scopes[u] || []).slice(),
            del: async (u, s) => { w.ops.push('del ' + u + ' ' + s); },
            clearScopes: async (u) => { w.ops.push('clearScopes ' + u); w.nutzer = w.nutzer.filter(x => x !== u); },
            listGranteesBy: async (u) => w.grantsBy[u] || [],
            listGrantsFor: async (u) => w.grantsFor[u] || [],
            revokeGrant: async (o, g) => { w.ops.push('revoke ' + o + ' ' + g); },
            delPubkey: async (u) => { w.ops.push('delPubkey ' + u); }
        },
        storage: { sweep: async (prefix, age) => { w.ops.push('sweep ' + prefix + ' ' + age); return 0; } }
    };
    return w;
}
const hat = (w, s) => w.ops.indexOf(s) !== -1;
const geloescht = (w, u) => w.ops.some(x => x.indexOf('clearScopes ' + u) === 0);

(async function () {
    // 1 Probelauf
    let w = welt();
    let r = await L.tageslauf(w.d);
    check('1a Probelauf ohne SYNC_LOESCHUNG', r.status === 'probelauf');
    check('1b vorgemerkt: B und D (canceled/expired), nicht A/E (aktiv), C (past_due), O (Owner)',
          Object.keys(w.plan).sort().join() === 'user_B,user_D');
    check('1c keine Kunden-Mail im Probelauf', w.mails.length === 0);
    w.d.now = T0 + 31 * TAG; w.alarme = [];
    r = await L.tageslauf(w.d);
    check('1d Tag 31 im Probelauf: nichts gelöscht', !geloescht(w, 'user_B') && !geloescht(w, 'user_D'));
    check('1e Bericht nennt „würde löschen“ mit IDs', w.alarme.some(a => /PROBELAUF/.test(a) && /wuerde loeschen 2/.test(a) && /user_B/.test(a)));

    // 2 scharf
    w = welt({ env: { SYNC_LOESCHUNG: 'aktiv' } });
    await L.tageslauf(w.d);
    check('2a Mail 1 sofort an B (E-Mail klein), nicht an D (keine Adresse)', w.mails.length === 1 && w.mails[0].email === 'b@x.de' && w.mails[0].nr === 1);
    check('2b Mail 1 nennt Datum Tag 30 und Prüfliste', /1\. Dezember 2026/.test(w.mails[0].m.betreff) && /Prüfwerte/.test(w.mails[0].m.text));
    w.d.now = T0 + 10 * TAG; await L.tageslauf(w.d);
    check('2c Tag 10: keine weitere Mail', w.mails.length === 1);
    w.d.now = T0 + 23 * TAG; await L.tageslauf(w.d);
    check('2d Tag 23: Mail 2', w.mails.length === 2 && w.mails[1].nr === 2 && /Erinnerung/.test(w.mails[1].m.betreff));
    w.d.now = T0 + 29.9 * TAG; await L.tageslauf(w.d);
    check('2e vor Tag 30: nichts gelöscht', !geloescht(w, 'user_B'));
    w.d.now = T0 + 30 * TAG; await L.tageslauf(w.d);
    check('2f Tag 30 und 7 Tage nach Mail 2: B gelöscht, aus dem Plan', geloescht(w, 'user_B') && !w.plan.user_B);

    // 3 Umfang
    check('3a Snapshots co_1 und __account gelöscht', hat(w, 'del user_B co_1') && hat(w, 'del user_B __account'));
    check('3b Anhänge und tmp per Präfix', hat(w, 'sweep stackr/attachments/user_B/ null') && hat(w, 'sweep stackr/tmp/user_B/ null'));
    check('3c erteilte Freigabe widerrufen, Pubkey gelöscht', hat(w, 'revoke user_B user_S') && hat(w, 'delPubkey user_B'));
    check('3d Prüfliste nie angefasst', !w.ops.some(x => /anchor/i.test(x)));
    check('3e D ohne E-Mail an Tag 30 ohne Mail gelöscht', geloescht(w, 'user_D') && !w.mails.some(m => m.email === undefined));
    let w2 = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, grantsFor: { user_B: [{ id: 'user_X' }] } });
    w2.plan.user_B = { user_id: 'user_B', inaktiv_seit: new Date(T0 - 40 * TAG).toISOString(), mail1_am: null, mail2_am: new Date(T0 - 8 * TAG).toISOString() };
    await L.tageslauf(w2.d);
    check('3f selbst Freigabe-Empfänger: Daten weg, Pubkey bleibt', geloescht(w2, 'user_B') && !hat(w2, 'delPubkey user_B'));

    check('3g Supabase-Daten vor den Sync-Daten gelöscht',
          w.ops.indexOf('server user_B') !== -1 && hat(w, 'rest user_B') && w.ops.indexOf('server user_B') < w.ops.indexOf('del user_B co_1') &&
          w.ops.indexOf('rest user_B') > w.ops.indexOf('delPubkey user_B'));
    let w4 = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, nutzer: ['user_A', 'user_E'] });
    w4.serverNutzer = ['user_B'];
    w4.plan.user_B = { user_id: 'user_B', inaktiv_seit: new Date(T0 - 40 * TAG).toISOString(), mail1_am: null, mail2_am: new Date(T0 - 8 * TAG).toISOString() };
    w4.d.storage.sweep = async () => { throw new Error('storage'); };
    await L.tageslauf(w4.d);
    check('3j Abbruch beim Anhang-Loeschen: bleibt im Verzeichnis und im Plan', !hat(w4, 'rest user_B') && !!w4.plan.user_B);
    let w3 = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, nutzer: ['user_A', 'user_E'] });
    w3.serverNutzer = ['user_B', 'user_A'];
    await L.tageslauf(w3.d);
    check('3h Nutzer nur mit Serverdaten wird vorgemerkt', Object.keys(w3.plan).join() === 'user_B');
    w3.plan.user_B = { user_id: 'user_B', inaktiv_seit: new Date(T0 - 40 * TAG).toISOString(), mail1_am: null, mail2_am: new Date(T0 - 8 * TAG).toISOString() };
    w3.serverFail = true;
    await L.tageslauf(w3.d);
    check('3i DB-Fehler: Sync-Daten bleiben, Plan bleibt', !geloescht(w3, 'user_B') && !!w3.plan.user_B);

    let w5 = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, nutzer: ['user_A', 'user_E'] });
    w5.adminNutzer = ['user_A', 'user_B'];
    await L.tageslauf(w5.d);
    check('3k Mitglied ohne Daten wird vorgemerkt, ohne Mail', Object.keys(w5.plan).join() === 'user_B' && !w5.mails.length);
    w5.d.now = T0 + 30 * TAG; await L.tageslauf(w5.d);
    check('3l ... und an Tag 30 geloescht', hat(w5, 'rest user_B') && !w5.plan.user_B && !w5.mails.length);
    let w6 = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, nutzer: ['user_A', 'user_E', 'user_B'] });
    w6.adminNutzer = ['user_F', 'user_G', 'user_H', 'user_I'];
    let r6 = await L.tageslauf(w6.d);
    check('3m Mitglieder ohne Daten: keine Massen-Schwelle, alle vorgemerkt',
          r6.status === 'aktiv' && Object.keys(w6.plan).sort().join() === 'user_B,user_F,user_G,user_H,user_I');
    let w7 = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, nutzer: ['user_A', 'user_B', 'user_D', 'user_F', 'user_G', 'user_H'] });
    w7.adminNutzer = Array.from({ length: 50 }, (_, i) => 'user_Z' + i);
    check('3n viele Admin-Eintraege verwaessern den Daten-Schutz nicht', (await L.tageslauf(w7.d)).grund === 'massen');

    // 4 wieder aktiv
    w = welt({ env: { SYNC_LOESCHUNG: 'aktiv' } });
    await L.tageslauf(w.d);
    w.members[1].status = 'active'; w.d.now = T0 + 5 * TAG;
    await L.tageslauf(w.d);
    check('4a B wieder aktiv → aus dem Plan', !w.plan.user_B);
    check('4b Owner O nie im Plan, past_due C nie', !w.plan.user_O && !w.plan.user_C);
    w.nutzer = w.nutzer.filter(u => u !== 'user_D'); w.d.now = T0 + 6 * TAG;
    await L.tageslauf(w.d);
    check('4c Nutzer ohne Daten mehr → aus dem Plan', !w.plan.user_D);

    // 5 Schutz
    w = welt({ env: { SYNC_LOESCHUNG: 'aktiv' } }); w.whopFail = true;
    r = await L.tageslauf(w.d);
    check('5a Whop-Fehler → Abbruch, kein Plan, Alarm', r.status === 'abbruch' && !Object.keys(w.plan).length && w.alarme.some(a => /whop-fehler/.test(a)));
    w = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, members: [{ status: 'canceled', user: { id: 'user_A' } }] });
    r = await L.tageslauf(w.d);
    check('5b keine gültige Mitgliedschaft → Abbruch', r.status === 'abbruch' && r.grund === 'whop-leer' && !Object.keys(w.plan).length);
    w = welt({ env: { SYNC_LOESCHUNG: 'aktiv' }, nutzer: ['user_A', 'user_B', 'user_D', 'user_F', 'user_G', 'user_H'] });
    r = await L.tageslauf(w.d);
    check('5c 5 von 6 auf einmal inaktiv → Abbruch ohne Änderung', r.grund === 'massen' && !Object.keys(w.plan).length && w.alarme.some(a => /massen/.test(a)));

    // 6 Mail scheitert
    w = welt({ env: { SYNC_LOESCHUNG: 'aktiv' } }); w.mailFail = true;
    await L.tageslauf(w.d);
    w.d.now = T0 + 31 * TAG; await L.tageslauf(w.d);
    check('6a Mail scheitert → B wird an Tag 31 NICHT gelöscht', !geloescht(w, 'user_B'));
    w.mailFail = false; await L.tageslauf(w.d);
    check('6b Mail 2 klappt an Tag 31 → angekündigtes Datum ≥ heute + 7', w.mails.some(m => m.nr === 2 && /9\. Dezember 2026/.test(m.m.betreff)));
    w.d.now = T0 + 37.5 * TAG; await L.tageslauf(w.d);
    check('6c 6,5 Tage nach Mail 2: noch nicht gelöscht', !geloescht(w, 'user_B'));
    w.d.now = T0 + 38 * TAG; await L.tageslauf(w.d);
    check('6d 7 Tage nach Mail 2: gelöscht', geloescht(w, 'user_B'));

    // 8 Whop API v1: Mitgliedschaft nur mit user_id, E-Mail aus /members; /members-Fehler bricht ab
    const W = require(path.join(ROOT, 'api', '_whop-mitglieder.js'));
    const v1 = async (url) => ({ ok: true, json: async () => url.indexOf('/members?') !== -1
        ? { data: [{ email: 'V@X.de', user: { id: 'user_V' } }], page_info: { has_next_page: false } }
        : { data: [{ status: 'canceled', user_id: 'user_V' }], page_info: { has_next_page: false } } });
    const mails = await W.whopEmails({ WHOP_API_KEY: 'k' }, v1);
    check('8a v1: E-Mail aus /members, klein', mails.user_V === 'v@x.de');
    let wirft = false;
    try { await W.whopEmails({ WHOP_API_KEY: 'k' }, async () => ({ ok: false, status: 403 })); } catch (e) { wirft = true; }
    check('8b /members-Fehler wirft (Loeschlauf darf nicht ohne Warnadresse weiterlaufen)', wirft);
    const lsrc = fs.readFileSync(path.join(ROOT, 'api/_loeschung.js'), 'utf8');
    check('8c whopMitglieder holt E-Mails ueber whopEmails ohne try/catch', /var mails = await whopEmails\(env, fetchFn\);/.test(lsrc));

    // 9 Migration Serverdaten (statisch; gegen echte DB noch nicht geprüft)
    const srv = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261203000001_loeschung_server.sql'), 'utf8').replace(/--[^\n]*/g, '');
    check('9a Ausnahme verlangt Schalter, Owner und 30 Tage',
          /current_setting\('stackr\.loeschung', true\) = p_company[\s\S]*?ist_owner\(p_company\)[\s\S]*?interval '30 days'/.test(srv));
    check('9b audit_log: nur alt/neu/details leeren, kein delete/truncate',
          /new\.alt is null and new\.neu is null and new\.details is null/.test(srv) &&
          /grant update \(alt, neu, details\) on table audit_log to stackr_app/.test(srv) &&
          !/delete from audit_log|grant[^;]*delete[^;]*audit_log/i.test(srv));
    check('9c server_loeschen nur für service_role, definer, Eigentümer stackr_app',
          /grant execute on function server_loeschen\(text\)\s+to service_role/.test(srv) &&
          /alter function server_loeschen\(text\)\s+owner to stackr_app/.test(srv) &&
          /returns jsonb language plpgsql security definer[\s\S]*?begin\s+perform set_config\('stackr\.user', p_user, true\);/.test(srv));
    const koerper = (s) => s.replace(/\r/g, '').replace(/--[^\n]*/g, '').match(/function records_gobd_sperre\(\)[\s\S]*?end \$\$;/)[0].replace(/\s+/g, ' ');
    const r7 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261201000001_r7_rechnungen.sql'), 'utf8');
    check('9d Sperr-Trigger = R7-Fassung plus genau der Lösch-Zweig',
          koerper(srv).replace("if tg_op = 'DELETE' then if loeschung_erlaubt(old.company_id) then return old; end if; end if; ", '') === koerper(r7));

    check('9e admin_members: Personendaten, Notizen, Tags weg; Abgleich schreibt sie nicht zurück',
          /on conflict \(whop_user_id\) do update set email = '', name = '', username = ''/.test(srv) &&
          /delete from admin_notes\s+where whop_user_id = p_user/.test(srv) &&
          /delete from admin_member_tags\s+where whop_user_id = p_user/.test(srv) &&
          /create trigger sync_admin_members_anonym before update on admin_members/.test(srv) &&
          /new\.status is distinct from old\.status/.test(srv));
    const zahl = srv.match(/update admin_payments set [\s\S]*?;/)[0];
    check('9f admin_payments: genau die Personenfelder geleert, Beträge/Datum/Währung bleiben, Trigger bei insert und update',
          ['whop_user_id', 'membership_id', 'card_brand', 'card_last4', 'failure_message'].every(f => zahl.indexOf(f + " = ''") !== -1) &&
          !/(amount_cents|refunded_cents|currency|created_at|paid_at)\s*:?=[^=]|delete from admin_payments/.test(srv.replace(/new\.created_at (is null|<=)/g, '')) &&
          /create trigger sync_admin_payments_anonym before insert or update on admin_payments/.test(srv));

    // 7 Migration und Verdrahtung
    const sql = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261026000002_loeschplan.sql'), 'utf8');
    const fns = ['sync_loeschplan_liste()', 'sync_loeschplan_vormerken(text[])', 'sync_loeschplan_mail(text, integer)',
                 'sync_loeschplan_entfernen(text)', 'sync_list_users()', 'sync_delete_pubkey(text)'];
    check('7a alle Funktionen: revoke public/anon/authenticated, grant service_role',
          fns.every(f => sql.indexOf('revoke all on function ' + f) !== -1 && sql.indexOf('grant execute on function ' + f) !== -1));
    check('7b loeschplan ohne E-Mail-Spalte, RLS an', !/create table[\s\S]*?email[\s\S]*?\);/.test(sql.split('alter table')[0]) && /alter table loeschplan enable row level security/.test(sql));
    const bc = fs.readFileSync(path.join(ROOT, 'api/blob-cleanup.js'), 'utf8');
    check('7c blob-cleanup ruft loeschung.laufen(now)', /await loeschung\.laufen\(now\)/.test(bc));
    const ss = fs.readFileSync(path.join(ROOT, 'api/_sync-store.js'), 'utf8');
    check('7d Sync-Adapter: listUsers/delPubkey für Redis und Supabase', (ss.match(/listUsers:/g) || []).length === 3 && (ss.match(/delPubkey:/g) || []).length === 3);

    // 10 Nachbesserung J2 (20261207000001_loeschung_nachbesserung.sql)
    const nb = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261207000001_loeschung_nachbesserung.sql'), 'utf8').replace(/--[^\n]*/g, '');
    const restFn = (nb.match(/create or replace function sync_server_rest_loeschen[\s\S]*?\$\$;/)[0] || '');
    check('10a sync_server_rest_loeschen deckt alle admin_*-Tabellen mit whop_user_id ab',
          ['admin_members', 'admin_notes', 'admin_member_tags', 'admin_payments', 'admin_abuse_flags', 'admin_bulk_items']
              .every(t => restFn.indexOf(t) !== -1));
    check('10b sync_server_rest_loeschen loescht auth_cache',
          /delete from auth_cache\s+where user_id\s*=\s*p_user/.test(restFn));
    check('10c server_loeschen verhindert doppelten daten_geloescht-Eintrag im audit_log',
          /if not exists\s*\(\s*select 1 from audit_log a where a\.company_id = v_c and a\.aktion = 'daten_geloescht'\s*\)/i.test(nb));
    check('10d Rechte & Eigentuemer in Nachbesserung vollstaendig',
          /alter function server_loeschen\(text\)\s+owner to stackr_app/.test(nb) &&
          /grant execute on function server_loeschen\(text\)\s+to service_role/.test(nb) &&
          /grant execute on function sync_server_rest_loeschen\(text\)\s+to service_role/.test(nb));

    // 11 Whop-ID in admin_status_events (20261212000001): leeren, Zeile behalten
    const se = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261212000001_status_events_anonym.sql'), 'utf8').replace(/--[^\n]*/g, '');
    const seRest = (se.match(/create or replace function sync_server_rest_loeschen[\s\S]*?\$\$;/)[0] || '');
    check('11a Kontoloeschung leert die ID und loescht keine Ereigniszeile',
          /update admin_status_events set whop_user_id = '' where whop_user_id = p_user;/.test(seRest) && !/delete from admin_status_events/.test(se));
    check('11b neue Fassung behaelt alle Schritte der alten',
          ['integrations', 'server_nutzer', 'admin_members', 'admin_notes', 'admin_member_tags', 'admin_payments', 'admin_abuse_flags',
           'admin_bulk_items', 'auth_cache', 'alt_sync_umzug', 'alt_sync_vorwarnung'].every(t => seRest.indexOf(t) !== -1));
    check('11c Abgleich nach der Loeschung traegt die ID nicht neu ein (Rueckkehrer ausgenommen)',
          /create trigger sync_admin_status_events_anonym before insert on admin_status_events/.test(se) &&
          /new\.to_status not in \('active', 'trialing', 'past_due'\)/.test(se));

    console.log('\n' + pass + '/' + total + ' bestanden');
    process.exit(pass === total ? 0 : 1);
})().catch(e => { console.log('✗ Abbruch: ' + (e && e.stack)); process.exit(1); });
