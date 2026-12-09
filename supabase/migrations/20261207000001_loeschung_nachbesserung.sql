-- Stackr — Nachbesserung Löschung (J2 Funde 1, 2, 3)
-- =============================================================================
-- Nach 20261203000001_loeschung_server.sql. Erst im Testprojekt, prod vor
-- Aktivierung von SYNC_LOESCHUNG=aktiv. Wiederholbar.
--
-- J2 Fund 1: sync_server_rest_loeschen bereinigt auch admin_abuse_flags und
--            admin_bulk_items (whop_user_id).
-- J2 Fund 2: server_loeschen schreibt 'daten_geloescht' pro Firma nur einmal ins
--            audit_log (verhindert Doppelbuchung bei Wiederholung nach Teilabbruch).
-- J2 Fund 3: sync_server_rest_loeschen loescht auch auth_cache (user_id).
--            whop_sessions hat keine user_id-Spalte (nur sid + AES-GCM-Chiffrat)
--            und laeuft ueber expires_at / sync_whop_aufraeumen() ab.
-- =============================================================================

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
    update admin_payments set whop_user_id = '', membership_id = '', card_brand = '',
           card_last4 = '', failure_message = '', anonymisiert_am = now()
     where whop_user_id = p_user;
$$;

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
        if not exists (select 1 from audit_log a where a.company_id = v_c and a.aktion = 'daten_geloescht') then
            insert into audit_log (company_id, aktion, art, entity_id, details)
            values (v_c, 'daten_geloescht', 'company', v_c, 'Löschung nach Vertragsende');
        end if;
        update companies set name = '', rechtsform = null, server_fuehrt = false,
               deleted_at = coalesce(deleted_at, now())
         where id = v_c;
        v_n := v_n + 1;
    end loop;
    perform set_config('stackr.loeschung', '', true);
    delete from user_prefs where user_id = p_user;
    return jsonb_build_object('firmen', v_n);
end $$;

alter function server_loeschen(text) owner to stackr_app;

revoke all on function server_loeschen(text)           from public, anon, authenticated;
revoke all on function sync_server_rest_loeschen(text) from public, anon, authenticated;
grant execute on function server_loeschen(text)           to service_role;
grant execute on function sync_server_rest_loeschen(text) to service_role;
