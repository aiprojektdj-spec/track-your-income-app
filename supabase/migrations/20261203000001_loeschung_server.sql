-- Stackr — Löschung der Serverdaten 30 Tage nach Abo-Ende (api/_loeschung.js)
-- =============================================================================
-- Nach 20261202000001_r7_stb_rolle.sql. Erst im Testprojekt, prod zum Livegang. Wiederholbar.
-- Entscheidungen des Users 2026-12-02 (plan/02-ENTSCHEIDUNGEN.md):
--   a) audit_log: alt, neu, details leeren; Zeilen und Hash-Kette (prev_hash/hash) bleiben,
--      user_id bleibt. Der hash geleerter Zeilen lässt sich danach nicht mehr nachrechnen, die
--      Verkettung schon.
--   b) records (auch gesperrte) hart löschen.
-- Dazu: settings, nummernkreise, perioden, anhaenge, user_prefs, StB-Zugänge und -Einladungen,
-- Shopify-Integrationen. Die Firmenzeile bleibt ohne Namen (audit_log verweist darauf), ebenso
-- die Mitgliedschaft des Owners.
--   c) (Variante A) admin_members: E-Mail, Name, Benutzername, Sperrgrund leeren, die Zeile
--      bleibt (Sperre); Notizen und Tags löschen. admin_payments: Zahlungs-ID, Beträge (auch
--      Erstattungen), Datum, Währung, Status bleiben; Nutzer, Mitgliedschaft, Karte und
--      Fehlertext leeren. Keine Aufbewahrungsfrist eingebaut (rechtlich ungeprüft).
--
-- Trigger-Ausnahme, alle Bedingungen zugleich (loeschung_erlaubt):
--   server_loeschen hat stackr.loeschung auf genau diese Firma gesetzt, stackr.user ist ihr
--   Owner und steht seit mindestens 30 Tagen im loeschplan.
--
-- WICHTIG: Diese Datei VOR dem Deploy von api/ ausführen. Ohne sie bricht der ganze tägliche
-- Löschlauf ab (auch für Cloud-Sync-Daten), mit Alarm, ohne etwas zu löschen.
--
-- WICHTIG: Werden 20261022000002_server_datenmodell.sql oder 20261201000001_r7_rechnungen.sql
-- erneut ausgeführt, ersetzen sie die Trigger-Funktionen durch die Fassung OHNE Ausnahme.
-- Danach diese Datei erneut ausführen.
-- =============================================================================

-- ── Wer hat Serverdaten? ─────────────────────────────────────────────────────────
-- service_role darf Datentabellen nicht lesen, deshalb ein eigenes Verzeichnis.
create table if not exists server_nutzer (
    user_id text primary key
);
alter table server_nutzer enable row level security;
revoke all on server_nutzer from public, anon, authenticated;
grant select, insert, update, delete on table server_nutzer to service_role;
grant select, insert on table server_nutzer to stackr_app;
drop policy if exists server_nutzer_eigene on server_nutzer;
create policy server_nutzer_eigene on server_nutzer for all to stackr_app
    using (user_id = current_setting('stackr.user', true))
    with check (user_id = current_setting('stackr.user', true));

insert into server_nutzer (user_id)
    select distinct created_by from companies where deleted_at is null
    on conflict (user_id) do nothing;

create or replace function server_nutzer_merken()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
    insert into server_nutzer (user_id) values (new.created_by) on conflict (user_id) do nothing;
    return new;
end $$;
drop trigger if exists server_nutzer_merken on companies;
create trigger server_nutzer_merken after insert on companies
    for each row execute function server_nutzer_merken();

create or replace function sync_server_nutzer()
returns jsonb language sql stable set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(user_id order by user_id), '[]'::jsonb) from server_nutzer
$$;

alter table admin_members add column if not exists anonymisiert_am timestamptz;

-- Nutzer mit Personendaten im Admin-Spiegel, auch ohne Cloud- oder Serverdaten.
create or replace function sync_admin_nutzer()
returns jsonb language sql stable set search_path = public, pg_temp as $$
    select coalesce(jsonb_agg(u order by u), '[]'::jsonb)
      from (select whop_user_id as u from admin_members where anonymisiert_am is null
            union
            select whop_user_id from admin_payments where whop_user_id <> '') x
$$;

-- Vor der SQL-Funktion: deren Rumpf wird schon beim Anlegen gegen die Spalten geprüft.
alter table admin_payments add column if not exists anonymisiert_am timestamptz;

-- Shopify-Integrationen, Verzeichniseintrag und Personendaten im Admin-Spiegel, nach server_loeschen.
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
    update admin_payments set whop_user_id = '', membership_id = '', card_brand = '',
           card_last4 = '', failure_message = '', anonymisiert_am = now()
     where whop_user_id = p_user;
$$;

-- Der Zahlungs-Abgleich (admin/api/payments-sync.js) darf geleerte Felder nicht zurückschreiben,
-- auch nicht über Zahlungen, die erst nach der Löschung zum ersten Mal ankommen.

