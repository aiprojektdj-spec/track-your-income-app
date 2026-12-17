-- Stackr — Regeln auf den Server, Modul Rechnungen (Schritt R7 aus plan/server-umbau-2026-10-22.md, P3)
-- =============================================================================
-- Braucht 20261022000002_server_datenmodell.sql. Erst im Testprojekt, prod zum Livegang (R9, User).
-- Wiederholbar.
--
-- Entscheidungen des Users (2026-12-01): N1 a, S1 ja, S2 ja.
--
-- 1. Nummernkreis (N1 a): nummer_vergeben(p_user, p_company, p_praefix) zieht die nächste
--    Rechnungsnummer, bevor der Browser das Dokument speichert. Ziehen und Audit-Eintrag
--    'nummer_vergeben' laufen in einer Transaktion. Eine Nummer, die vergeben, aber nie
--    gespeichert wurde (Absturz zwischen Ziehen und Speichern), ist damit im Protokoll belegt.
--      Format wie im Browser (Store.nextRechInvoiceNumber): RE-2026-001, AN-, GU- (3 Stellen),
--      SR-2026-0001 (4 Stellen); längere Zahlen werden nicht abgeschnitten.
--      Kreis je Präfix und Jahr ('re_2026' …), Jahr = Serverzeit Europe/Berlin.
--      Erster Zug eines Kreises (z. B. nach dem Umzug): Start = max(Zähler aus settings
--      'rech_invoice_counter', wenn _year passt; höchste vorhandene Nummer dieses Präfixes/Jahres
--      in rech_dokumente) + 1. Damit braucht der Umzug keinen eigenen Schritt.
--      Nummer schon belegt (frei eingetippt): weiterzählen; die übersprungene ist ja vergeben.
--    Zeilensperre: select … for update auf nummernkreise; das Anlegen der Zeile schützt eine
--    Advisory-Sperre je Firma und Kreis.
--
-- 2. Festschreibung: perioden wird aus den Browser-Einstellungen gespiegelt (Trigger auf
--    settings). closed_years [2025, …] → Jahreszeile abgeschlossen; ust_perioden
--    [{ year, monat | quartal (0–3), eingereichtAm }] → Monats-/Quartalszeile (Quartal 1–4),
--    eingereicht_am. Fehlt ein Jahr/eine Periode in der neuen Liste, wird sie wieder geöffnet
--    (wie Store.reopenYear im Browser; der Browser schreibt dazu einen Protokolleintrag).
--
-- 3. Rechnungssperre (S1, S2), nur art 'rech_dokumente', in records_gobd_sperre:
--    gesperrt, wenn storniert (status oder gesperrt_grund), versendet, bezahlt oder Datum in
--    festgeschriebener Periode — wie Store._isRechInvoiceLocked. Dann:
--      - Löschen: abgelehnt.
--      - Ändern: nur die Ablauf-Felder (s. rech_freie_felder), Inhalt (§14 UStG) bleibt.
--        Ein storniertes Dokument bleibt storniert (status darf nicht zurück).
--    Annahme: status 'ueberfaellig' sperrt nicht (der Browser sperrt es auch nicht).
--    Annahme: Angebote fallen unter dieselbe Regel (der Browser behandelt sie gleich).
--
-- Prüfung statisch: test/test-server-r7-rechnungen.js. Gegen echte Datenbank: Prüfliste dort im
-- Kopf (Preview-Branch).
-- =============================================================================

