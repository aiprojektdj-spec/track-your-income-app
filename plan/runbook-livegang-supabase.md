# Runbook: Livegang Supabase-Umzug (R9)

**Stand 2026-12-17** (Nachtrag unten), sonst 2026-12-12, gegen `feat/r9-freigabe` (`acdd2f4`) und `stackr-prod` (nur lesend) geprüft.
Nichts davon ist live. Jeder Schritt an Prod, `master` oder Vercel braucht das OK des Users.

**L** = Livegangstag, **S** = Stichtag alter Cloud-Sync = L + 6 Monate.

## Stand der früheren Blocker

| | Was | Stand |
|---|---|---|
| B1 | Freigabe per ENV `SERVER_UMZUG_FREIGABE=1` | gebaut |
| B2 | Nach Umzug `server_fuehrt=true` | gebaut |
| B3 | Alter Sync-Push antwortet 409 | gebaut |
| B4 | Stichtag `ALT_SYNC_STICHTAG`, Hinweis, Löschlauf | gebaut, Umzugs-Pfad probegelaufen |
| B5 | Lesen + Export 30 Tage nach Kündigung | gebaut, s. „Grenzen“ |
| B6 | R7 gemergt | erledigt |
| B7 | R8 Rechtstexte + Anwalt | Freigabe liegt laut User seit 2026-12-16 vor; R8 noch einmischen (E) |

Grenzen B5: Export-Knopf nur auf dem Kaufbildschirm, nur eigene Firmen. Zugriff erst, wenn der
Tageslauf den Nutzer in `loeschplan` eingetragen hat (bis zu 24 h). Das Änderungsprotokoll ist seit `e136734` im Export. Nicht im Browser getestet.

## Checkliste (in dieser Reihenfolge abhaken)

### A. Vorher

- [x] Anwalt-Freigabe (laut User 2026-12-16; schriftlich ablegen)
- [x] Whop-DPA liegt vor
- [x] Probelauf Alt-Sync-Löschung 2026-12-12: 6/6 über den Endpunkt, alle Migrationen liefen auf einem
      frischen Branch durch (danach gelöscht). Vercel Blob war Attrappe, Stichtag-Pfad nicht geprüft.
- [x] `origin/master` gemergt 2026-12-12 (`10938b9`), Tests 0 × FAIL; vor Tag L erneut prüfen
- [x] Browser-Test hinter dem Whop-Gate: Rauchtest auf Production 2026-12-18 (nur lesend, 7 Seiten, keine Konsolenfehler, 52 API-Requests alle 200, `CloudSync.isHealthy()` true). Umzug-Dialog nicht geprueft (Umzug aus): am Tag L einmal durchspielen.

### B. Migrationen (L − 2, User)

- [x] Supabase-Backup von heute im Dashboard sichtbar
- [x] `supabase/prod-delta-2026-12-12.sql` als Ganzes im SQL Editor ausführen (eine Transaktion:
      alles oder nichts). Enthält `20261204000001`, `20261207000001` bis `…003`,
      `20261208000001`, `20261212000001`. Ersetzt `prod-delta-2026-12-08.sql` (nie im Repo).
- [x] Advisors (Security) ohne neue Warnung; `ops_alerts` ohne neues `alt-sync / lauf-fehler`
      (tritt seit 2026-12-09 auf, weil die Funktionen fehlen)

Rollback Migrationen (nur die neuen Regeln abschalten, Daten und Spalten bleiben):

```sql
drop trigger if exists r7_verkauf_pruefen on records;
drop trigger if exists r7_restmodule_pruefen on records;
drop trigger if exists alt_sync_umzug_merken on audit_log;
drop trigger if exists sync_admin_status_events_anonym on admin_status_events;
```

Geänderte Funktionen zurück: Definition aus der jeweils älteren Migration erneut ausführen
(`records_gobd_sperre`, `server_loeschen`: `20261203000001`; `einstellung_schreiben`,
`aenderungen_seit`: `20261022000002`/`20261029000001`). Datenbank defekt: Tagesbackup.

Geprüft 2026-12-13 (nur lesend): Objekte auf `stackr-prod` vorhanden, Backup 13.12. 01:47 UTC (liegt vor dem Lauf),
Advisors nur „Leaked Password Protection“ (Supabase Auth, ungenutzt). Letzter `alt-sync / lauf-fehler` 13.12. 04:00,
Bestätigung durch den Tageslauf am 14.12. steht aus. Browser-Test (A) nicht ausgeführt, PR #122 ist gemergt.

### C. ENV in Vercel, Production (gemeinsam)

Nach jeder Änderung neu deployen. Vorhandene Werte zuerst im Dashboard prüfen.

