-- R7: Regeln je Modul (Perioden-Sync) & StB-Rolle (company_members.rolle = 'stb_lesen')
-- plan/server-umbau-2026-10-22.md, Abschnitt 6 & 7 (R7).
-- Alle RPCs: security definer, owner stackr_app, set search_path = public, pg_temp,
-- erste Anweisung set_config('stackr.user', p_user, true), execute nur fuer service_role.

create table if not exists stb_einladungen (
    code_hash     text        primary key,
    company_id    text        not null references companies (id) on delete cascade,
    erstellt_von  text        not null,
    erstellt_am   timestamptz not null default now(),
    gueltig_bis   timestamptz not null,
    eingeloest_von text,
    eingeloest_am timestamptz,
    widerrufen_am timestamptz
);
create index if not exists stb_einladungen_company on stb_einladungen (company_id, erstellt_am desc);

alter table stb_einladungen enable row level security;
alter table stb_einladungen force  row level security;

revoke all on table stb_einladungen from public, anon, authenticated, service_role;
grant select, insert, update on table stb_einladungen to stackr_app;

drop policy if exists stb_einladungen_owner on stb_einladungen;
create policy stb_einladungen_owner on stb_einladungen for all to stackr_app
    using (ist_owner(company_id))
    with check (ist_owner(company_id));

-- GoBD-Periode aus Settings (closed_years / ust_perioden) in `perioden` festschreiben.
-- Einmal festgeschriebene Perioden werden nie wieder geoeffnet (GREATEST/COALESCE).
create or replace function periode_eintrag_setzen(
    p_user text, p_company text, p_jahr integer, p_monat smallint, p_quartal smallint,
    p_abgeschlossen boolean, p_eingereicht_am timestamptz
)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or not ist_owner(p_company) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    insert into perioden (company_id, jahr, monat, quartal, abgeschlossen, eingereicht_am, updated_at, updated_by)
    values (p_company, p_jahr, p_monat, p_quartal, coalesce(p_abgeschlossen, false), p_eingereicht_am, now(), p_user)
    on conflict (company_id, jahr, coalesce(monat, 0), coalesce(quartal, 0)) do update
       set abgeschlossen  = perioden.abgeschlossen or excluded.abgeschlossen,
           eingereicht_am = coalesce(perioden.eingereicht_am, excluded.eingereicht_am),
           updated_at     = now(),
           updated_by     = p_user;
end $$;

