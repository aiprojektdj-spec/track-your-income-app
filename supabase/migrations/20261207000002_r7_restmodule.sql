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