- [ ] Vorhanden: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WHOP_SESSION_KEY`, `WHOP_API_KEY`,
      `CRON_SECRET`, `ALERT_WEBHOOK_URL`, `BLOB_READ_WRITE_TOKEN` (als Secret; Rotation prüfen)
- [ ] `STORAGE_BACKEND=supabase`, `STORAGE_MIRROR=redis`
- [x] Make-Szenario verarbeitet Event `loeschung-vorwarnung` (2026-12-17 gelesen: Route „Kuendigung“, Gmail an `email`, Betreff `mail_betreff`, Text `mail_text`; echter Versand noch ungetestet; Gmail-Verbindung bis 2027-04-24 neu autorisieren)
- [ ] `ALT_SYNC_LOESCHUNG=aktiv`
- [ ] Am Tag L: `SERVER_UMZUG_FREIGABE=1`, `ALT_SYNC_STICHTAG=<S, JJJJ-MM-TT>`,
      `SYNC_LOESCHUNG=aktiv`

`ALT_SYNC_STICHTAG` + `ALT_SYNC_LOESCHUNG=aktiv` verschickt 28 Tage vor S **automatisch** eine
Vorwarnmail je Nutzer über Make; gelöscht wird frühestens 28 Tage nach dem Versand.

### D. Kundenmails (User)

- [x] Ankündigung (Mail 4) als Gmail-Entwurf in aiprojektdj@ (Whop hat keinen Broadcast); ohne Empfänger, `[STICHTAG]` einsetzen, BCC erst am Tag L. Korrigierter Text: `docs/mail-umzug-stackr-cloud-entwurf-2026-12-17.md` (Satz zur Export-Sperre gestrichen, nicht gebaut)
- [x] Mail 5 entfällt: die automatische Vorwarnung aus dem Code ersetzt sie

### E. Tag L: Rechtstexte, Landing, Code (erst mit Anwalt-Freigabe)

- [ ] `feat/r8-rechtstexte-bereit` (`c7f8dce`, mergt konfliktfrei mit R9) einmischen.
      **Nicht** `claude/r8-rechtstexte-da3c31` (veraltet, Konflikte)
- [ ] Ein Push auf `master` mit R9 + R8 (User-OK), Deploy grün
- [ ] ENV-Schalter für Tag L setzen, neu deployen
- [ ] Prüfpunkte unten grün, **dann** Ankündigungsmail

## Prüfpunkte nach dem Deploy

1. Landing/DSE ohne „Ende-zu-Ende“ / „lokal in deinem Browser“, neues Stand-Datum.
2. Eigene Testfirma umziehen: Dialog mit Stichtag, Abschluss, Protokolleintrag „Datenübernahme“.
3. Zweites Gerät: Daten kommen vom Server.
4. Alter Stand-Push für die umgezogene Firma: `409 umgezogen`.
5. Offline: „nur lesen“, Speichern gesperrt.
6. Vercel-Logs ohne 5xx-Häufung, `ops_alerts` und `client_errors` ohne Neues.

Abbruch: 2, 3 oder 4 rot → Freigabe aus, nicht unter Zeitdruck nachbessern.

## Rollback Code

| Lage | Maßnahme |
|---|---|
| Fehler im Umzug | `SERVER_UMZUG_FREIGABE=0`, neu deployen |
| Verdacht Datenverlust | Freigabe aus, betroffene Firmen `server_fuehrt=false` |
| Deploy kaputt | Vercel Instant Rollback; Rechtstexte gehen mit zurück, nur wenige Stunden vertretbar |

Löschschalter im Zweifel zuerst entfernen (`ALT_SYNC_LOESCHUNG`, `SYNC_LOESCHUNG`): dann läuft nur
der Probelauf. Gelöschtes kommt nur aus dem Backup zurück.

## Nachtrag 2026-12-17

- Testumzug auf Produktion gelaufen (Firma „Umzugstest R9“, bleibt in Prod): Prüfsumme gleich, Kette intakt,
  „Server führt“ an. Prüfpunkt 2 teilweise erfüllt; Zweitgerät (3), 409 (4) und Offline (5) offen.
- Fund und Fix: Firmenname fehlte beim Umzug (`Companies` statt `CompanyManager`), PR 126 gemergt.
- Vercel Production: `STORAGE_BACKEND`, `BLOB_BACKEND` und alle Schalter fehlen noch; `BLOB_READ_WRITE_TOKEN`
  ist nicht „Sensitive“ (Rotation durch den User).
- Supabase: Backups täglich (zuletzt 2026-12-14 01:47 UTC), Security-Advisors ohne neue Warnung;
  Wartungsfenster 2026-12-15 15:15 bis 16:15 (Zeitzone unklar). Neue Supabase-Terms/DPA gelten ab 2027-01-01.
- Browser-Test: Rauchtest Production 2026-12-18 gelaufen (siehe A), Umzug-Dialog offen bis Tag L.