-- StB-Einladung erstellen (Code-Hash vom Server, Klartext wird nie gespeichert).
create or replace function stb_einladung_erstellen(
    p_user text, p_company text, p_code_hash text, p_ttl_stunden integer
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_bis timestamptz := now() + make_interval(hours => greatest(1, least(coalesce(p_ttl_stunden, 72), 168)));
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or coalesce(p_code_hash, '') = '' then
        raise exception using errcode = '22023', message = 'Parameter fehlt';
    end if;
    if not ist_owner(p_company) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    insert into stb_einladungen (code_hash, company_id, erstellt_von, gueltig_bis)
    values (p_code_hash, p_company, p_user, v_bis);

    insert into audit_log (company_id, aktion, art, entity_id, details)
    values (p_company, 'stb_einladung', 'company_members', p_company, 'gueltig bis ' || to_char(v_bis at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));

    return jsonb_build_object('status', 'ok', 'gueltig_bis', v_bis);
end $$;

-- StB-Einladung einloesen: traegt Nutzer als rolle='stb_lesen' in company_members ein.
create or replace function stb_einladung_einloesen(p_user text, p_code_hash text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_ein  stb_einladungen%rowtype;
    v_name text;
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or coalesce(p_code_hash, '') = '' then
        raise exception using errcode = '22023', message = 'Parameter fehlt';
    end if;
    select * into v_ein from stb_einladungen where code_hash = p_code_hash for update;
    if not found then
        return jsonb_build_object('status', 'ungueltig');
    end if;
    if v_ein.widerrufen_am is not null or v_ein.eingeloest_am is not null or v_ein.gueltig_bis < now() then
        return jsonb_build_object('status', 'abgelaufen');
    end if;

    update stb_einladungen set eingeloest_von = p_user, eingeloest_am = now()
     where code_hash = p_code_hash;

    insert into company_members (company_id, user_id, rolle, revoked_at)
    values (v_ein.company_id, p_user, 'stb_lesen', null)
    on conflict (company_id, user_id) do update
       set revoked_at = case when company_members.rolle = 'stb_lesen' then null else company_members.revoked_at end;

    select name into v_name from companies where id = v_ein.company_id;
    insert into audit_log (company_id, aktion, art, entity_id, details)
    values (v_ein.company_id, 'stb_zugang_aktiviert', 'company_members', p_user, 'rolle=stb_lesen');

    return jsonb_build_object('status', 'ok', 'company_id', v_ein.company_id, 'name', coalesce(v_name, ''));
end $$;

-- StB-Mitglieder und offene Einladungen einer Firma auflisten (nur Owner).
create or replace function stb_mitglieder_lesen(p_user text, p_company text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or not ist_owner(p_company) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    return jsonb_build_object(
        'mitglieder', coalesce((
            select jsonb_agg(jsonb_build_object(
                'user_id', m.user_id, 'rolle', m.rolle, 'created_at', m.created_at, 'revoked_at', m.revoked_at
            ) order by m.created_at desc)
              from company_members m
             where m.company_id = p_company and m.rolle = 'stb_lesen'
        ), '[]'::jsonb),
        'einladungen', coalesce((
            select jsonb_agg(jsonb_build_object(
                'erstellt_am', e.erstellt_am, 'gueltig_bis', e.gueltig_bis, 'eingeloest_am', e.eingeloest_am
            ) order by e.erstellt_am desc)
              from stb_einladungen e
             where e.company_id = p_company and e.widerrufen_am is null and e.eingeloest_am is null and e.gueltig_bis > now()
        ), '[]'::jsonb)
    );
end $$;

-- StB-Zugang widerrufen (revoked_at setzen, Historie bleibt erhalten).
create or replace function stb_zugang_widerrufen(p_user text, p_company text, p_stb_user text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n integer;
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or coalesce(p_stb_user, '') = '' or not ist_owner(p_company) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    update company_members set revoked_at = now()
     where company_id = p_company and user_id = p_stb_user and rolle = 'stb_lesen' and revoked_at is null;
    get diagnostics v_n = row_count;
    if v_n > 0 then
        insert into audit_log (company_id, aktion, art, entity_id, details)
        values (p_company, 'stb_zugang_widerrufen', 'company_members', p_stb_user, 'revoked_at gesetzt');
    end if;
    return jsonb_build_object('status', case when v_n > 0 then 'widerrufen' else 'nicht_gefunden' end);
end $$;

alter function periode_eintrag_setzen(text, text, integer, smallint, smallint, boolean, timestamptz) owner to stackr_app;
alter function stb_einladung_erstellen(text, text, text, integer) owner to stackr_app;
alter function stb_einladung_einloesen(text, text) owner to stackr_app;
alter function stb_mitglieder_lesen(text, text) owner to stackr_app;
alter function stb_zugang_widerrufen(text, text, text) owner to stackr_app;

revoke all on function periode_eintrag_setzen(text, text, integer, smallint, smallint, boolean, timestamptz) from public, anon, authenticated;
revoke all on function stb_einladung_erstellen(text, text, text, integer) from public, anon, authenticated;
revoke all on function stb_einladung_einloesen(text, text) from public, anon, authenticated;
revoke all on function stb_mitglieder_lesen(text, text) from public, anon, authenticated;
revoke all on function stb_zugang_widerrufen(text, text, text) from public, anon, authenticated;

grant execute on function periode_eintrag_setzen(text, text, integer, smallint, smallint, boolean, timestamptz) to service_role;
grant execute on function stb_einladung_erstellen(text, text, text, integer) to service_role;
grant execute on function stb_einladung_einloesen(text, text) to service_role;
grant execute on function stb_mitglieder_lesen(text, text) to service_role;
grant execute on function stb_zugang_widerrufen(text, text, text) to service_role;
