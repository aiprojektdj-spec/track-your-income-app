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
