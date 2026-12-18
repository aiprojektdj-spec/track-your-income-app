-- Stackr Reseller Academy — Widerrufsfunktion nach § 356a BGB (api/widerruf.js, academy-widerruf-erklaeren.html)
-- =============================================================================
-- In BEIDEN Projekten ausfuehren (erst stackr-preview, dann stackr-prod). Wiederholbar.
--
-- widerrufe: eine Zeile pro abgeschickter Widerrufserklaerung. Dient als Nachweis, dass und
--   wann die Erklaerung eingegangen ist. Es wird NICHTS automatisch erstattet oder bei Whop
--   veraendert; die Bearbeitung ist manuell.
--
-- Aufbewahrung: 3 Jahre ab Jahresende des Eingangs (wie academy-datenschutz.html, Zeile 3).
-- Aufgeraeumt wird beim Schreiben (hoechstens 200 Zeilen je Aufruf), wie in kuendigungen.
--
-- Zugriff ausschliesslich api/ mit dem Service-Key: RLS an, keine Policy, anon/authenticated
-- ohne Rechte (wie 20261024000001_kuendigungen.sql).
-- =============================================================================

create table if not exists widerrufe (
    id          bigserial   primary key,
    eingang     timestamptz not null default now(),
    name        text        not null,
    email       text        not null,
    stufe       text        not null check (stufe in ('beginner', 'professional', 'scaling')),
    bestellnr   text        not null default ''
);
create index if not exists widerrufe_eingang on widerrufe (eingang);

alter table widerrufe enable row level security;

create or replace function sync_widerruf_add(
    p_name text, p_email text, p_stufe text, p_bestellnr text)
returns json language plpgsql set search_path = public, pg_temp as $$
declare r widerrufe;
begin
    delete from widerrufe where id in (
        select id from widerrufe
         where eingang < date_trunc('year', now()) - interval '3 years'
         limit 200 for update skip locked);

    insert into widerrufe (name, email, stufe, bestellnr)
    values (left(coalesce(p_name, ''), 200), left(lower(coalesce(p_email, '')), 254),
            p_stufe, left(coalesce(p_bestellnr, ''), 200))
    returning * into r;
    return json_build_object('id', r.id, 'eingang', r.eingang);
end $$;

revoke all on widerrufe from public, anon, authenticated;
revoke all on sequence widerrufe_id_seq from public, anon, authenticated;
revoke all on function sync_widerruf_add(text, text, text, text) from public, anon, authenticated;
grant select, insert, update, delete on table widerrufe to service_role;
grant usage on sequence widerrufe_id_seq to service_role;
grant execute on function sync_widerruf_add(text, text, text, text) to service_role;
