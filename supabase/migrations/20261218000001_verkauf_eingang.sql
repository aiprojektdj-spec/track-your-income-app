-- Stackr — Verkaufsimport: Verbindungs-Codes und Eingang (Plan Task 2, Spec 2026-12-13)
-- =============================================================================
-- NICHT gegen eine Datenbank ausgefuehrt. Deploy erst nach R9 (Freigabe durch den User).
-- Wiederholbar: create ... if not exists, create or replace function, grant/revoke.
--
-- verkauf_verbindungen: ein Verbindungs-Code je Erzeugung. Klartext des Codes liegt nie in der
--   Datenbank, nur code_hash (SHA-256, siehe api/_verkauf-verbindung.js, Task 3).
--   widerrufen_am gesetzt = Code ungueltig.
--
-- verkauf_eingang: eine Zeile je Verkauf/Einkauf. Eindeutig je Person, Plattform, Art und
--   externer ID, quellenunabhaengig (Spec: Eindeutigkeit plattform + art + externeId).
--   payload = der Datensatz aus Format v1 (nur Spec-Felder; Kaeufername, Adresse, Nachrichten
--   werden nie gespeichert).
--   status: 'neu'         vom Endpunkt angenommen, noch nicht in der Vorschau
--           'geladen'     in der Vorschau angezeigt
--           'verarbeitet' gebucht
--           'pruefen'     Kern hat Gruende gemeldet
--
-- Zugriff ausschliesslich api/ mit dem Service-Key: RLS an, keine Policy, anon/authenticated
-- ohne Tabellen- und Funktionsrechte (Muster 20261022000001_shopify.sql).
-- =============================================================================

create table if not exists verkauf_verbindungen (
    id                  uuid        primary key default gen_random_uuid(),
    user_id             uuid        not null,
    quelle              text        not null check (quelle in ('extension', 'crosso')),
    code_hash           text        not null unique,
    angelegt_am         timestamptz not null default now(),
    widerrufen_am       timestamptz,
    zuletzt_genutzt_am  timestamptz
);
create index if not exists verkauf_verbindungen_user on verkauf_verbindungen (user_id);

create table if not exists verkauf_eingang (
    user_id       uuid        not null,
    plattform     text        not null,
    art           text        not null,
    externe_id    text        not null,
    quelle        text        not null,
    payload       jsonb       not null,
    status        text        not null default 'neu' check (status in ('neu', 'geladen', 'verarbeitet', 'pruefen')),
    empfangen_am  timestamptz not null default now(),
    verarbeitet_am timestamptz,
    primary key (user_id, plattform, art, externe_id)
);
create index if not exists verkauf_eingang_offen on verkauf_eingang (user_id, status);

alter table verkauf_verbindungen enable row level security;
alter table verkauf_eingang      enable row level security;

-- Upsert eines Versands. p_datensaetze = [{ "plattform", "art", "externeId", "quelle", ... }, ...]
-- (Felder wie in Format v1, je Datensatz um die Quelle ergaenzt).
-- Eine bestehende Zeile bleibt UNVERAENDERT: kein Zuruecksetzen von Status, Payload oder Zeit.
-- Doppelversand (Retry, Crosso und Extension mit gleicher Bestellung) erzeugt keine zweite Zeile.
-- Rueckgabe: Anzahl NEU eingefuegter Zeilen.
create or replace function sync_verkauf_eingang_speichern(p_user_id uuid, p_datensaetze jsonb)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare n integer;
begin
    insert into verkauf_eingang (user_id, plattform, art, externe_id, quelle, payload, status, empfangen_am)
    select p_user_id, d->>'plattform', d->>'art', d->>'externeId', d->>'quelle', d, 'neu', now()
      from jsonb_array_elements(p_datensaetze) d
     where coalesce(d->>'plattform', '') <> ''
       and coalesce(d->>'art', '') <> ''
       and coalesce(d->>'externeId', '') <> ''
       and coalesce(d->>'quelle', '') <> ''
    on conflict (user_id, plattform, art, externe_id) do nothing;
    get diagnostics n = row_count;
    return n;
end $$;

-- Lesefunktion fuer die Vorschau: alle noch nicht geladenen Eingaenge einer Person.
create or replace function sync_verkauf_eingang_laden(p_user_id uuid)
returns setof verkauf_eingang language sql stable security invoker set search_path = public, pg_temp as $$
    select * from verkauf_eingang where user_id = p_user_id and status = 'neu' order by empfangen_am
$$;

-- ── Rechte (wie 20261022000001_shopify.sql) ──────────────────────────────────────
grant select, insert, update, delete on table verkauf_verbindungen, verkauf_eingang to service_role;
revoke all on table verkauf_verbindungen, verkauf_eingang from public, anon, authenticated;
revoke all on function sync_verkauf_eingang_speichern(uuid, jsonb) from public, anon, authenticated;
revoke all on function sync_verkauf_eingang_laden(uuid)            from public, anon, authenticated;
grant execute on function sync_verkauf_eingang_speichern(uuid, jsonb) to service_role;
grant execute on function sync_verkauf_eingang_laden(uuid)            to service_role;
