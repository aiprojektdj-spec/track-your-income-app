-- Stackr — 30-Tage-Loeschung des alten E2E-Cloud-Sync-Stands nach Server-Umzug (I6 §6.3 / J5)
-- =============================================================================
-- Braucht 20261022000002_server_datenmodell.sql (audit_log, companies, company_members, stackr_app)
-- und 20261028000001_server_umzug.sql (aktion = 'datenuebernahme'). Wiederholbar.
--
-- service_role darf Datentabellen (audit_log, company_members) nicht direkt lesen; deshalb
-- fuehrt alt_sync_umzug als Verzeichnis der umgezogenen Firmen (Muster server_nutzer in
-- 20261203000001_loeschung_server.sql).
--
-- Aufrufer aus api/_loeschung.js (altSyncTageslauf, taeglich ueber api/blob-cleanup.js):
--   sync_umgezogene_firmen()          → [{ company_id, user_id, umgezogen_am }, ...] (offen)
--   sync_alt_sync_erledigt(p_company) → setzt alt_sync_geloescht_am = now()
-- =============================================================================

create table if not exists alt_sync_umzug (
    company_id            text        primary key,
    user_id               text        not null,
    umgezogen_am          timestamptz not null default now(),
    alt_sync_geloescht_am timestamptz
);

alter table alt_sync_umzug enable row level security;

-- Bestehende Umzuege nachtragen (Migration laeuft als Eigentuemer mit RLS-Befreiung)
insert into alt_sync_umzug (company_id, user_id, umgezogen_am)
    select a.company_id, m.user_id, min(a.ts)
      from audit_log a
      join company_members m on m.company_id = a.company_id and m.rolle = 'owner' and m.revoked_at is null
      join companies c on c.id = a.company_id and c.deleted_at is null
     where a.aktion = 'datenuebernahme'
     group by a.company_id, m.user_id
    on conflict (company_id) do nothing;

-- Kuenftige Umzuege automatisch merken, wenn umzug_abschliessen 'datenuebernahme' schreibt
create or replace function alt_sync_umzug_merken()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
    v_user text := current_setting('stackr.user', true);
begin
    if coalesce(v_user, '') <> '' then
        insert into alt_sync_umzug (company_id, user_id, umgezogen_am)
        values (new.company_id, v_user, coalesce(new.ts, now()))
        on conflict (company_id) do nothing;
    end if;
    return new;
end $$;

drop trigger if exists alt_sync_umzug_merken on audit_log;
create trigger alt_sync_umzug_merken after insert on audit_log
    for each row when (new.aktion = 'datenuebernahme')
    execute function alt_sync_umzug_merken();

-- ── Cron-RPCs (service_role) ────────────────────────────────────────────────────
create or replace function sync_umgezogene_firmen()
returns jsonb language sql stable set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(jsonb_build_object(
        'company_id', company_id, 'user_id', user_id, 'umgezogen_am', umgezogen_am)
        order by umgezogen_am), '[]'::jsonb)
      from alt_sync_umzug
     where alt_sync_geloescht_am is null
$$;

create or replace function sync_alt_sync_erledigt(p_company text)
returns void language sql set search_path = public, pg_temp as $$
    update alt_sync_umzug
       set alt_sync_geloescht_am = now()
     where company_id = p_company
$$;

-- ── Vorwarnung zum Stichtag ─────────────────────────────────────────────────────
create table if not exists alt_sync_vorwarnung (
    user_id       text        primary key,
    vorgemerkt_am timestamptz not null default now(),
    mail_am       timestamptz
);
alter table alt_sync_vorwarnung enable row level security;

create or replace function sync_alt_vorwarnung_liste()
returns jsonb language sql stable set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(to_jsonb(v)), '[]'::jsonb) from alt_sync_vorwarnung v
$$;

create or replace function sync_alt_vorwarnung_vormerken(p_users text[])
returns void language sql set search_path = public, pg_temp as $$
    insert into alt_sync_vorwarnung (user_id) select unnest(p_users) on conflict (user_id) do nothing
