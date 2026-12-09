-- R7: StB-Rolle (company_members.rolle = 'stb_lesen') und Einladungen
-- plan/server-umbau-2026-10-22.md, Abschnitt 7 (R7).
-- Alle Daten-RPCs: security definer, owner stackr_app, set search_path = public, pg_temp,
-- erste Anweisung set_config('stackr.user', p_user, true), execute nur fuer service_role.
-- Die beiden *_intern()-Helfer gehoeren postgres (BYPASSRLS), damit Policies auf
-- company_members ohne Rekursionszyklus pruefen koennen.

create table if not exists stb_einladungen (
    code_hash      text        primary key,
    company_id     text        not null references companies (id) on delete cascade,
    erstellt_von   text        not null,
    erstellt_am    timestamptz not null default now(),
    gueltig_bis    timestamptz not null,
    eingeloest_von text,
    eingeloest_am  timestamptz,
    widerrufen_am  timestamptz
);
create index if not exists stb_einladungen_company on stb_einladungen (company_id, erstellt_am desc);

alter table stb_einladungen enable row level security;
alter table stb_einladungen force  row level security;

revoke all on table stb_einladungen from public, anon, authenticated, service_role;
grant select, insert on table stb_einladungen to stackr_app;
grant update (eingeloest_von, eingeloest_am, widerrufen_am) on table stb_einladungen to stackr_app;

