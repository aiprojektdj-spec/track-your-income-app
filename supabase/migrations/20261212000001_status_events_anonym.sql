-- Stackr — Whop-ID in admin_status_events nach der Kontoloeschung leeren
-- =============================================================================
-- Braucht 20261207000003_alt_sync_loeschung.sql. Wiederholbar.
--
-- Entscheidung User 2026-12-12 (Option A): Zeile bleibt fuer die Kennzahlen (Status, Tarif,
-- Datum), whop_user_id wird geleert.
--
-- Der Trigger ist noetig, weil der naechste Whop-Abgleich nach der Loeschung einen Statuswechsel
-- ('' -> 'canceled') sieht und die ID sonst neu eintraegt. Rueckkehrer (wieder gueltig) behalten
-- sie, wie bei sync_admin_members_anonym.
-- =============================================================================

create or replace function sync_admin_status_events_anonym()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
    if new.to_status not in ('active', 'trialing', 'past_due') and exists (
        select 1 from admin_members m
         where m.whop_user_id = new.whop_user_id and m.anonymisiert_am is not null) then
        new.whop_user_id := '';
    end if;
    return new;
end $$;
drop trigger if exists sync_admin_status_events_anonym on admin_status_events;
create trigger sync_admin_status_events_anonym before insert on admin_status_events
    for each row execute function sync_admin_status_events_anonym();
revoke all on function sync_admin_status_events_anonym() from public, anon, authenticated;
grant execute on function sync_admin_status_events_anonym() to service_role;

-- Fassung aus 20261207000003 plus admin_status_events.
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
    update admin_status_events set whop_user_id = '' where whop_user_id = p_user;
    update admin_payments set whop_user_id = '', membership_id = '', card_brand = '',
           card_last4 = '', failure_message = '', anonymisiert_am = now()
     where whop_user_id = p_user;
$$;