create or replace function sync_admin_payments_anonym()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
    if tg_op = 'UPDATE' then
        if old.anonymisiert_am is not null then
            new.anonymisiert_am := old.anonymisiert_am;
        end if;
    end if;
    if new.anonymisiert_am is null and exists (
        select 1 from admin_members m
         where m.whop_user_id = new.whop_user_id and m.anonymisiert_am is not null
           -- Zahlungen nach der Loeschung gehoeren einem Rueckkehrer, auch vor dem Mitglieder-Abgleich
           and (new.created_at is null or new.created_at <= m.anonymisiert_am)) then
        new.anonymisiert_am := now();
    end if;
    if new.anonymisiert_am is not null then
        new.whop_user_id := ''; new.membership_id := ''; new.card_brand := '';
        new.card_last4 := ''; new.failure_message := '';
    end if;
    return new;
end $$;
drop trigger if exists sync_admin_payments_anonym on admin_payments;
create trigger sync_admin_payments_anonym before insert or update on admin_payments
    for each row execute function sync_admin_payments_anonym();

-- Der Whop-Abgleich im Admin-Panel darf geleerte Personendaten nicht zurückschreiben, solange
-- das Mitglied nicht wieder gültig ist.
alter table admin_members add column if not exists anonymisiert_am timestamptz;

create or replace function sync_admin_members_anonym()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
    if old.anonymisiert_am is not null then
        -- Nur beim Wechsel: der Spiegel kann bei der Löschung noch veraltet 'active' zeigen
        if new.status in ('active', 'trialing', 'past_due') and new.status is distinct from old.status then
            new.anonymisiert_am := null;
        else
            new.email := ''; new.name := ''; new.username := '';
        end if;
    end if;
    return new;
end $$;
drop trigger if exists sync_admin_members_anonym on admin_members;
create trigger sync_admin_members_anonym before update on admin_members
    for each row execute function sync_admin_members_anonym();

-- Für api/data.js: Nutzer in der Löschfrist darf noch lesen.
create or replace function sync_loeschplan_eintrag(p_user text)
returns boolean language sql stable set search_path = public, pg_temp as $$
    select exists (select 1 from loeschplan where user_id = p_user)
$$;

-- ── Trigger-Ausnahme ─────────────────────────────────────────────────────────────
grant select on table loeschplan to stackr_app;
drop policy if exists loeschplan_eigene on loeschplan;
create policy loeschplan_eigene on loeschplan for select to stackr_app
    using (user_id = current_setting('stackr.user', true));

create or replace function loeschung_erlaubt(p_company text)
returns boolean language sql stable set search_path = public, pg_temp as $$
    select coalesce(current_setting('stackr.loeschung', true) = p_company, false)
       and ist_owner(p_company)
       and exists (select 1 from loeschplan l
                    where l.user_id = current_setting('stackr.user', true)
                      and l.inaktiv_seit <= now() - interval '30 days')
$$;

create or replace function audit_log_unveraenderlich()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
    -- Einzige Ausnahme: Inhalt leeren bei der Kontolöschung. Verschachtelt, weil TRUNCATE
    -- kein old kennt.
    if tg_op = 'UPDATE' then
        if loeschung_erlaubt(old.company_id)
           and new.alt is null and new.neu is null and new.details is null
           and (to_jsonb(new) - array['alt', 'neu', 'details'])
             = (to_jsonb(old) - array['alt', 'neu', 'details']) then
            return new;
        end if;
    end if;
    raise exception using errcode = 'SR002', message = 'audit_log ist unveraenderlich (' || tg_op || ')';
end $$;

-- Wie in 20261201000001_r7_rechnungen.sql, neu ist nur der erste Zweig.
create or replace function records_gobd_sperre()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
    v_storniert boolean;
begin
    if tg_op = 'DELETE' then
        if loeschung_erlaubt(old.company_id) then return old; end if;
    end if;

    -- Rechnungsbuch (R7): §14-Inhaltssperre wie Store._isRechInvoiceLocked
    if old.art = 'rech_dokumente' then
        v_storniert := coalesce(old.gesperrt_grund, '') = 'storniert'
                       or coalesce(old.data->>'status', '') = 'storniert'
                       or coalesce(old.data->>'_storniert', '') = 'true';
        if not (v_storniert or old.gesperrt_grund is not null
                or coalesce(old.data->>'status', '') in ('versendet', 'bezahlt')
                or periode_festgeschrieben(old.company_id, old.datum)) then
            if tg_op = 'DELETE' then return old; end if;
            return new;
        end if;
        if tg_op = 'UPDATE'
           and new.company_id = old.company_id and new.art = old.art and new.id = old.id
           and new.geloescht = old.geloescht
           and new.datum  is not distinct from old.datum
           and new.nummer is not distinct from old.nummer
           and new.quelle is not distinct from old.quelle
           and (old.data - rech_freie_felder()) = (new.data - rech_freie_felder())
           and not (v_storniert and new.data->>'status' is distinct from 'storniert') then
            return new;
        end if;
        raise exception using errcode = 'SR001',
            message = 'GoBD: Rechnung gesperrt (' || case
                when v_storniert then 'storniert'
                when old.gesperrt_grund is not null then old.gesperrt_grund
                when periode_festgeschrieben(old.company_id, old.datum) then 'festgeschriebene Periode'
                else 'gestellt, nur Status und Zahlungen aenderbar' end || ')';
    end if;

    -- alle anderen Arten: unverändert aus 20261022000002_server_datenmodell.sql
    if old.gesperrt_grund is null and not periode_festgeschrieben(old.company_id, old.datum) then
        if tg_op = 'DELETE' then return old; end if;
        return new;
    end if;
    if tg_op = 'UPDATE' and old.gesperrt_grund is null and new.gesperrt_grund is not null
       and new.company_id = old.company_id and new.art = old.art and new.id = old.id
       and new.data = old.data and new.geloescht = old.geloescht
       and new.datum  is not distinct from old.datum
       and new.nummer is not distinct from old.nummer
       and new.quelle is not distinct from old.quelle then
        return new;
    end if;
    raise exception using errcode = 'SR001',
        message = 'GoBD: Datensatz gesperrt (' || coalesce(old.gesperrt_grund, 'festgeschriebene Periode') || ')';