-- ── 1. Nummernkreis ─────────────────────────────────────────────────────────────
create or replace function nummer_vergeben(p_user text, p_company text, p_praefix text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_jahr   integer := extract(year from (now() at time zone 'Europe/Berlin'))::integer;
    v_kreis  text;
    v_pad    integer;
    v_zaehler jsonb;
    v_start  bigint;
    v_n      bigint;
    v_nummer text;
begin
    perform set_config('stackr.user', p_user, true);
    if p_praefix is null or p_praefix not in ('RE', 'AN', 'GU', 'SR') then
        raise exception using errcode = '22023', message = 'Praefix ungueltig';
    end if;
    if not exists (select 1 from companies c where c.id = p_company and c.deleted_at is null and ist_owner(c.id)) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;
    v_kreis := lower(p_praefix) || '_' || v_jahr;
    v_pad   := case when p_praefix = 'SR' then 4 else 3 end;

    perform pg_advisory_xact_lock(hashtext('stackr-nr:' || p_company || ':' || v_kreis));
    if not exists (select 1 from nummernkreise n where n.company_id = p_company and n.kreis = v_kreis) then
        select s.data into v_zaehler from settings s where s.company_id = p_company and s.key = 'rech_invoice_counter';
        v_start := greatest(
            case when (v_zaehler->>'_year') = v_jahr::text and coalesce(v_zaehler->>p_praefix, '') ~ '^\d{1,15}$'
                 then (v_zaehler->>p_praefix)::bigint else 0 end,
            coalesce((select max(substring(coalesce(r.nummer, r.data->>'nummer')
                                           from '^' || p_praefix || '-' || v_jahr || '-(\d{1,15})$')::bigint)
                        from records r
                       where r.company_id = p_company and r.art = 'rech_dokumente' and not r.geloescht), 0)
        ) + 1;
        insert into nummernkreise (company_id, kreis, naechste) values (p_company, v_kreis, v_start);
    end if;

    loop
        select n.naechste into v_n from nummernkreise n
         where n.company_id = p_company and n.kreis = v_kreis for update;
        update nummernkreise set naechste = v_n + 1 where company_id = p_company and kreis = v_kreis;
        v_nummer := p_praefix || '-' || v_jahr || '-' ||
                    case when length(v_n::text) >= v_pad then v_n::text else lpad(v_n::text, v_pad, '0') end;
        exit when not exists (select 1 from records r
                               where r.company_id = p_company and r.art = 'rech_dokumente'
                                 and (r.nummer = v_nummer or r.data->>'nummer' = v_nummer));
    end loop;

    insert into audit_log (company_id, aktion, art, entity_id, details)
    values (p_company, 'nummer_vergeben', 'rech_dokumente', v_nummer, 'Nummernkreis ' || v_kreis);
    return jsonb_build_object('nummer', v_nummer);
end $$;

-- ── 2. perioden aus den Einstellungen spiegeln ──────────────────────────────────
create or replace function perioden_aus_settings()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
    v_user  text := coalesce(nullif(current_setting('stackr.user', true), ''), new.updated_by);
    v_e     jsonb;
    v_jahr  integer;
    v_monat smallint;
    v_quart smallint;
    v_am    timestamptz;
begin
    if new.key = 'closed_years' then
        update perioden set abgeschlossen = false, updated_at = now(), updated_by = v_user
         where company_id = new.company_id and monat is null and quartal is null and abgeschlossen;
        if jsonb_typeof(new.data) = 'array' then
            for v_e in select * from jsonb_array_elements(new.data) loop
                continue when coalesce(v_e #>> '{}', '') !~ '^\d{4}$';
                v_jahr := (v_e #>> '{}')::integer;
                insert into perioden as p (company_id, jahr, monat, quartal, abgeschlossen, updated_by)
                values (new.company_id, v_jahr, null, null, true, v_user)
                on conflict (company_id, jahr, coalesce(monat, 0), coalesce(quartal, 0))
                do update set abgeschlossen = true, updated_at = now(), updated_by = v_user;
            end loop;
        end if;
    elsif new.key = 'ust_perioden' then
        update perioden set eingereicht_am = null, updated_at = now(), updated_by = v_user
         where company_id = new.company_id and (monat is not null or quartal is not null)
           and eingereicht_am is not null;
        if jsonb_typeof(new.data) = 'array' then
            for v_e in select * from jsonb_array_elements(new.data) loop
                continue when jsonb_typeof(v_e) <> 'object' or coalesce(v_e->>'year', '') !~ '^\d{4}$'
                           or coalesce(v_e->>'eingereichtAm', '') = '';
                v_jahr := (v_e->>'year')::integer;
                -- wie Store.isPeriodLocked: monat gesetzt (1–12) → Monat, sonst Quartal 0–3
                if coalesce(v_e->>'monat', '') ~ '^\d{1,2}$' and (v_e->>'monat')::integer between 1 and 12 then
                    v_monat := (v_e->>'monat')::smallint; v_quart := null;
                elsif coalesce(v_e->>'quartal', '') ~ '^[0-3]$' then
                    v_monat := null; v_quart := (v_e->>'quartal')::smallint + 1;
                else
                    continue;
                end if;
                begin
                    v_am := (v_e->>'eingereichtAm')::timestamptz;
                exception when others then
                    v_am := now();
                end;
                insert into perioden as p (company_id, jahr, monat, quartal, eingereicht_am, updated_by)
                values (new.company_id, v_jahr, v_monat, v_quart, v_am, v_user)
                on conflict (company_id, jahr, coalesce(monat, 0), coalesce(quartal, 0))
                do update set eingereicht_am = v_am, updated_at = now(), updated_by = v_user;
            end loop;
        end if;
    end if;
    return null;
end $$;

drop trigger if exists perioden_aus_settings on settings;
create trigger perioden_aus_settings after insert or update on settings
    for each row when (new.key in ('closed_years', 'ust_perioden'))
    execute function perioden_aus_settings();

-- ── 3. Rechnungssperre ──────────────────────────────────────────────────────────
-- Felder, die an einer gesperrten Rechnung noch geändert werden dürfen (Ablauf, nicht Inhalt).
create or replace function rech_freie_felder()
returns text[] language sql immutable set search_path = public, pg_temp as $$
    select array['status', 'versendet', 'versandDatum', 'bezahltAm', 'verkaufsplattform',
                 'teilzahlungen', 'mahnungen',
                 'storniertAm', 'stornoGrund', 'stornoRechnungId', 'stornoModell', 'statusVorStorno',
                 '_storniert', '_convertedToInvoiceId',
                 'updatedAt', '_dev', '_checksum']
$$;

create or replace function records_gobd_sperre()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
    v_storniert boolean;
begin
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

-- ── Eigentümer ──────────────────────────────────────────────────────────────────
alter function nummer_vergeben(text, text, text) owner to stackr_app;
alter function perioden_aus_settings()           owner to stackr_app;
alter function rech_freie_felder()               owner to stackr_app;
alter function records_gobd_sperre()             owner to stackr_app;

-- ── Rechte ──────────────────────────────────────────────────────────────────────
revoke all on function nummer_vergeben(text, text, text) from public, anon, authenticated;
revoke all on function perioden_aus_settings()           from public, anon, authenticated, service_role;
revoke all on function rech_freie_felder()               from public, anon, authenticated, service_role;
revoke all on function records_gobd_sperre()             from public, anon, authenticated, service_role;
grant execute on function nummer_vergeben(text, text, text) to service_role;
grant execute on function perioden_aus_settings()           to stackr_app;
grant execute on function rech_freie_felder()               to stackr_app;
grant execute on function records_gobd_sperre()             to stackr_app;
