# Plan: Umschaltnacht und Tag L (Entwurf, nichts davon ausgeführt)

Stand 2026-12-17. Ergänzt `plan/runbook-livegang-supabase.md` (Checkliste) und
`plan/supabase-pro-2026-10-15.md` §6. Jeder Schritt an Prod, `master`, Vercel, Make oder Whop braucht
das einzelne Ja des Users. Schlüssel gibt der User nur selbst im Terminal ein, nie im Chat.

## Offene Entscheidungen vor dem Start (User)

1. **ENTSCHIEDEN 2026-12-17 (User): zwei Termine.** Umschaltnacht und Tag L getrennt, Termine offen.
   Begründung und Aufteilung unten. Ursprüngliche Frage: Das Runbook (E) macht Rechtstexte, Code und Schalter an Tag L; der
   Supabase-Plan (§6) verlangt die DSE „im selben Zug“ wie das Umschalten. Empfehlung: Umschaltnacht
   (Speicher) und Tag L (Umzug, Rechtstexte, Mail) an **verschiedenen Tagen**. Dann ist ein Fehler im
   Speicher von einem Fehler im Umzug trennbar. Die DSE-Änderung zum Speicherort (Supabase statt
   Upstash/Blob) gehört dann in die Umschaltnacht, die Umzugstexte (R8) an Tag L.
2. **Browser-Test (0 von 12)** vorher nachholen oder bewusst verzichten (PR 122 ging ohne ihn live).
3. **Zeitfenster:** nicht in ein Supabase-Wartungsfenster legen; Termin dort vorher nachsehen.

## Vorbedingungen (alle grün, sonst Abbruch)

- [ ] `BLOB_READ_WRITE_TOKEN` rotiert und „Sensitive“ (User, Vercel)
- [ ] Letztes Supabase-Backup jünger als 24 h (Dashboard → Backups)
- [ ] `ops_alerts` ohne neue Fehler der letzten 24 h, Advisors ohne neue Warnung
- [ ] `git status` sauber, `master` deployt grün, alle `test/*.js` ohne FAIL
- [ ] Gmail-Verbindung in Make gültig (läuft bis 2027-04-24)

## Umschaltnacht (Speicher: Redis/Blob → Supabase)

| # | Schritt | Wer | Prüfung | Rollback |
|---|---|---|---|---|
| 1 | Sync-Abgleich `backfill-sync-supabase.js --check` | User (Terminal) | Exit 0, keine `ABWEICHUNG` | nichts geändert |
| 2 | Beleg-Kopie `backfill-blob-supabase.js --write`, dann `--check` | User | Exit 0, Zahlen gleich | nichts geändert |
| 3 | Vercel Production: `STORAGE_BACKEND=supabase`, `STORAGE_MIRROR=redis`, `BLOB_BACKEND=supabase` | User setzt, Claude begleitet | siehe 4 | Variablen zurück, **erst nach `--check`**; jede `ABWEICHUNG grant:…` vorher in Redis löschen |
| 4 | Neu deployen, dann `api/health` (Supabase `ok`) | Claude | `{"ok":true,…}`; Login, Sync-Push, Beleg öffnen im eigenen Konto | wie 3 |
| 5 | Beobachten 30 min: `ops_alerts`, Vercel-Logs, `client_errors` | Claude | keine 5xx-Häufung, kein `mirror-failed` | wie 3 |
| 6 | DSE zum Speicherort (aus `plan/rechtstexte-supabase-entwurf.md`) | Claude Entwurf, User gibt frei | Stand-Datum neu | Deploy zurück (Instant Rollback) |

Danach 14 Tage beobachten (`plan/supabase-pro-2026-10-15.md` §7), erst dann `STORAGE_MIRROR` leeren und
Upstash abschalten.

## Tag L (Umzug freischalten, erst nach Ja des Users)

| # | Schritt | Prüfung | Rollback |
|---|---|---|---|
| 1 | `feat/r8-rechtstexte-bereit` (nicht `claude/r8-rechtstexte-da3c31`) einmischen, ein Push auf `master` | Deploy grün; Landing/DSE ohne „Ende-zu-Ende“-Aussage, neues Stand-Datum | Vercel Instant Rollback (nur wenige Stunden vertretbar) |
| 2 | `SERVER_UMZUG_FREIGABE=1`, `ALT_SYNC_STICHTAG=<L + 6 Monate>`, `ALT_SYNC_LOESCHUNG=aktiv`, `SYNC_LOESCHUNG=aktiv`, neu deployen | Runbook-Prüfpunkte 1 bis 6 | `SERVER_UMZUG_FREIGABE=0` (nicht löschen); Löschschalter zuerst entfernen |
| 3 | Prüfpunkte: Testfirma umziehen, zweites Gerät, alter Push → `409 umgezogen`, offline „nur lesen“ | alle grün | bei 2, 3 oder 4 rot: Freigabe aus, nicht nachbessern |
| 4 | Gmail-Entwurf „Umzug“: `[STICHTAG]` einsetzen, BCC mit Whop-Export, senden | erst nach Schritt 3 | nicht rücknehmbar |

Zeitliche Folge: Die automatische Vorwarnung (Make, `loeschung-vorwarnung`) geht 28 Tage vor dem
Stichtag raus; gelöscht wird frühestens 28 Tage nach dem Versand. Echter Mailversand wurde noch nie
ausgelöst: Beim ersten Lauf die Kopie an aiprojektdj@ prüfen.

## Abbruchregeln

- Schritt rot: nichts nachbessern, zurückdrehen, Befund notieren.
- Löschschalter (`ALT_SYNC_LOESCHUNG`, `SYNC_LOESCHUNG`) im Zweifel zuerst entfernen; Gelöschtes kommt
  nur aus dem Backup zurück.