end $$;

-- ── Rechte, die nur server_loeschen nutzt (stackr_app ist NOLOGIN) ──────────────
grant update (alt, neu, details) on table audit_log to stackr_app;
drop policy if exists audit_log_leeren on audit_log;
create policy audit_log_leeren on audit_log for update to stackr_app
    using (loeschung_erlaubt(company_id)) with check (loeschung_erlaubt(company_id));
grant delete on table nummernkreise, perioden, stb_einladungen, company_members to stackr_app;
drop policy if exists company_members_loeschen on company_members;
create policy company_members_loeschen on company_members for delete to stackr_app
    using (rolle = 'stb_lesen' and loeschung_erlaubt(company_id));

-- ── Löschen (nur der Cron über api/) ─────────────────────────────────────────────
create or replace function server_loeschen(p_user text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_c text;
    v_n integer := 0;
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or not exists (
        select 1 from loeschplan l where l.user_id = p_user and l.inaktiv_seit <= now() - interval '30 days') then
        raise exception using errcode = '42501', message = 'Loeschung nicht faellig';
    end if;
    for v_c in select m.company_id from company_members m
                where m.user_id = p_user and m.rolle = 'owner' and m.revoked_at is null loop
        perform set_config('stackr.loeschung', v_c, true);
        update audit_log set alt = null, neu = null, details = null
         where company_id = v_c and (alt is not null or neu is not null or details is not null);
        delete from records         where company_id = v_c;
        delete from settings        where company_id = v_c;
        delete from nummernkreise   where company_id = v_c;
        delete from perioden        where company_id = v_c;
        delete from anhaenge        where company_id = v_c;
        delete from stb_einladungen where company_id = v_c;
        delete from company_members where company_id = v_c and rolle = 'stb_lesen';
        insert into audit_log (company_id, aktion, art, entity_id, details)
        values (v_c, 'daten_geloescht', 'company', v_c, 'Löschung nach Vertragsende');
        update companies set name = '', rechtsform = null, server_fuehrt = false,
               deleted_at = coalesce(deleted_at, now())
         where id = v_c;
        v_n := v_n + 1;
    end loop;
    perform set_config('stackr.loeschung', '', true);
    delete from user_prefs where user_id = p_user;
    return jsonb_build_object('firmen', v_n);
end $$;

-- ── Eigentümer ──────────────────────────────────────────────────────────────────
alter function server_nutzer_merken()      owner to stackr_app;
alter function loeschung_erlaubt(text)     owner to stackr_app;
alter function audit_log_unveraenderlich() owner to stackr_app;
alter function records_gobd_sperre()       owner to stackr_app;
alter function server_loeschen(text)       owner to stackr_app;

-- ── Rechte ──────────────────────────────────────────────────────────────────────
revoke all on function server_nutzer_merken()          from public, anon, authenticated, service_role;
revoke all on function loeschung_erlaubt(text)         from public, anon, authenticated, service_role;
revoke all on function server_loeschen(text)           from public, anon, authenticated;
revoke all on function sync_server_nutzer()            from public, anon, authenticated;
revoke all on function sync_admin_nutzer()             from public, anon, authenticated;
grant execute on function sync_admin_nutzer()             to service_role;
revoke all on function sync_admin_members_anonym()     from public, anon, authenticated;
grant execute on function sync_admin_members_anonym()     to service_role;
revoke all on function sync_admin_payments_anonym()    from public, anon, authenticated;
grant execute on function sync_admin_payments_anonym()    to service_role;
revoke all on function sync_server_rest_loeschen(text) from public, anon, authenticated;
revoke all on function sync_loeschplan_eintrag(text)   from public, anon, authenticated;
grant execute on function server_nutzer_merken()          to stackr_app;
grant execute on function loeschung_erlaubt(text)         to stackr_app;
grant execute on function server_loeschen(text)           to service_role;
grant execute on function sync_server_nutzer()            to service_role;
grant execute on function sync_server_rest_loeschen(text) to service_role;
grant execute on function sync_loeschplan_eintrag(text)   to service_role;
