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
