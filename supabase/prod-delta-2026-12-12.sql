-- Prod-Delta R9: 6 Migrationen, die auf stackr-prod fehlen (Abgleich 2026-12-12 gegen pg_proc/pg_tables).
-- Aus supabase/migrations/ zusammengesetzt. Im Supabase SQL Editor als Ganzes ausfuehren.
begin;

-- ===== 20261204000001 =====
-- Stackr — Regeln auf den Server, Module Verkauf und Retouren (Schritt R7, Antigravity E6)
-- =============================================================================
-- Braucht 20261022000002_server_datenmodell.sql, 20261029000001_server_fuehrt.sql und
-- 20261201000001_r7_rechnungen.sql. Unabhängig von 20261202000001_r7_stb_rolle.sql (PR 89).
-- Erst im Testprojekt, prod zum Livegang (R9, User). Wiederholbar.
--
-- Entscheidungen des Users (2026-12-04): F1, F2, F3 wie vorgeschlagen.
--
-- 1. Retourennummer: retoure_nummer_vergeben(p_user, p_company) → { nummer: 'RT-2026-001' }.
--    Kreis 'rt_2026' je Jahr (Serverzeit Europe/Berlin), Start = höchste vorhandene Nummer + 1.
--    Audit 'nummer_vergeben' in derselben Transaktion.
-- 2. Doppelverkauf und Erstattungsgrenze: Trigger r7_verkauf_pruefen, nur bei server_fuehrt
--    (nicht beim Umzug/Spiegel). Geprüft wird nur, was neu dazukommt — vorhandene
--    Doppelverkäufe bleiben bearbeitbar.
--    Ein Artikel ist wieder frei (F2), wenn der alte Verkauf gelöscht, storniert oder
--    gegengebucht ist, seine Rechnung storniert ist, oder der Artikel per Retoure zurückkam
--    (unbeschädigt oder beschädigt).
--    Erstattung (F1): Verkaufspreis + Käuferversand − übrige Erstattungen, Toleranz 0,005 wie
--    js/retouren.js. Rechnungsverkäufe: über alle Zahlungsverkäufe derselben Rechnung.
--    Auf einen stornierten oder gegengebuchten Verkauf gibt es keine Retoure (2026-12-10).
--    Annahme: Ist der Verkauf auf dem Server nicht vorhanden, wird die Retoure nicht geprüft.
--    datensatz_schreiben sperrt vorab die Firmenzeile, parallele Schreibungen laufen also
--    nacheinander; eigene Sperren braucht der Trigger nicht.
--
-- Prüfung statisch: test/test-server-r7-verkauf-retouren.js. Gegen echte Datenbank: Prüfliste dort.
-- =============================================================================

