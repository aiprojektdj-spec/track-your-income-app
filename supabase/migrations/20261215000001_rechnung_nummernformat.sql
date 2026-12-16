-- Stackr — Rechnungs-Nummernformat auch im Server-Modus (rechnungen/js/rechnung-nummer.js)
-- =============================================================================
-- Braucht 20261201000001_r7_rechnungen.sql. Wiederholbar. Erst im Testprojekt, prod mit R9.
-- Vor dem Ausrollen des Browser-Codes einspielen: der Browser erlaubt den Wechsel im
-- Server-Modus nur, weil diese Fassung von nummer_vergeben das Muster anwendet.
--
-- nummer_vergeben formatiert jetzt nach settings 'rech_unternehmen'.data->'nummernformat'
-- = { muster, ab, vorher } (wie RechNummer.einstellungFuer im Browser):
--   - heute (Europe/Berlin, 'YYYY-MM-DD') < ab  → vorher, sonst muster
--   - fehlt oder ist ungueltig → Standard: {TYP}-{JJJJ}-{LFD:3}, SR {LFD:4} (= bisherige Nummern)
--   - Gueltigkeit prueft der Server selbst (rech_nummernmuster_gueltig, wie RechNummer.pruefeMuster);
--     dem Browser wird nicht vertraut.
-- Unveraendert: Kreis je Praefix und Jahr ('re_2026' …), Zaehler laeuft ueber den Formatwechsel
-- lueckenlos weiter, Startwert beim ersten Zug, Zeilen- und Advisory-Sperre, belegte Nummer
-- ueberspringen, Audit-Eintrag, nur Owner. Vergebene Nummern werden nie umgeschrieben.
-- Neu in der Antwort: praefix, jahr, lfd (Browser zieht damit den Vorschau-Zaehler nach, auch
-- wenn das Muster nicht mehr RE-JJJJ-nnn lautet).
--
-- Annahme: "nur einmal aenderbar" und "Stichtag nicht in der Vergangenheit" prueft wie im
-- lokalen Modus nur der Browser. Ein anderes Muster aendert nur kuenftige Nummern; Lueckenlosigkeit
-- und Doppelschutz haengen nicht daran.
--
-- Pruefung statisch: test/test-server-nummernformat.js.
-- Gegen echte Datenbank geprueft (Supabase-Preview-Branch, 2026-12-16): Standardformat wie bisher,
-- Muster ab Stichtag (vorher/nachher), ungueltiges Muster → Standard, Gueltigkeitspruefung
-- deckungsgleich mit RechNummer.pruefeMuster (20 Muster), Zaehler lueckenlos je Praefix ueber den
-- Formatwechsel und nach Rollback, belegte Nummern uebersprungen, Startwert aus den
-- Einstellungen, Antwort praefix/jahr/lfd, Nicht-Owner/anon/authenticated abgelehnt,
-- Eigentuemer und Rechte von nummer_vergeben unveraendert.
-- Nicht geprueft: parallele Zuege, Jahreswechsel, Aufruf ueber api/. Das Basisschema war dort nur
-- der benoetigte Ausschnitt aus 20261022000002 (ohne GoBD- und perioden-Trigger).
-- =============================================================================

-- Wie RechNummer.pruefeMuster: {TYP}, {JJJJ}, {LFD:n} (n 1-9) je genau einmal, sonst nur
-- Buchstaben, Ziffern, Leerzeichen und - _ . ; max. 40 Zeichen; Trennzeichen zwischen TYP und LFD.
create or replace function rech_nummernmuster_gueltig(p_muster text)
returns boolean language sql immutable set search_path = public, pg_temp as $$
    select coalesce(p_muster, '') <> ''
       and p_muster = btrim(p_muster)
       and char_length(p_muster) <= 40
       and regexp_replace(regexp_replace(regexp_replace(p_muster,
               '\{TYP\}', '', 'g'), '\{JJJJ\}', '', 'g'), '\{LFD:[1-9]\}', '', 'g')
           ~ '^[A-Za-z0-9ÄÖÜäöüß _.-]*$'
       and (select count(*) from regexp_matches(p_muster, '\{LFD:[1-9]\}', 'g')) = 1
       and (select count(*) from regexp_matches(p_muster, '\{TYP\}', 'g')) = 1
       and (select count(*) from regexp_matches(p_muster, '\{JJJJ\}', 'g')) = 1
       and p_muster !~ '\{TYP\}\{LFD:[1-9]\}|\{LFD:[1-9]\}\{TYP\}'
$$;

-- Fassung aus 20261201000001_r7_rechnungen.sql, nur Formatierung nach Muster und Antwort erweitert.
create or replace function nummer_vergeben(p_user text, p_company text, p_praefix text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_jahr   integer := extract(year from (now() at time zone 'Europe/Berlin'))::integer;
    v_heute  text    := to_char((now() at time zone 'Europe/Berlin')::date, 'YYYY-MM-DD');
    v_kreis  text;
    v_pad    integer;
    v_zaehler jsonb;
    v_nf     jsonb;
    v_muster text;
    v_tok    text;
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

    -- Muster wie RechNummer.einstellungFuer(heute); ungueltig → Standard
    select s.data->'nummernformat' into v_nf from settings s
     where s.company_id = p_company and s.key = 'rech_unternehmen';
    if coalesce(v_nf->>'muster', '') <> '' then
        v_muster := case when coalesce(v_nf->>'ab', '') <> '' and v_heute < (v_nf->>'ab') collate "C"
                         then v_nf->>'vorher' else v_nf->>'muster' end;
    end if;
    if v_muster is null or not rech_nummernmuster_gueltig(v_muster) then
        v_muster := '{TYP}-{JJJJ}-{LFD:' || case when p_praefix = 'SR' then 4 else 3 end || '}';
    end if;
    v_tok := substring(v_muster from '\{LFD:[1-9]\}');
    v_pad := substring(v_tok from '[1-9]')::integer;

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
        v_nummer := replace(replace(replace(v_muster, '{TYP}', p_praefix), '{JJJJ}', v_jahr::text), v_tok,
                    case when length(v_n::text) >= v_pad then v_n::text else lpad(v_n::text, v_pad, '0') end);
        exit when not exists (select 1 from records r
                               where r.company_id = p_company and r.art = 'rech_dokumente'
                                 and (r.nummer = v_nummer or r.data->>'nummer' = v_nummer));
    end loop;

    insert into audit_log (company_id, aktion, art, entity_id, details)
    values (p_company, 'nummer_vergeben', 'rech_dokumente', v_nummer, 'Nummernkreis ' || v_kreis);
    return jsonb_build_object('nummer', v_nummer, 'praefix', p_praefix, 'jahr', v_jahr, 'lfd', v_n);
end $$;

-- ── Eigentümer ──────────────────────────────────────────────────────────────────
alter function rech_nummernmuster_gueltig(text)  owner to stackr_app;
alter function nummer_vergeben(text, text, text) owner to stackr_app;

-- ── Rechte ──────────────────────────────────────────────────────────────────────
revoke all on function rech_nummernmuster_gueltig(text)  from public, anon, authenticated, service_role;
revoke all on function nummer_vergeben(text, text, text) from public, anon, authenticated;
grant execute on function rech_nummernmuster_gueltig(text)  to stackr_app;
grant execute on function nummer_vergeben(text, text, text) to service_role;
