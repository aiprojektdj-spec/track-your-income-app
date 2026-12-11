# DB-Test StB-Zugang und Löschung — 2026-12-06

**Ergebnis: 86 von 86 Prüfungen bestanden, 1 Hinweis (unten).** Getestet gegen eine echte
Supabase-Datenbank (Preview-Branch von stackr-prod), nicht gegen Mocks.

## Rahmen

| | |
|---|---|
| Code-Stand | Branch `claude/loeschung-supabase`, Commit **bd2ecbb** (nicht ef2a88c — drei Commits später: `anonymisiert_am` vor der Funktion, bedingter rls_auto_enable-Revoke, Funde der Sicherheits-Gegenprüfung) |
| Datenbank | Preview-Branch `db-test-stb-loeschung`, ref `skhyqbjjqgfhwtopzytb`, ID ebd380f8-…, angelegt 17:31, **gelöscht** nach dem Test (`list_branches` zeigt nur `main`). Kosten ca. 1,5 h × 0,01344 USD |
| Produktion | usrhhjwvoefjdgrwovkg **nicht angefasst** |
| Weg | Supabase-MCP `apply_migration`/`execute_sql`, keine CLI, kein DB-Passwort nötig |
| Aufrufer | RPCs als `service_role` (wie `api/`), Gegenproben als `postgres` |

## Migrationen

Der neue Branch brachte nur 4 Migrationen mit (blob_budget, whop_sessions, ops_alerts,
search_path). Nachgespielt in Dateireihenfolge, reine Kommentarzeilen entfernt:
`20261006000001` bis `20261015000001` (Basis, inkl. search_path erneut nach den sync-Funktionen),
`20261022000001` bis `20261029000001`, alle fünf `20261102*` (Admin), `20261103000001`,
`20261201000001/2`, `20261202000001` (StB), `20261203000001` (Löschung). Alle ohne Fehler.
Danach 28 Einträge in `schema_migrations`, keine `sync_*`-Funktion ohne feste search_path.

**Lehre:** Auch die Basis-Migrationen vom 06.–15.10. und `20261022000001_shopify` fehlen auf
einem frischen Branch, nicht erst ab `20261022000002`.

## Testdaten

Firma A (`co_testa`, Owner `u_owner_a`, wird gelöscht) und Firma B (`co_testb`, Owner
`u_owner_b`, muss unberührt bleiben), je: Einnahme, **festgeschriebene** Ausgabe, versendete
Rechnung (RE-Nummer), Eigenbelegnummer, `closed_years` → Perioden, Anhang, user_prefs,
Shopify-Integration mit Eingang, Admin-Spiegel (Mitglied, Zahlung, Notiz, Tag). StB `u_stb`.

## StB-Zugang (41/41)

- Einladen nur durch Owner der Firma; fremder Owner und Fremde → 42501.
- Einlösen: Owner bekommt `eigene_firma` (Code bleibt gültig), unbekannter Code `ungueltig`,
  verbrauchter, widerrufener und abgelaufener Code nicht einlösbar.
- Nach Einlösen: Rolle `stb_lesen`, `firmen_lesen` zeigt nur Firma A, `aenderungen_seit` und
  `datensatz_lesen` liefern Daten von A.
- **Fremde Firma scheitert:** `aenderungen_seit`/`shopify_status` für B → 42501,
  `datensatz_lesen` für B → null, `firma_anlegen` mit fremder ID → 42501.
- **Nur lesen:** `datensatz_schreiben`, `einstellung_schreiben`, `nummer_vergeben`,
  `eb_nummern_vergeben`, `audit_uebernehmen`, `firma_modus` (setzen), `umzug_abschliessen`,
  `stb_einladung_erstellen`, `stb_mitglieder_lesen`, `stb_zugang_widerrufen` → alle 42501.
  `firma_modus` lesen geht.
- Widerrufen nur durch eigenen Owner; danach keine Rolle, kein Lesen, `firmen_lesen` leer;
  zweiter Widerruf → `nicht_gefunden`. Neue Einladung danach funktioniert wieder.
  `stb_einladungen_widerrufen` trifft nur offene Codes, nicht den aktiven Zugang.

## Löschung — Schutz (11/11)

- Trigger-Ausnahme lässt sich nicht missbrauchen (auch als `postgres`): gesperrte Buchung von B
  weder mit B-Owner ohne Löschplan noch mit fälligem A-Owner löschbar; A ohne
  `stackr.loeschung` nicht löschbar (SR001). audit_log von B nicht leerbar, bei A nur Leeren
  von alt/neu/details erlaubt, kein Ändern anderer Spalten, kein DELETE (SR002).
- `service_role` hat keinen direkten Tabellenzugriff (42501).
- `server_loeschen` verweigert nicht vorgemerkte, erst 10 Tage vorgemerkte und leere Nutzer.

## Löschung — Lauf (24/24)

`server_loeschen('u_owner_a')` → `{"firmen":1}`, danach `sync_server_rest_loeschen`.

- Weg bei A: records (auch festgeschriebene Buchung und versendete Rechnung), settings,
  nummernkreise, perioden, anhaenge, stb_einladungen, StB-Mitgliedschaft, user_prefs,
  Shopify-Integration samt Eingang, server_nutzer, Admin-Notizen und -Tags.
- Bleibt bei A wie entschieden: Firmenzeile ohne Name mit `deleted_at`, Owner-Mitgliedschaft,
  alle audit_log-Zeilen (alt/neu/details leer, user_id/aktion/hash da, **Kette prev_hash→hash
  lückenlos**) plus Vermerk `daten_geloescht`; admin_members-Zeile anonymisiert; Zahlung mit
  Betrag, aber ohne Nutzer, Mitgliedschaft und Karte; loeschplan-Eintrag (entfernt `api/`).
- **Andere Nutzer unberührt:** MD5-Prüfsumme über alle Zeilen von Firma B/Owner B in 16
  Tabellen vorher = nachher. StB-Nutzer im Admin-Spiegel unverändert.

## Wiederholung und Abgleich (10/10)

- Zweiter `server_loeschen` + `sync_server_rest_loeschen`: kein Fehler, Daten bleiben leer,
  nur ein weiterer Vermerk im audit_log, Kette intakt, B weiter unberührt.
- Whop-Abgleich mit Status `canceled` schreibt Name/E-Mail nicht zurück; alte Zahlungen
  bleiben anonym, auch eine, die erst nach der Löschung zum ersten Mal ankommt.
- Rückkehrer (`active`): Personendaten kommen zurück, neue Zahlung bleibt lesbar, alte bleiben
  anonym.

## Hinweis (kein Fehlschlag, Entscheidung offen)

Nach der Löschung stehen noch Whop-IDs von A in
- `admin_abuse_flags` (Spalten `subject` und `whop_user_id`, 1 Zeile im Test),
- `admin_audit_log` (`target_id`, append-only, 2 Zeilen im Test),
- potenziell `admin_status_events` und `admin_bulk_items` (im Test leer).

Die ID ist pseudonym, Name/E-Mail sind weg. Ob sie in Missbrauchs-Flags und Statusereignissen
bleiben darf, ist eine Datenschutzentscheidung — zusammen mit der offenen Aufbewahrungsfrist
für admin_payments klären.

## Nicht abgedeckt

- `api/_loeschung.js`, `api/data.js` (HTTP-Schicht, Cron, Alarm) — nur die SQL-Seite getestet.
- `SYNC_LOESCHUNG=aktiv` nicht gesetzt; der Probelauf über die API steht aus.
- Browser-Test mit echtem Login (User meldet sich selbst an).