-- Rekursionsfreie Hilfsfunktionen fuer company_members-Policies (gehoeren postgres mit BYPASSRLS).
create or replace function ist_firma_owner_intern(p_company text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
    select exists (
        select 1 from company_members m
         where m.company_id = p_company
           and m.user_id = current_setting('stackr.user', true)
           and m.rolle = 'owner'
           and m.revoked_at is null
    )
$$;

create or replace function hat_stb_einladung_intern(p_company text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
    select exists (
        select 1 from stb_einladungen e
         where e.company_id = p_company
           and e.eingeloest_von = current_setting('stackr.user', true)
           and e.widerrufen_am is null
           and e.eingeloest_am is not null
    )
$$;

revoke all on function ist_firma_owner_intern(text)   from public, anon, authenticated, service_role;
revoke all on function hat_stb_einladung_intern(text) from public, anon, authenticated, service_role;
grant execute on function ist_firma_owner_intern(text)   to stackr_app;
grant execute on function hat_stb_einladung_intern(text) to stackr_app;

-- Policies fuer stb_einladungen
drop policy if exists stb_einladungen_owner              on stb_einladungen;
drop policy if exists stb_einladungen_einloeser_lesen    on stb_einladungen;
drop policy if exists stb_einladungen_einloeser_einloesen on stb_einladungen;

create policy stb_einladungen_owner on stb_einladungen for all to stackr_app
    using (ist_owner(company_id))
    with check (ist_owner(company_id));

-- Lesen fuer Einloesende (stackr_app ist NOLOGIN, nur ueber RPCs erreichbar; noetig um ungueltig vs. abgelaufen zu trennen)
create policy stb_einladungen_einloeser_lesen on stb_einladungen for select to stackr_app
    using (true);

create policy stb_einladungen_einloeser_einloesen on stb_einladungen for update to stackr_app
    using (widerrufen_am is null and eingeloest_am is null and gueltig_bis >= now())
    with check (eingeloest_von = current_setting('stackr.user', true)
                and eingeloest_am is not null
                and widerrufen_am is null);

-- Rechte & Policies fuer company_members (Basis-Migration hatte nur select, insert und nur eigene Zeilen)
grant update (revoked_at) on table company_members to stackr_app;

drop policy if exists company_members_lesen       on company_members;
drop policy if exists company_members_stb_anlegen on company_members;
drop policy if exists company_members_stb_aendern on company_members;

create policy company_members_lesen on company_members for select to stackr_app
    using (user_id = current_setting('stackr.user', true) or ist_firma_owner_intern(company_id));

create policy company_members_stb_anlegen on company_members for insert to stackr_app
    with check (user_id = current_setting('stackr.user', true)
                and rolle = 'stb_lesen'
                and revoked_at is null
                and hat_stb_einladung_intern(company_id));

create policy company_members_stb_aendern on company_members for update to stackr_app
    using ((user_id = current_setting('stackr.user', true) and rolle = 'stb_lesen' and hat_stb_einladung_intern(company_id))
           or (rolle = 'stb_lesen' and ist_firma_owner_intern(company_id)))
    with check ((user_id = current_setting('stackr.user', true) and rolle = 'stb_lesen' and revoked_at is null and hat_stb_einladung_intern(company_id))
                or (rolle = 'stb_lesen' and revoked_at is not null and ist_firma_owner_intern(company_id)));

-- audit_log: Einloesender darf genau den Aktivierungs-Eintrag fuer sich selbst schreiben
drop policy if exists audit_log_stb_aktivierung on audit_log;
create policy audit_log_stb_aktivierung on audit_log for insert to stackr_app
    with check (aktion = 'stb_zugang_aktiviert'
                and art = 'company_members'
                and entity_id = current_setting('stackr.user', true)
                and exists (
                    select 1 from company_members m
                     where m.company_id = audit_log.company_id
                       and m.user_id = current_setting('stackr.user', true)
                       and m.rolle = 'stb_lesen'
                       and m.revoked_at is null
                ));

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
    -- Ohne "for update": das wendet die UPDATE-Policy an und blendet verbrauchte Codes aus.
    select * into v_ein from stb_einladungen where code_hash = p_code_hash;
    if not found then
        return jsonb_build_object('status', 'ungueltig');
    end if;
    -- Eigene Firma: Code nicht verbrauchen, er ist fuer den Steuerberater.
    if ist_owner(v_ein.company_id) then
        return jsonb_build_object('status', 'eigene_firma');
    end if;
    -- Atomar: bei gleichzeitigem Einloesen trifft das update nur einmal.
    update stb_einladungen set eingeloest_von = p_user, eingeloest_am = now()
     where code_hash = p_code_hash
       and widerrufen_am is null and eingeloest_am is null and gueltig_bis >= now();
    if not found then
        return jsonb_build_object('status', 'abgelaufen');
    end if;

    insert into company_members (company_id, user_id, rolle, revoked_at)
    values (v_ein.company_id, p_user, 'stb_lesen', null)
    on conflict (company_id, user_id) do update
       set revoked_at = null
     where company_members.rolle = 'stb_lesen';

    insert into audit_log (company_id, aktion, art, entity_id, details)
    values (v_ein.company_id, 'stb_zugang_aktiviert', 'company_members', p_user, 'rolle=stb_lesen');

    select name into v_name from companies where id = v_ein.company_id;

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
    -- Auch die eingeloeste Einladung entwerten, sonst bliebe hat_stb_einladung_intern wahr.
    update stb_einladungen set widerrufen_am = now()
     where company_id = p_company and eingeloest_von = p_stb_user and widerrufen_am is null;
    if v_n > 0 then
        insert into audit_log (company_id, aktion, art, entity_id, details)
        values (p_company, 'stb_zugang_widerrufen', 'company_members', p_stb_user, 'revoked_at gesetzt');
    end if;
    return jsonb_build_object('status', case when v_n > 0 then 'widerrufen' else 'nicht_gefunden' end);
end $$;

-- Alle offenen, noch nicht eingeloesten Einladungen einer Firma widerrufen (nur Owner).
create or replace function stb_einladungen_widerrufen(p_user text, p_company text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n integer;
begin
    perform set_config('stackr.user', p_user, true);
    if coalesce(p_user, '') = '' or not ist_owner(p_company) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    update stb_einladungen set widerrufen_am = now()
     where company_id = p_company and widerrufen_am is null and eingeloest_am is null;
    get diagnostics v_n = row_count;
    if v_n > 0 then
        insert into audit_log (company_id, aktion, art, entity_id, details)
        values (p_company, 'stb_einladung_widerrufen', 'company_members', p_company, v_n || ' offene Einladungen');
    end if;
    return jsonb_build_object('widerrufen', v_n);
end $$;

alter function stb_einladungen_widerrufen(text, text)            owner to stackr_app;
revoke all on function stb_einladungen_widerrufen(text, text)    from public, anon, authenticated;
grant execute on function stb_einladungen_widerrufen(text, text) to service_role;

alter function stb_einladung_erstellen(text, text, text, integer) owner to stackr_app;
alter function stb_einladung_einloesen(text, text)               owner to stackr_app;
alter function stb_mitglieder_lesen(text, text)                  owner to stackr_app;
alter function stb_zugang_widerrufen(text, text, text)           owner to stackr_app;

revoke all on function stb_einladung_erstellen(text, text, text, integer) from public, anon, authenticated;
revoke all on function stb_einladung_einloesen(text, text)               from public, anon, authenticated;
revoke all on function stb_mitglieder_lesen(text, text)                  from public, anon, authenticated;
revoke all on function stb_zugang_widerrufen(text, text, text)           from public, anon, authenticated;

grant execute on function stb_einladung_erstellen(text, text, text, integer) to service_role;
grant execute on function stb_einladung_einloesen(text, text)               to service_role;
grant execute on function stb_mitglieder_lesen(text, text)                  to service_role;
grant execute on function stb_zugang_widerrufen(text, text, text)           to service_role;
