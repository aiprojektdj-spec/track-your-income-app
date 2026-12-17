# DB-Test 2026-12-10: Retoure-Sperre (PR #115) und Alt-Sync-Loeschung

**Ergebnis: Test 1 49/49, Test 2 27/27 plus Wiederholbarkeit. Kein Fehler gegen die Datenbank.**
Befunde zu Test 2 stehen unten (aus dem Code, nicht behoben).

Erster Anlauf am selben Tag scheiterte am Supabase-Connector (502), dabei wurde kein Branch angelegt.

## Rahmen

| | |
|---|---|
| Datenbank | Preview-Branch `test-retoure-altsync`, ref `ifeweznsuraristfkxvv`, ID `895d9140-9caf-4745-836e-d6cf6e394225`, angelegt 2026-12-10 14:22 UTC, 0,01344 USD/h |
| Code | Test 1: `cc25a0f` (PR #115). Test 2: `feat/r9-freigabe` `91a06b5` |
| Produktion | `usrhhjwvoefjdgrwovkg` nicht angefasst |
| Daten | nur erfundene Testdaten |

## Migrationen auf dem Branch

Vorhanden waren nur blob_budget, whop_sessions, ops_alerts, search_path.

- `basis_reduziert`: **gekuerzte Nachbildung** von `20261022000002` (nur companies, company_members,
  records, nummernkreise, perioden, audit_log samt RLS, `firma_anlegen`, `datensatz_schreiben`),
  `umzug_abschliessen` und `server_fuehrt`. Abweichungen vom Original: vereinfachte Audit-Hashformel
  und GoBD-Sperre, zusammengefasste RLS-Policies, `datensatz_schreiben`/`firma_anlegen` gekuerzt.
  Shopify, Einstellungen, StB-Rolle, Admin, Loeschplan fehlen.
- `20261204000001` aus `cc25a0f`, ohne `retoure_nummer_vergeben` (am 2026-12-08 geprueft).
  Die vier Funktionen stimmen per Pruefsumme (ohne Kommentare/Leerraum) mit dem Repo ueberein.
- `20261207000003` ohne Kommentare, Funktionsruempfe per Pruefsumme identisch.

## Test 1: Retoure-Sperre PR #115 (49/49)

Aufrufe ueber `datensatz_schreiben`; "gesperrt" ist dort das abgefangene `SR001`.

| Pruefpunkt | Ergebnis |
|---|---|
| Neue Retoure auf stornierten, gegengebuchten, Gegenbuchung, gegengebuchte Teilzahlung, je 0 / 0,01 / 10 | alle abgelehnt |
| Bestehende Retoure, Verkauf wird danach gegengebucht bzw. storniert: gleicher und kleinerer Betrag | zulaessig |
| Dort hoeherer Betrag, auch zurueck auf den frueheren Wert; zweite Retoure mit 0 | gesperrt |
| Loeschen der bestehenden Retoure | zulaessig |
| Geloeschte Retoure auf inaktivem Verkauf wiederbeleben; Retoure auf inaktiven Verkauf umhaengen | gesperrt |
| `storniert:false` / `gegengebucht:"false"` | gilt als aktiv |
| Grenze 50 + 4,90: 30 ok, 24,91 nein, 24,90 ok, 0,01 nein, 0,004 ok | wie erwartet |
| Rechnung 60 + 40 ueber beide Zahlungen; Rechnung 70 + gegengebuchte 30: Grenze 70 | wie erwartet |
| `server_fuehrt=false`: auf inaktiven Verkauf, 500 auf 10, Erhoehen | nichts abgelehnt |

Damit ist der Befund aus `db-test-r7-verkauf-2026-12-08.md` (Erstattung auf gegengebuchte Teilzahlung)
mit PR #115 behoben. Node-Tests auf `cc25a0f`: `test-retouren.js` 32/32,
`test-server-r7-verkauf-retouren.js` 8/8.

## Test 2: Alt-Sync-Loeschung (27/27)

| Pruefpunkt | Ergebnis |
|---|---|
| Nachtrag: umgezogene Firma eingetragen, geloeschte und nie umgezogene nicht, Zeit = Audit-Zeit | ok |
| Trigger: neuer Umzug mit richtigem Nutzer; zweiter Umzug ohne zweite Zeile; ohne Umzug keine Zeile | ok |
| `sync_umgezogene_firmen` nur offene, aelteste zuerst; nach `sync_alt_sync_erledigt` weg; unbekannte ID ohne Fehler | ok |
| `anon`/`authenticated`: select, insert, update, delete, beide RPCs | abgelehnt |
| `stackr_app`: nur eigene Zeilen, ohne Nutzer nichts, fremdes Insert, update, delete, RPCs abgelehnt | ok |
| Audit-Eintrag ohne `stackr.user` | wird schon von der Audit-Kette abgelehnt (nachgebildet) |
| Migration zweimal | kein Fehler, Zeilen unveraendert (auch `erledigt`), 1 Trigger, 1 Policy |

Faelligkeit (30 Tage, `ALT_SYNC_STICHTAG`) liegt nicht in SQL, sondern in `altSyncTageslauf`.
Sie ist nur mit Attrappen getestet: `test-alt-sync-loeschung.js` 17/17 auf `91a06b5`.

## Befunde (aus dem Code, nicht behoben)

1. Der Schalter heisst `ALT_SYNC_LOESCHUNG=aktiv`, nicht `SYNC_LOESCHUNG`. `SYNC_LOESCHUNG` gilt nur
   fuer die Loeschung nach Abo-Ende.
2. `altSyncTageslauf` verschickt **keine Kunden-Mail**. Die 4-Wochen-Vorwarnung zum Stichtag ist nur
   eine Zaehlung im Betreiber-Alarm. Falls Kunden vorgewarnt werden sollen, fehlt das.
3. `altSyncTageslauf` hat **keinen Massenloeschungs-Schutz** und fragt Whop nicht ab. Ab dem Stichtag
   werden scharf alle Nutzer aus `listUsers()` in einem Lauf bearbeitet.
4. `alt_sync_umzug` (mit `user_id`) wird von keiner Loeschroutine geleert; die Zeile bliebe nach
   einer Kontoloeschung stehen. Nur per Suche im Repo geprueft.

## Offen (nur ueber den echten Endpunkt)

- `altSyncTageslauf` mit echtem Storage/Redis-Zugriff und `db.rpc` ueber PostgREST.
- Probelauf ohne `ALT_SYNC_LOESCHUNG=aktiv` in der echten Umgebung.
- Betreiber-Alarm bzw. Mail ueber `ALERT_WEBHOOK_URL` (Make).
- Massenloeschungs-Schutz und Kunden-Mails im `tageslauf` (Abo-Ende) bei kaputter Whop-Antwort.
- Volle Migrationskette inkl. `20261207000003` (hier nur die reduzierte Basis).

## Stand Branch

`test-retoure-altsync` nach den Tests auf Wort des Users geloescht (2026-12-10).
