-- Stackr — Regeln auf den Server, Modul Eigenbelege (Schritt R7 aus plan/server-umbau-2026-10-22.md, P3)
-- =============================================================================
-- Braucht 20261022000002_server_datenmodell.sql und 20261201000001_r7_rechnungen.sql.
-- Erst im Testprojekt, prod zum Livegang (R9, User). Wiederholbar.
--
-- Entscheidungen des Users (2026-12-01): E1 ja, E2 ja, E3 ja, E4 ja.
--
-- 1. Nummer (E1, wie N1 a bei Rechnungen): eb_nummern_vergeben(p_user, p_company, p_anzahl) zieht
--    die nächsten Belegnummern, bevor der Browser speichert. Je Nummer ein Audit-Eintrag
--    'nummer_vergeben' in derselben Transaktion.
--      Format wie im Browser (EB.genId, eigenbelege/js/app.js): <Präfix>-JJJJ-NNN (3 Stellen,
--      längere Zahlen werden nicht abgeschnitten). Die Nummer ist zugleich die id des Belegs.
--      Präfix und „jährlich zurücksetzen“ aus settings 'eb_einstellungen' (prefix, jahresReset),
--      Präfix bereinigt wie im Browser ([A-Za-z0-9-], höchstens 12 Zeichen, leer → EB).
--      Ein Zähler für alle Präfixe (wie im Browser). Kreis 'eb_2026' je Jahr, bei
--      jahresReset = false ein Kreis 'eb' über alle Jahre; Jahr = Serverzeit Europe/Berlin.
--      Erster Zug eines Kreises (z. B. nach dem Umzug): Start = max(nächste Nummer aus settings
--      'eb_naechste_nummer' {year, num} wie EB.getNextNum; höchste vorhandene Nummer in eb_belege,
--      bei jahresReset nur dieses Jahres) bzw. +1. Damit braucht der Umzug keinen eigenen Schritt.
--      Nummer schon belegt: weiterzählen.
-- 2. CSV-Import (E2): p_anzahl 1–500 Nummern in einem Aufruf.
-- 3. Sperre (E3): keine eigene Regel. js/server-abbild.js setzt die Spalte datum jetzt auch aus
--    belegDatum; damit sperrt der allgemeine Zweig von records_gobd_sperre (unverändert aus
--    20261201000001_r7_rechnungen.sql) stornierte Eigenbelege und solche in festgeschriebenen
--    Perioden vollständig — wie der Browser (isBelegGesperrt, Storno nur außerhalb der Sperre).
--
-- Prüfung statisch: test/test-server-r7-eigenbelege.js. Gegen echte Datenbank: Prüfliste dort.
-- =============================================================================

create or replace function eb_nummern_vergeben(p_user text, p_company text, p_anzahl integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_jahr    integer := extract(year from (now() at time zone 'Europe/Berlin'))::integer;
    v_einst   jsonb;
    v_zaehler jsonb;
    v_praefix text;
    v_reset   boolean;
    v_kreis   text;
    v_start   bigint;
    v_n       bigint;
    v_nummer  text;
    v_liste   jsonb := '[]'::jsonb;
begin
    perform set_config('stackr.user', p_user, true);
    if p_anzahl is null or p_anzahl < 1 or p_anzahl > 500 then
        raise exception using errcode = '22023', message = 'Anzahl ungueltig';
    end if;
    if not exists (select 1 from companies c where c.id = p_company and c.deleted_at is null and ist_owner(c.id)) then
        raise exception using errcode = '42501', message = 'kein Schreibrecht';
    end if;

    select s.data into v_einst from settings s where s.company_id = p_company and s.key = 'eb_einstellungen';
    v_praefix := left(regexp_replace(coalesce(v_einst->>'prefix', ''), '[^A-Za-z0-9-]', '', 'g'), 12);
    if v_praefix = '' then v_praefix := 'EB'; end if;
    v_reset := coalesce(v_einst->>'jahresReset', '') <> 'false';
    v_kreis := case when v_reset then 'eb_' || v_jahr else 'eb' end;

    perform pg_advisory_xact_lock(hashtext('stackr-nr:' || p_company || ':' || v_kreis));
    if not exists (select 1 from nummernkreise n where n.company_id = p_company and n.kreis = v_kreis) then
        select s.data into v_zaehler from settings s where s.company_id = p_company and s.key = 'eb_naechste_nummer';
        v_start := greatest(
            -- wie EB.getNextNum: num ist die nächste Nummer; mit Jahresreset nur, wenn year passt
            case when coalesce(v_zaehler->>'num', '') ~ '^\d{1,15}$'
                      and (not v_reset or (v_zaehler->>'year') = v_jahr::text)
                 then (v_zaehler->>'num')::bigint else 1 end,
            coalesce((select max(substring(coalesce(r.data->>'id', r.id)
                                           from '^[A-Za-z0-9-]{1,12}-' || case when v_reset then v_jahr::text else '\d{4}' end
                                                || '-(\d{1,15})$')::bigint)
                        from records r
                       where r.company_id = p_company and r.art = 'eb_belege' and not r.geloescht), 0) + 1
        );
        insert into nummernkreise (company_id, kreis, naechste) values (p_company, v_kreis, v_start);
    end if;

    for i in 1 .. p_anzahl loop
        loop
            select n.naechste into v_n from nummernkreise n
             where n.company_id = p_company and n.kreis = v_kreis for update;
            update nummernkreise set naechste = v_n + 1 where company_id = p_company and kreis = v_kreis;
            v_nummer := v_praefix || '-' || v_jahr || '-' ||
                        case when length(v_n::text) >= 3 then v_n::text else lpad(v_n::text, 3, '0') end;
            exit when not exists (select 1 from records r
                                   where r.company_id = p_company and r.art = 'eb_belege'
                                     and (r.id = v_nummer or r.data->>'id' = v_nummer));
        end loop;
        insert into audit_log (company_id, aktion, art, entity_id, details)
        values (p_company, 'nummer_vergeben', 'eb_belege', v_nummer, 'Nummernkreis ' || v_kreis);
        v_liste := v_liste || to_jsonb(v_nummer);
    end loop;
    return jsonb_build_object('nummern', v_liste);
end $$;

alter function eb_nummern_vergeben(text, text, integer) owner to stackr_app;
revoke all on function eb_nummern_vergeben(text, text, integer) from public, anon, authenticated;
grant execute on function eb_nummern_vergeben(text, text, integer) to service_role;