$$;

create or replace function sync_alt_vorwarnung_mail(p_user text)
returns void language sql set search_path = public, pg_temp as $$
    update alt_sync_vorwarnung set mail_am = now() where user_id = p_user
$$;

create or replace function sync_alt_vorwarnung_entfernen(p_user text)
returns void language sql set search_path = public, pg_temp as $$
    delete from alt_sync_vorwarnung where user_id = p_user
$$;

revoke all on alt_sync_vorwarnung from public, anon, authenticated;
grant select, insert, update, delete on table alt_sync_vorwarnung to service_role;
revoke all on function sync_alt_vorwarnung_liste()             from public, anon, authenticated;
revoke all on function sync_alt_vorwarnung_vormerken(text[])   from public, anon, authenticated;
revoke all on function sync_alt_vorwarnung_mail(text)          from public, anon, authenticated;
revoke all on function sync_alt_vorwarnung_entfernen(text)     from public, anon, authenticated;
grant execute on function sync_alt_vorwarnung_liste()          to service_role;
grant execute on function sync_alt_vorwarnung_vormerken(text[]) to service_role;
grant execute on function sync_alt_vorwarnung_mail(text)       to service_role;
grant execute on function sync_alt_vorwarnung_entfernen(text)  to service_role;

-- ── Kontoloeschung ──────────────────────────────────────────────────────────────
-- Fassung aus 20261207000001 plus alt_sync_umzug (enthaelt user_id). create or replace
-- behaelt die dort gesetzten Rechte. alt_sync_vorwarnung ebenso.
create or replace function sync_server_rest_loeschen(p_user text)
returns void language sql set search_path = public, pg_temp as $$
    delete from integrations where user_id = p_user;
    delete from server_nutzer where user_id = p_user;
    -- Auch ohne vorhandene Zeile anlegen: sonst brächte der nächste Abgleich die Daten zurück
    insert into admin_members (whop_user_id, anonymisiert_am) values (p_user, now())
    on conflict (whop_user_id) do update set email = '', name = '', username = '',
           -- status leeren: meldet Whop spaeter 'active', ist das ein Wechsel (Marke faellt)
           suspended_reason = '', status = '', anonymisiert_am = now();
    delete from admin_notes       where whop_user_id = p_user;
    delete from admin_member_tags where whop_user_id = p_user;
    delete from admin_abuse_flags where whop_user_id = p_user;
    delete from admin_bulk_items  where whop_user_id = p_user;
    delete from auth_cache        where user_id      = p_user;
    delete from alt_sync_umzug    where user_id      = p_user;
    delete from alt_sync_vorwarnung where user_id    = p_user;
    update admin_payments set whop_user_id = '', membership_id = '', card_brand = '',
           card_last4 = '', failure_message = '', anonymisiert_am = now()
     where whop_user_id = p_user;
$$;

-- ── Rechte ──────────────────────────────────────────────────────────────────────
revoke all on alt_sync_umzug from public, anon, authenticated;
grant select, insert, update, delete on table alt_sync_umzug to service_role;
grant select, insert on table alt_sync_umzug to stackr_app;

drop policy if exists alt_sync_umzug_eigene on alt_sync_umzug;
create policy alt_sync_umzug_eigene on alt_sync_umzug for all to stackr_app
    using (user_id = current_setting('stackr.user', true))
    with check (user_id = current_setting('stackr.user', true));

alter function alt_sync_umzug_merken() owner to stackr_app;
revoke all on function alt_sync_umzug_merken()         from public, anon, authenticated, service_role;
grant execute on function alt_sync_umzug_merken()      to stackr_app;

revoke all on function sync_umgezogene_firmen()        from public, anon, authenticated;
revoke all on function sync_alt_sync_erledigt(text)    from public, anon, authenticated;
grant execute on function sync_umgezogene_firmen()     to service_role;
grant execute on function sync_alt_sync_erledigt(text) to service_role;