-- ── 1. Nummernkreis ─────────────────────────────────────────────────────────────
create or replace function retoure_nummer_vergeben(p_user text, p_company text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_jahr   integer := extract(year from (now() at time zone 'Europe/Berlin'))::integer;
    v_kreis  text;
    v_n      bigint;
    v_nummer text;
begin
    perform set_config('stackr.user', p_user, true);
    if not exists (select 1 from companies c where c.id = p_company and c.deleted_at is null and ist_owner(c.id)) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    v_kreis := 'rt_' || v_jahr;

    perform pg_advisory_xact_lock(hashtext('stackr-nr:' || p_company || ':' || v_kreis));
    if not exists (select 1 from nummernkreise n where n.company_id = p_company and n.kreis = v_kreis) then
        insert into nummernkreise (company_id, kreis, naechste)
        values (p_company, v_kreis, coalesce(
            (select max(substring(coalesce(r.data->>'nummer', r.nummer) from '^RT-' || v_jahr || '-(\d{1,15})$')::bigint)
               from records r
              where r.company_id = p_company and r.art = 'retouren' and not r.geloescht), 0) + 1);
    end if;

    loop
        select n.naechste into v_n from nummernkreise n
         where n.company_id = p_company and n.kreis = v_kreis for update;
        update nummernkreise set naechste = v_n + 1 where company_id = p_company and kreis = v_kreis;
        v_nummer := 'RT-' || v_jahr || '-' ||
                    case when length(v_n::text) >= 3 then v_n::text else lpad(v_n::text, 3, '0') end;
        exit when not exists (select 1 from records r
                               where r.company_id = p_company and r.art = 'retouren' and not r.geloescht
                                 and r.data->>'nummer' = v_nummer);
    end loop;

    insert into audit_log (company_id, aktion, art, entity_id, details)
    values (p_company, 'nummer_vergeben', 'retouren', v_nummer, 'Nummernkreis ' || v_kreis);
    return jsonb_build_object('nummer', v_nummer);
end $$;

-- ── 2. Helfer ───────────────────────────────────────────────────────────────────
-- Betrag wie parseFloat im Browser, sonst 0
create or replace function r7_betrag(p_text text)
returns numeric language sql immutable set search_path = public, pg_temp as $$
    select coalesce(substring(p_text from '^\s*(-?\d+(?:\.\d+)?)')::numeric, 0)
$$;

-- Verknüpfte Lagerartikel eines Verkaufs: purchaseIds, sonst purchaseId
create or replace function r7_artikel(p_data jsonb)
returns text[] language sql immutable set search_path = public, pg_temp as $$
    select case
        when jsonb_typeof(p_data->'purchaseIds') = 'array'
            then array(select jsonb_array_elements_text(p_data->'purchaseIds'))
        when coalesce(p_data->>'purchaseId', '') <> '' then array[p_data->>'purchaseId']
        else '{}'::text[] end
$$;

-- Weder storniert noch gegengebucht noch selbst Gegenbuchung
create or replace function r7_verkauf_aktiv(p_data jsonb)
returns boolean language sql immutable set search_path = public, pg_temp as $$
    select coalesce(p_data->>'storniert', '') in ('', 'false')
       and coalesce(p_data->>'gegengebucht', '') in ('', 'false')
       and coalesce(p_data->>'_gegenbuchungZu', '') = ''
$$;

-- ── 3. Prüfung ──────────────────────────────────────────────────────────────────
create or replace function r7_verkauf_pruefen()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
    v_pid     text;
    v_alt     text[] := '{}';
    v_sale_id text;
    v_sale    jsonb;
    v_rech    text;
    v_ids     text[];
    v_brutto  numeric;
    v_bisher  numeric;
    v_neu     numeric;
begin
    if not exists (select 1 from companies c where c.id = new.company_id and c.server_fuehrt) then
        return null;
    end if;

    -- J1 Fund 5: Löschen oder Ändern einer Retoure darf keinen bereits weiterverkauften Artikel freistellen
    if new.art = 'retouren' and tg_op = 'UPDATE' and not old.geloescht then
        if (old.data->>'modell' = '2' and coalesce(old.data->>'ware', '') in ('zurueck', 'defekt'))
           or (coalesce(old.data->>'modell', '') <> '2'
               and coalesce(old.data->>'zustand', '') in ('Unbeschädigt', 'Beschädigt')) then
            v_sale_id := old.data->>'saleId';
            if coalesce(v_sale_id, '') <> '' then
                select s.data into v_sale from records s
                 where s.company_id = new.company_id and s.art = 'sales' and s.id = v_sale_id and not s.geloescht;
                v_ids := case when old.data->>'modell' = '2' and jsonb_typeof(old.data->'artikelIds') = 'array'
                              then array(select jsonb_array_elements_text(old.data->'artikelIds'))
                              when v_sale is not null then r7_artikel(v_sale)
                              else '{}'::text[] end;
                foreach v_pid in array v_ids loop
                    if not new.geloescht and new.data->>'saleId' = v_sale_id and (
                        case when new.data->>'modell' = '2'
                             then coalesce(new.data->>'ware', '') in ('zurueck', 'defekt')
                                  and coalesce(new.data->'artikelIds', '[]'::jsonb) ? v_pid
                             else coalesce(new.data->>'zustand', '') in ('Unbeschädigt', 'Beschädigt') end
                    ) then
                        continue;
                    end if;
                    if exists (
                        select 1 from records s2
                         where s2.company_id = new.company_id and s2.art = 'sales' and s2.id <> v_sale_id
                           and not s2.geloescht and r7_verkauf_aktiv(s2.data)
                           and v_pid = any (r7_artikel(s2.data))
                           and not (coalesce(v_sale->>'_invoiceId', '') <> ''
                                    and coalesce(s2.data->>'_invoiceId', '') = v_sale->>'_invoiceId')
                           and not exists (
                                select 1 from records i
                                 where i.company_id = s2.company_id and i.art = 'rech_dokumente'
                                   and i.id = s2.data->>'_invoiceId'
                                   and (i.data->>'status' = 'storniert' or i.data->>'_storniert' = 'true'
                                        or i.gesperrt_grund = 'storniert'))
                           and not exists (
                                select 1 from records r2
                                 where r2.company_id = new.company_id and r2.art = 'retouren' and r2.id <> new.id
                                   and not r2.geloescht and r2.data->>'saleId' = v_sale_id
                                   and case when r2.data->>'modell' = '2'
                                            then coalesce(r2.data->>'ware', '') in ('zurueck', 'defekt')
                                                 and coalesce(r2.data->'artikelIds', '[]'::jsonb) ? v_pid
                                            else coalesce(r2.data->>'zustand', '') in ('Unbeschädigt', 'Beschädigt') end)
                    ) then
                        raise exception using errcode = 'SR001',
                            message = 'Retoure kann nicht geaendert oder geloescht werden: Artikel wurde bereits weiterverkauft';
                    end if;
                end loop;
            end if;
        end if;
    end if;

    if new.geloescht then return null; end if;

    if new.art = 'sales' then
        if not r7_verkauf_aktiv(new.data) then return null; end if;
        if tg_op = 'UPDATE' then
            if not old.geloescht and r7_verkauf_aktiv(old.data) then v_alt := r7_artikel(old.data); end if;
        end if;
        foreach v_pid in array r7_artikel(new.data) loop
            continue when v_pid = any (v_alt);
            if exists (
                select 1 from records s
                 where s.company_id = new.company_id and s.art = 'sales' and s.id <> new.id
                   and not s.geloescht and r7_verkauf_aktiv(s.data)
                   and v_pid = any (r7_artikel(s.data))
                   -- Zahlungen derselben Rechnung sind derselbe Verkauf
                   and not (coalesce(new.data->>'_invoiceId', '') <> ''
                            and coalesce(s.data->>'_invoiceId', '') = new.data->>'_invoiceId')
                   and not exists (
                        select 1 from records i
                         where i.company_id = s.company_id and i.art = 'rech_dokumente'
                           and i.id = s.data->>'_invoiceId'
                           and (i.data->>'status' = 'storniert' or i.data->>'_storniert' = 'true'
                                or i.gesperrt_grund = 'storniert'))
                   and not exists (
                        select 1 from records r
                         where r.company_id = s.company_id and r.art = 'retouren' and not r.geloescht
                           and r.data->>'saleId' = s.id
                           and case when r.data->>'modell' = '2'
                                    then coalesce(r.data->>'ware', '') in ('zurueck', 'defekt')
                                         and coalesce(r.data->'artikelIds', '[]'::jsonb) ? v_pid
                                    else coalesce(r.data->>'zustand', '') in ('Unbeschädigt', 'Beschädigt') end)
            ) then
                raise exception using errcode = 'SR001', message = 'Artikel ist bereits verkauft';
            end if;
        end loop;
        return null;
    end if;

    -- Retoure
    v_sale_id := new.data->>'saleId';
    if coalesce(v_sale_id, '') = '' then return null; end if;
    v_neu := r7_betrag(new.data->>'erstattungBetrag');
    if tg_op = 'UPDATE' then
        if not old.geloescht and old.data->>'saleId' = v_sale_id
           and v_neu <= r7_betrag(old.data->>'erstattungBetrag') then
            return null;
        end if;
    end if;
    select s.data into v_sale from records s
     where s.company_id = new.company_id and s.art = 'sales' and s.id = v_sale_id and not s.geloescht;
    if v_sale is null then return null; end if;
    if not r7_verkauf_aktiv(v_sale) then
        raise exception using errcode = 'SR001', message = 'Verkauf ist storniert oder gegengebucht';
    end if;
    v_rech := coalesce(v_sale->>'_invoiceId', '');

    select array_agg(s.id),
           sum(r7_betrag(s.data->>'verkaufspreis') + r7_betrag(s.data->>'versandkostenKaeufer'))
      into v_ids, v_brutto
      from records s
     where s.company_id = new.company_id and s.art = 'sales' and not s.geloescht
       and (s.id = v_sale_id
            or (v_rech <> '' and s.data->>'_invoiceId' = v_rech
                and r7_verkauf_aktiv(s.data)));

    select coalesce(sum(r7_betrag(r.data->>'erstattungBetrag')), 0) into v_bisher
      from records r
     where r.company_id = new.company_id and r.art = 'retouren' and not r.geloescht
       and r.id <> new.id and r.data->>'saleId' = any (v_ids);

    if v_neu > v_brutto - v_bisher + 0.005 then
        raise exception using errcode = 'SR001',
            message = 'Erstattung ueber dem noch nicht erstatteten Verkaufsbetrag';
    end if;
    return null;
end $$;

-- after: der Doppelimport-Index (quelle) meldet vorher 'doppelt'
drop trigger if exists r7_verkauf_pruefen on records;
create trigger r7_verkauf_pruefen after insert or update on records
    for each row when (new.art in ('sales', 'retouren'))
    execute function r7_verkauf_pruefen();

-- ── Eigentümer ──────────────────────────────────────────────────────────────────
alter function retoure_nummer_vergeben(text, text) owner to stackr_app;
alter function r7_betrag(text)                     owner to stackr_app;
alter function r7_artikel(jsonb)                   owner to stackr_app;
alter function r7_verkauf_aktiv(jsonb)             owner to stackr_app;
alter function r7_verkauf_pruefen()                owner to stackr_app;

-- ── Rechte ──────────────────────────────────────────────────────────────────────
revoke all on function retoure_nummer_vergeben(text, text) from public, anon, authenticated;
revoke all on function r7_betrag(text)                     from public, anon, authenticated, service_role;
revoke all on function r7_artikel(jsonb)                   from public, anon, authenticated, service_role;
revoke all on function r7_verkauf_aktiv(jsonb)             from public, anon, authenticated, service_role;
revoke all on function r7_verkauf_pruefen()                from public, anon, authenticated, service_role;
grant execute on function retoure_nummer_vergeben(text, text) to service_role;
grant execute on function r7_betrag(text)                     to stackr_app;
grant execute on function r7_artikel(jsonb)                   to stackr_app;
grant execute on function r7_verkauf_aktiv(jsonb)             to stackr_app;
grant execute on function r7_verkauf_pruefen()                to stackr_app;

-- ===== 20261207000001 =====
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

-- ===== 20261207000002 =====
-- Stackr — Regeln auf den Server, R7-Restmodule (purchases, expenses, afa_anlagen, Stammdaten)
-- =============================================================================
-- Braucht 20261022000002_server_datenmodell.sql, 20261029000001_server_fuehrt.sql,
-- 20261201000001_r7_rechnungen.sql, 20261203000001_loeschung_server.sql und
-- 20261204000001_r7_verkauf_retouren.sql. Wiederholbar.
--
-- 1. records_gobd_sperre (auf Stand 20261203000001_loeschung_server.sql aufbauend):
--    - Loeschausnahme loeschung_erlaubt(old.company_id) und rech_dokumente bleiben erhalten.
--    - afa_anlagen (E-01): Abgangsdatum darf auch bei festgeschriebener Anschaffungsperiode
--      einmalig ergaenzt werden, sofern das Abgangsdatum >= Anschaffungsdatum und nicht selbst
--      in einer festgeschriebenen Periode liegt und alle uebrigen Felder unveraendert bleiben.
--    - Gegenbuchungs-Storno (F6, Store._gegenbuchen fuer purchases, expenses, sales u. a.):
--      In einer festgeschriebenen Periode darf gesperrt_grund von NULL auf 'gegengebucht'
--      gesetzt werden, wenn nur gegengebucht/storniertAm/stornoGrund/updatedAt/_dev/_checksum
--      geaendert werden (Inhalts- und Betragsfelder bleiben unveraendert).
-- 2. r7_restmodule_pruefen (nur bei companies.server_fuehrt):
--    - purchases: Loeschen (geloescht=true) oder Storno/Gegenbuchung eines Einkaufs wird
--      abgelehnt, solange ein aktiver (nicht stornierter/gegengebuchter) Verkauf darauf
--      verweist (wie Store.deletePurchase).
--    - afa_anlagen: Abgangsdatum muss gueltiges JJJJ-MM-TT sein, >= Anschaffungsdatum liegen
--      und darf nicht in einer festgeschriebenen Periode liegen (wie Store.abgangAfaAnlage).
-- 3. expenses & Stammdaten (rech_kunden, rech_produkte, eb_produkte):
--    - expenses sind ueber records_gobd_sperre (Periodensperre + Gegenbuchung) abgesichert.
--    - Stornierte Stammdaten (rech_kunden, rech_produkte) tragen gesperrt_grund='storniert'
--      und sind damit ueber records_gobd_sperre gesperrt.
--    - StB-Lesezugriff (stb_lesen) greift bereits ueber records_lesen / settings_lesen;
--      Schreibzugriff bleibt ueber records_schreiben / ist_owner auf Owner beschraenkt.
-- =============================================================================

create or replace function records_gobd_sperre()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
    v_storniert boolean;
    v_abgang    date;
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

    -- AfA-Anlagen (E-01): Abgangsdatum darf bei festgeschriebener Anschaffungsperiode
    -- einmalig ergaenzt werden, sofern Abgangsdatum selbst in offener Periode liegt.
    if old.art = 'afa_anlagen' and tg_op = 'UPDATE'
       and old.gesperrt_grund is null and not old.geloescht
       and periode_festgeschrieben(old.company_id, old.datum)
       and coalesce(old.data->>'abgangsdatum', '') = ''
       and coalesce(new.data->>'abgangsdatum', '') ~ '^\d{4}-\d{2}-\d{2}$'
       and new.company_id = old.company_id and new.art = old.art and new.id = old.id
       and new.geloescht = old.geloescht and new.gesperrt_grund is null
       and new.datum  is not distinct from old.datum
       and new.nummer is not distinct from old.nummer
       and new.quelle is not distinct from old.quelle
       and (old.data - array['abgangsdatum', 'updatedAt', '_dev', '_checksum'])
         = (new.data - array['abgangsdatum', 'updatedAt', '_dev', '_checksum']) then
        begin
            v_abgang := (new.data->>'abgangsdatum')::date;
        exception when others then
            v_abgang := null;
        end;
        if v_abgang is not null
           and (old.datum is null or v_abgang >= old.datum)
           and not periode_festgeschrieben(old.company_id, v_abgang) then
            return new;
        end if;
    end if;

    -- alle anderen Arten
    if old.gesperrt_grund is null and not periode_festgeschrieben(old.company_id, old.datum) then
        if tg_op = 'DELETE' then return old; end if;
        return new;
    end if;
    if tg_op = 'UPDATE' and old.gesperrt_grund is null and new.gesperrt_grund is not null
       and new.company_id = old.company_id and new.art = old.art and new.id = old.id
       and new.geloescht = old.geloescht
       and new.datum  is not distinct from old.datum
       and new.nummer is not distinct from old.nummer
       and new.quelle is not distinct from old.quelle
       and (new.data = old.data
            or (new.gesperrt_grund = 'gegengebucht'
                and (old.data - array['gegengebucht', 'storniertAm', 'stornoGrund', 'updatedAt', '_dev', '_checksum'])
                  = (new.data - array['gegengebucht', 'storniertAm', 'stornoGrund', 'updatedAt', '_dev', '_checksum']))) then
        return new;
    end if;
    raise exception using errcode = 'SR001',
        message = 'GoBD: Datensatz gesperrt (' || coalesce(old.gesperrt_grund, 'festgeschriebene Periode') || ')';
end $$;

create or replace function r7_restmodule_pruefen()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
    v_abgang_str text;
    v_abgang     date;
begin
    if not exists (select 1 from companies c where c.id = new.company_id and c.server_fuehrt) then
        return null;
    end if;

    if new.art = 'purchases' then
        if tg_op = 'UPDATE'
           and ((new.geloescht and not old.geloescht)
                or (coalesce(old.gesperrt_grund, '') = ''
                    and coalesce(new.gesperrt_grund, '') in ('storniert', 'gegengebucht'))) then
            if exists (
                select 1 from records s
                 where s.company_id = new.company_id and s.art = 'sales' and not s.geloescht
                   and r7_verkauf_aktiv(s.data)
                   and new.id = any (r7_artikel(s.data))
                   and not exists (
                        select 1 from records i
                         where i.company_id = s.company_id and i.art = 'rech_dokumente'
                           and i.id = s.data->>'_invoiceId'
                           and (i.data->>'status' = 'storniert' or i.data->>'_storniert' = 'true'
                                or i.gesperrt_grund = 'storniert'))
            ) then
                raise exception using errcode = 'SR001',
                    message = 'Einkauf ist mit einem aktiven Verkauf verknuepft';
            end if;
        end if;
        return null;
    end if;

    if new.art = 'afa_anlagen' then
        if new.geloescht then return null; end if;
        v_abgang_str := coalesce(new.data->>'abgangsdatum', '');
        if v_abgang_str = '' then return null; end if;
        if tg_op = 'INSERT' or v_abgang_str is distinct from coalesce(old.data->>'abgangsdatum', '') then
            if v_abgang_str !~ '^\d{4}-\d{2}-\d{2}$' then
                raise exception using errcode = 'SR001', message = 'Abgangsdatum ungueltig';
            end if;
            begin
                v_abgang := v_abgang_str::date;
            exception when others then
                raise exception using errcode = 'SR001', message = 'Abgangsdatum ungueltig';
            end;
            if new.datum is not null and v_abgang < new.datum then
                raise exception using errcode = 'SR001', message = 'Abgangsdatum vor Anschaffungsdatum';
            end if;
            if periode_festgeschrieben(new.company_id, v_abgang) then
                raise exception using errcode = 'SR001', message = 'Abgangsdatum liegt in festgeschriebener Periode';
            end if;
        end if;
        return null;
    end if;

    return null;
end $$;

drop trigger if exists r7_restmodule_pruefen on records;
create trigger r7_restmodule_pruefen after insert or update on records
    for each row when (new.art in ('purchases', 'afa_anlagen'))
    execute function r7_restmodule_pruefen();

alter function records_gobd_sperre()   owner to stackr_app;
alter function r7_restmodule_pruefen() owner to stackr_app;

revoke all on function records_gobd_sperre()   from public, anon, authenticated, service_role;
revoke all on function r7_restmodule_pruefen() from public, anon, authenticated, service_role;
grant execute on function records_gobd_sperre()   to stackr_app;
grant execute on function r7_restmodule_pruefen() to stackr_app;

-- ===== 20261207000003 =====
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

-- ===== 20261208000001 =====
-- Stackr — R9 Restfixes E2 (geloeschte settings) + E5 (serverseitiges Audit-Log lesen)
-- =============================================================================
-- Braucht 20261022000002_server_datenmodell.sql, 20261029000001_server_fuehrt.sql und
-- 20261201000001_r7_rechnungen.sql. Wiederholbar.
--
-- 1. E2 — Einstellungen sauber als geloescht markieren & synchronisieren:
--    - settings.geloescht boolean not null default false
--    - einstellung_schreiben (Signatur unveraendert): setzt geloescht = false beim Schreiben
--      und meldet im Konfliktfall geloescht mit.
--    - einstellung_loeschen(p_user, p_company, p_key, p_version): Soft-Delete mit Versionspruefung,
--      Audit-Log ('loeschen') und GoBD-Schutz fuer closed_years/ust_perioden bei server_fuehrt.
--    - Trigger perioden_aus_settings feuert nur noch bei not new.geloescht.
--    - aenderungen_seit (Signatur unveraendert): liefert 'geloescht', s.geloescht fuer settings.
--
-- 2. E5 — Serverseitiges Audit-Log fuer Zweitgeraete, Z3-Export und StB:
--    - audit_lesen(p_user, p_company, p_seq, p_limit): blaetterndes Lesen aus audit_log je
--      Firma fuer Mitglieder (owner und stb_lesen).
-- =============================================================================

alter table settings add column if not exists geloescht boolean not null default false;

create or replace function einstellung_schreiben(p_user text, p_company text, p_key text, p_data jsonb, p_version integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_alt settings%rowtype;
    v_da  boolean;
    v_seq bigint;
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or p_data is null then
        raise exception using errcode = '22023', message = 'p_user/p_data fehlt';
    end if;
    update companies set change_seq = change_seq + 1
     where id = p_company and deleted_at is null
     returning change_seq into v_seq;
    if v_seq is null then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    select * into v_alt from settings s where s.company_id = p_company and s.key = p_key for update;
    v_da := found;
    if (v_da and p_version is distinct from v_alt.version) or (not v_da and p_version is not null) then
        return jsonb_build_object('status', 'konflikt',
            'version',   case when v_da then v_alt.version end,
            'data',      case when v_da then v_alt.data end,
            'geloescht', case when v_da then v_alt.geloescht else false end);
    end if;
    insert into settings (company_id, key, data, version, geloescht, seq, updated_by)
    values (p_company, p_key, p_data, 1, false, v_seq, p_user)
    on conflict (company_id, key) do update set
        data = excluded.data, version = settings.version + 1, geloescht = false,
        seq = excluded.seq, updated_at = now(), updated_by = excluded.updated_by;
    insert into audit_log (company_id, aktion, art, entity_id, alt, neu)
    values (p_company,
            case when v_da and not v_alt.geloescht then 'aendern' else 'anlegen' end,
            'settings', p_key,
            case when v_da and not v_alt.geloescht then v_alt.data end,
            p_data);
    return jsonb_build_object('status', 'ok',
        'version', case when v_da then v_alt.version + 1 else 1 end,
        'seq', v_seq);
end $$;

create or replace function einstellung_loeschen(p_user text, p_company text, p_key text, p_version integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_alt    settings%rowtype;
    v_seq    bigint;
    v_fuehrt boolean;
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or coalesce(p_key, '') = '' then
        raise exception using errcode = '22023', message = 'p_user/p_key fehlt';
    end if;
    update companies set change_seq = change_seq + 1
     where id = p_company and deleted_at is null
     returning change_seq, server_fuehrt into v_seq, v_fuehrt;
    if v_seq is null then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    select * into v_alt from settings s where s.company_id = p_company and s.key = p_key for update;
    if not found then
        return jsonb_build_object('status', 'fehlt');
    end if;
    if (p_version is not null and p_version is distinct from v_alt.version)
       or (p_version is null and not v_alt.geloescht) then
        return jsonb_build_object('status', 'konflikt',
            'version', v_alt.version, 'data', v_alt.data, 'geloescht', v_alt.geloescht);
    end if;
    if v_fuehrt and p_key in ('closed_years', 'ust_perioden') and exists (
        select 1 from perioden p
         where p.company_id = p_company
           and ((p_key = 'closed_years' and p.abgeschlossen)
                or (p_key = 'ust_perioden' and p.eingereicht_am is not null))
    ) then
        return jsonb_build_object('status', 'gesperrt',
            'grund', 'GoBD: festgeschriebene Perioden koennen nicht geloescht werden',
            'version', v_alt.version, 'data', v_alt.data, 'geloescht', v_alt.geloescht);
    end if;
    if v_alt.geloescht then
        return jsonb_build_object('status', 'ok', 'version', v_alt.version, 'seq', v_alt.seq);
    end if;
    update settings
       set geloescht = true, version = v_alt.version + 1, seq = v_seq,
           updated_at = now(), updated_by = p_user
     where company_id = p_company and key = p_key;
    insert into audit_log (company_id, aktion, art, entity_id, alt)
    values (p_company, 'loeschen', 'settings', p_key, v_alt.data);
    return jsonb_build_object('status', 'ok', 'version', v_alt.version + 1, 'seq', v_seq);
end $$;

drop trigger if exists perioden_aus_settings on settings;
create trigger perioden_aus_settings after insert or update on settings
    for each row when (new.key in ('closed_years', 'ust_perioden') and not new.geloescht)
    execute function perioden_aus_settings();

create or replace function aenderungen_seit(p_user text, p_company text, p_seq bigint, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_stand bigint;
    v_lim   integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
    v_rows  jsonb;
    v_bis   bigint;
    v_n     integer;
begin
    perform set_config('stackr.user', p_user, true);
    select c.change_seq into v_stand from companies c where c.id = p_company and ist_mitglied(c.id);
    if v_stand is null then
        raise exception using errcode = '42501', message = 'kein Zugriff';
    end if;
    with alle as (
        select r.seq, jsonb_build_object('t', 'r', 'art', r.art, 'id', r.id, 'data', r.data,
                   'version', r.version, 'datum', r.datum, 'nummer', r.nummer, 'quelle', r.quelle,
                   'gesperrt_grund', r.gesperrt_grund, 'geloescht', r.geloescht, 'seq', r.seq) as z
          from records r where r.company_id = p_company and r.seq > coalesce(p_seq, 0)
        union all
        select s.seq, jsonb_build_object('t', 's', 'key', s.key, 'data', s.data,
                   'version', s.version, 'geloescht', s.geloescht, 'seq', s.seq) as z
          from settings s where s.company_id = p_company and s.seq > coalesce(p_seq, 0)
    ), seite as (
        select * from alle order by seq limit v_lim + 1
    )
    select coalesce(jsonb_agg(z order by seq) filter (where rn <= v_lim), '[]'::jsonb),
           max(seq) filter (where rn <= v_lim), count(*)
      into v_rows, v_bis, v_n
      from (select seite.*, row_number() over (order by seq) as rn from seite) x;
    return jsonb_build_object('seq', v_stand, 'bis', coalesce(v_bis, p_seq, 0),
                              'mehr', v_n > v_lim, 'rows', v_rows);
end $$;

create or replace function audit_lesen(p_user text, p_company text, p_seq bigint, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_lim  integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
    v_rows jsonb;
    v_bis  bigint;
    v_n    integer;
begin
    perform set_config('stackr.user', p_user, true);
    if not ist_mitglied(p_company) then
        raise exception using errcode = '42501', message = 'kein Zugriff';
    end if;
    with seite as (
        select a.seq, jsonb_build_object(
                   'seq', a.seq, 'ts', a.ts, 'user_id', a.user_id,
                   'aktion', a.aktion, 'art', a.art, 'entity_id', a.entity_id,
                   'alt', a.alt, 'neu', a.neu, 'details', a.details,
                   'prev_hash', a.prev_hash, 'hash', a.hash
               ) as z
          from audit_log a
         where a.company_id = p_company and a.seq > coalesce(p_seq, 0)
         order by a.seq asc
         limit v_lim + 1
    )
    select coalesce(jsonb_agg(z order by seq) filter (where rn <= v_lim), '[]'::jsonb),
           max(seq) filter (where rn <= v_lim), count(*)
      into v_rows, v_bis, v_n
      from (select seite.*, row_number() over (order by seq) as rn from seite) x;
    return jsonb_build_object('bis', coalesce(v_bis, p_seq, 0), 'mehr', v_n > v_lim, 'rows', v_rows);
end $$;

-- ── Eigentümer ──────────────────────────────────────────────────────────────────
alter function einstellung_schreiben(text, text, text, jsonb, integer) owner to stackr_app;
alter function aenderungen_seit(text, text, bigint, integer)          owner to stackr_app;
alter function einstellung_loeschen(text, text, text, integer)        owner to stackr_app;
alter function audit_lesen(text, text, bigint, integer)               owner to stackr_app;

-- ── Rechte ──────────────────────────────────────────────────────────────────────
revoke all on function einstellung_loeschen(text, text, text, integer) from public, anon, authenticated;
revoke all on function audit_lesen(text, text, bigint, integer)          from public, anon, authenticated;
grant execute on function einstellung_loeschen(text, text, text, integer) to service_role;
grant execute on function audit_lesen(text, text, bigint, integer)          to service_role;

-- ===== 20261212000001 =====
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

commit;
