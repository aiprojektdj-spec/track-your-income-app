# Runbook: Livegang Supabase-Umzug (R9)

**Stand 2026-11-16, gegen den Code geprüft** (`js/server-umzug.js`, `js/server-store.js`,
`js/cloud-sync.js`, `api/data.js`, `api/sync.js`, `api/_loeschung.js`, Prod-Migrationsliste über
Supabase). Grundlage: `plan/server-umbau-2026-10-22.md` §3, §6, §7. **Nichts davon ist live
geschaltet.** Prod-Migrationen spielt nur der User ein.

Platzhalter: **L** = Livegangstag, **S** = Stichtag = L + 6 Monate, **V** = Vorwarnung = S − 28 Tage.
Beispiel: L = 01.12.2026 → S = 01.06.2027 → V = 04.05.2027.

---

## 0. Was vor L noch fehlt (Blocker)

Gegen den Code geprüft — diese Punkte sind **nicht gebaut**:

| # | Was | Wo | Warum Blocker |
|---|---|---|---|
| B1 | Echte Freigabe statt Testschalter | `js/server-umzug.js:45` | Ohne sie sieht kein Kunde den Umzugsdialog (Vorschlag §2) |
| B2 | Nach dem Umzug `server_fuehrt = true` setzen | `js/server-umzug.js` `_umzug()`, letzte Zeilen | Heute bleibt die Firma nach dem Umzug in P1 („Browser führt“). Folgen: (a) `js/cloud-sync.js:975` überspringt nur **führende** Firmen, der alte Cloud-Sync pusht also für umgezogene Firmen weiter Chiffrat; (b) ein zweites Gerät holt keine Daten vom Server (`hole()` nur bei `fuehrt`) |
| B3 | Cloud-Sync-Push serverseitig sperren | `api/sync.js` `action === 'push'` | Heute nur clientseitig (B2); alte Tabs/Geräte mit altem Code pushen weiter (Vorschlag §3) |
| B4 | Stichtag S im Code | nirgends | Keine Konstante, kein Löschlauf, kein In-App-Hinweis (Vorschlag §5) |
| B5 | Nach Kündigung 30 Tage lesen + Export | `api/data.js:177` | `if (!a.pro) return 403` — nach Abo-Ende kommt der Kunde an **keine** Serverdaten mehr. Und `api/_loeschung.js` löscht nach 30 Tagen nur Cloud-Sync-Daten (`sync_*`, Blob), **nicht** `companies/records/audit_log`. Beides muss vor L gebaut oder in den Rechtstexten anders formuliert sein |
| B6 | R7 (Regeln je Modul, StB-Rolle) gemergt | Session r7-server-regeln | Voraussetzung laut Plan §7 (mind. Verkauf/Lager/Retoure/Rechnung) |
| B7 | R8 Rechtstexte + Anwalt-Freigabe | Branch `claude/r8-rechtstexte-da3c31` | DSE/AGB müssen im selben Deploy live gehen |

Hinweis Planabweichung: `plan/server-umbau-2026-10-22.md` §8 F4 nennt noch **90 Tage** nach
Kündigung; Entscheidung des Users vom 2026-10-26 (Kopf von `api/_loeschung.js`) und Auftrag
sagen **30 Tage**. Code und Mails folgen den 30 Tagen; F4 im Plan nachziehen.

---

## 1. Prod-Migrationen (User spielt ein, nicht Claude)

Abgleich `supabase/migrations/` gegen Prod-Projekt `usrhhjwvoefjdgrwovkg` (Supabase
`list_migrations`, 2026-11-16):

**Fehlen auf Prod — in dieser Reihenfolge einspielen:**

1. `20261022000002_server_datenmodell.sql` — Rolle `stackr_app`, `companies`, `company_members`,
   `records`, `settings`, `nummernkreise`, `perioden`, `audit_log`, `anhaenge`, `user_prefs`,
   `auth_cache`, RLS. Legt die Rolle `stackr_app` an (NOLOGIN, NOBYPASSRLS) — auf stackr-preview
   bestätigt (R2-Test 2026-10-29), auf Prod erstmals.
2. `20261028000001_server_umzug.sql` — braucht 1.
3. `20261029000001_server_fuehrt.sql` — `companies.server_fuehrt`, `firma_modus`.
4. Alles, was R7 bis dahin in `supabase/migrations/` ergänzt — **am Tag vor L erneut abgleichen**,
   R7 arbeitet noch.

**Nicht in der Prod-Liste, aber vermutlich vor der Migrationsverfolgung per SQL-Editor
eingespielt:** `20261006000001_sync.sql`, `20261006000002_storage.sql`,
`20261007000001_client_errors.sql`, `20261007000002_aufraeumen.sql`. Der Cloud-Sync läuft auf
Prod über diese Tabellen; vor L per Tabellenliste bestätigen (`sync_snapshots`, `sync_scopes`,
`sync_anchors`, `client_errors` vorhanden), nicht neu einspielen.

Bereits auf Prod (nichts zu tun): blob_budget, whop_sessions, ops_alerts, search_path,
service_role_tabellenrechte, anker_unverdraengbar, kuendigungen, loeschplan, shopify,
shopify_loeschfrist, admin_* (5), rls_auto_enable_revoke.

Die Migrationen sind rein additiv (`create … if not exists`) und ohne Freigabe (B1) für Kunden
unsichtbar — sie können **ein bis zwei Tage vor L** eingespielt werden. Danach:
`get_advisors` (Security) ohne neue Warnungen, RLS auf allen neuen Tabellen an.

---

## 2. Testschalter → echte Freigabe (Vorschlag, mit dem User abstimmen)

**Heute:** `ServerUmzug.pruefe()` (`js/server-umzug.js:44–57`) startet nur, wenn
`localStorage['stackr_server_umzug'] === '1'`. Ohne Schalter: kein Statusabruf, kein Dialog.
`ServerStore.init()` tut ohne eingeschaltete Firma ebenfalls nichts. `server-umzug.js`,
`server-store.js` und `server-abbild.js` werden schon heute über `js/app-loader.js:83–85` auf
Prod geladen — die Freigabe ist also der einzige Riegel.

**Vorschlag (kleinste Lösung):** Die Freigabe kommt vom Server, nicht aus dem Browser.

- `api/data.js`, Aktion `status`: zusätzliches Feld `freigabe: process.env.SERVER_UMZUG_FREIGABE === '1'`
  (und `stichtag`, s. §5).
- `js/server-umzug.js` `pruefe()`: Statusabruf immer; Dialog nur, wenn `r.json.freigabe` **oder**
  der alte Testschalter gesetzt ist (Preview-Tests laufen unverändert weiter).
- Nach erfolgreichem Umzug zusätzlich `ServerStore.serverFuehrt(company, true)` (B2).

Vorteil: Rollback der Freigabe ohne Code-Rückbau — ENV auf `0`, Redeploy (Vercel übernimmt
ENV-Änderungen erst mit einem neuen Deployment). **Nicht gebaut**; Code nach OK des Users.
Annahme: Ein ENV-Schalter gilt nicht als unnötige Konfigurationsoption (Regel 10), weil er der
Rollback-Weg ist.

---

## 3. Cloud-Sync-Push für umgezogene Firmen sperren

**Heute:**
- Client: `js/cloud-sync.js:975` lässt Firmen aus, für die `ServerStore.fuehrt(id)` gilt (Pull
  *und* Push). Greift erst mit B2.
- Server: `api/sync.js` prüft beim `push` nichts gegen `companies`/`audit_log`.

**Vorschlag:** In `api/sync.js` vor dem Schreiben eines `co_…`-Scopes prüfen, ob für die Firma
eine Datenübernahme existiert (`audit_log.aktion = 'datenuebernahme'`, wie
`umzug_status()` in `20261028000001_server_umzug.sql`) → `409 { error: 'umgezogen' }`.
`pull` bleibt erlaubt (Umzug von einem zweiten Gerät, Plan §3: „nur lesend“). Scope
`__account` (Firmenliste) bleibt schreibbar, solange noch nicht umgezogene Firmen existieren.
Der Client muss `umgezogen` als „ruht“ behandeln, nicht als Fehlerpunkt. **Nicht gebaut**.

Optional ab S: `push` für alle Scopes ablehnen (`410`), `pull` bis zur Löschung.

---

## 4. Rechtstexte und Landing im selben Deploy

- **R8** (`claude/r8-rechtstexte-da3c31`, Stand 2026-11-16, Commits b2bf4d6…48dd222) ändert
  `datenschutz.html`, `agb.html`, `cookies.html`, `verfahrensdokumentation.html` **und bereits
  `index.html` + `landing-v2.html`** (Datenabschnitt, FAQ inkl. JSON-LD, Meta-Description).
  Die Stellen aus `plan/analyse-compliance-server-2026-10-26.md` Punkt 13 sind dort ersetzt.
- **Noch offen auf R8** (gegen dessen Diff geprüft):
  - `index.html` FAQ „Wie arbeitet mein Steuerberater damit?“ (HTML ~Z. 217 und JSON-LD ~Z. 304):
    „Mit aktiviertem Cloud-Sync und deiner Freigabe … auf deine synchronisierte Buchhaltung“ —
    nach L falsch. Vorschlag: „Mit deiner Freigabe erhält dein Steuerberater über sein eigenes
    Whop-Konto Lesezugriff auf deine Buchhaltung. Er kann darin nichts ändern und benötigt dafür
    kein eigenes Abo.“ — **nur wahr, wenn die StB-Rolle (R7) bis L serverseitig läuft.**
  - `landing-v2.html` Preisliste ~Z. 91: „Optionaler verschlüsselter Cloud-Sync“ → Vorschlag
    „Auf all deinen Geräten verfügbar“.
- **Andere Branches an `index.html`/`landing-v2.html`** (`git worktree list` + `git log`
  merge-base..Branch, 2026-11-16): `codex/landing-optimierung`, `codex/stackr-final-landing`,
  `redesign-rest-3`, `fix/seiten-check-40`, `codex/*-release`, `claude/server-umbau-r7-f65cac`:
  **keine** Commits an diesen Dateien. Zwei Worktrees sind detached (`landing-aktuell` c0e5178
  ist in master enthalten; `stackr-final-landing`/`stackr-redesign` 25e5570 nicht, aber ohne
  Landing-Änderung). `claude/rechtstexte-livegang` ist der Vorgänger von R8 (8d28783 in R8
  enthalten). **Vor dem Merge am Tag L erneut prüfen.**
- **Merge-Reihenfolge an L:** R8 (Rechtstexte + Landing) und der Freigabe-Code (§2) in **einem**
  Push auf `master` → ein Vercel-Deploy. Nie die Freigabe vor den Rechtstexten.

---

## 5. Stichtag S und Vorwarnung V

**Heute:** nichts im Code (B4). Vorschlag, kleinste Lösung:

- ENV `UMZUG_STICHTAG=YYYY-MM-DD` (= L + 6 Monate). `api/data.js` `status` gibt ihn mit aus; die App
  zeigt in nicht umgezogenen Firmen einen Hinweis „Umzug bis TT.MM.JJJJ, danach wird die alte
  verschlüsselte Cloud-Kopie gelöscht“.
- Ab S: Tageslauf in `api/blob-cleanup.js` (wie `api/_loeschung.js`, **Probelauf als Standard**,
  dieselben Schutzgrenzen gegen Massenlöschung): löscht `sync_snapshots`, `sync_scopes` und
  Blob-Anhänge aller Nutzer; `sync_anchors` bleibt (Art. 17 Abs. 3 lit. b DSGVO, wie bisher).
- Ab S zeigt die App für nicht umgezogene Firmen nur noch Export + Umzug (Plan §3) — **nicht
  gebaut**, Umfang mit dem User klären.
- Umgezogene Firmen: Plan §3.4 sagt, Chiffrat 30 Tage nach dem Umzug löschen (mit Hinweis) —
  ebenfalls nicht gebaut. Annahme: Es reicht, alles einheitlich an S zu löschen; wenn nicht,
  Rechtstexte (R8) prüfen, was dort steht.

**Termine im Kalender (User):** V = S − 28 Tage: Vorwarnmail senden (`plan/whop-mails-entwuerfe.md`
Mail 5). S: Löschlauf von Probelauf auf aktiv schalten, Ankündigung im Tagesbericht prüfen.

**Empfänger der Vorwarnung:** Whop kann nicht nach Umzugsstatus filtern. Empfehlung: an alle
aktiven Mitglieder, die Mail enthält „Bist du schon umgezogen, musst du nichts tun“. Wer gezielt
senden will — Nutzer mit Cloud-Sync-Daten, aber ohne Umzug (nur lesen, User führt aus):

```sql
select distinct s.user_id
  from sync_scopes s
 where s.scope like 'co\_%'
   and not exists (select 1 from audit_log a
                    where a.company_id = s.scope and a.aktion = 'datenuebernahme');
```

Kunden ohne Cloud-Sync sind serverseitig nicht erkennbar (Daten nur im Browser) — ein weiterer
Grund, an alle zu senden.

---

## 6. Ablauf am Tag L

| Zeit | Schritt | Wer | Prüfung |
|---|---|---|---|
| L − 7 | B1–B7 erledigt, Anwalt-Freigabe schriftlich, Mails in Whop als Entwurf angelegt | User/Sessions | Liste §0 abgehakt |
| L − 2 | Prod-Migrationen §1 einspielen | User | `list_migrations` zeigt sie; `get_advisors` ohne neue Warnung |
| L − 1 | Branch-Abgleich §4 wiederholen; Tests `for f in test/*.js; do node "$f" >/dev/null 2>&1 \|\| echo "FAIL $f"; done` auf dem Merge-Stand | Session | 0 × FAIL |
| L − 1 | Supabase-Backup von L − 1 im Dashboard sichtbar (Pro, täglich) | User | Datum stimmt |
| L | ENV in Vercel (Production): `SERVER_UMZUG_FREIGABE=1`, `UMZUG_STICHTAG=<S>` | User | — |
| L | R8 + Freigabe-Code in einem Push auf `master` | User (Push-OK) | Vercel-Deploy grün |
| L | Prüfpunkte §7 | Session/User | alle grün |
| L | Ankündigungsmail (Mail 4) über Whop an alle aktiven Mitglieder | User | Versand bestätigt |
| L + 1 | Prüfpunkte §7 wiederholen, Abweichungen ansehen | Session | — |

---

## 7. Prüfpunkte nach dem Deploy

1. **Landing/Recht:** `curl -s https://getstackr.de/ | grep -c -i "Ende-zu-Ende-verschlüsselt synchron\|lokal in deinem Browser"` = 0;
   dasselbe für `landing-v2.html`; `datenschutz.html` mit neuem Stand-Datum.
2. **Freigabe:** `api/data` `status` liefert `freigabe: true` und `stichtag` (im eingeloggten Browser,
   Netzwerk-Tab; Claude loggt sich nicht selbst ein).
3. **Eigener Umzug zuerst:** User zieht eine eigene Testfirma um → Dialog erscheint, Abschluss
   „Umzug abgeschlossen“, Protokolleintrag „Datenübernahme …“, Prüfsumme gleich.
4. **Zweites Gerät:** dieselbe Firma auf einem zweiten Browser → Daten kommen vom Server (prüft B2).
5. **Cloud-Sync ruht:** nach dem Umzug keine `push`-Requests an `/api/sync` für diese Firma
   (Netzwerk-Tab), ein Push mit altem Code bekommt `409 umgezogen` (prüft B3).
6. **Offline:** Netz aus → Banner „Offline — nur lesen“, Speichern gesperrt.
7. **Logs:** Vercel-Logs `/api/data` ohne 5xx-Häufung; `ops_alerts` ohne neue Alarme;
   `client_errors` ohne neue `[ServerUmzug]`/`[ServerStore]`-Meldungen.
8. **Zahlen (täglich in der ersten Woche):**
   `select count(*) from audit_log where aktion = 'datenuebernahme';` — steigt.
   `localStorage['stackr_server_abweichungen']` beim User leer.

---

## 8. Rollback

Die Migrationen sind additiv; ein Rollback betrifft nur Code und ENV, **nie** die Datenbank.
Gelöscht wird im Rollback nichts ohne ausdrückliche Entscheidung des Users.

| Lage | Maßnahme | Folge |
|---|---|---|
| Fehler im Umzug, noch kaum Kunden umgezogen | `SERVER_UMZUG_FREIGABE=0`, Redeploy | Keine neuen Umzüge; umgezogene Firmen laufen weiter serverführend |
| Fehler in der Serverführung (Datenverlust-Verdacht) | Freigabe aus + für betroffene Firmen `modus server_fuehrt=false` | Cloud-Sync übernimmt wieder (B3-Sperre dann für diese Firmen aufheben); lokale Kopie auf dem schreibenden Gerät ist aktuell (P2 schreibt auch lokal); Chiffrat ist bis S nicht gelöscht |
| Totalausfall Deploy | Vercel „Instant Rollback“ auf das Deployment vor L | **Achtung:** Rechtstexte/Landing gehen mit zurück auf „Ende-zu-Ende“, obwohl Daten schon lesbar auf dem Server liegen → nur wenige Stunden vertretbar, danach Rechtstexte wieder einspielen und Kunden informieren |
| Datenbank beschädigt | Supabase-Tagesbackup (bis zu 1 Tag Verlust, F5 bewusst akzeptiert) | Nur durch den User |

Abbruchkriterien am Tag L: Prüfpunkt 3, 4 oder 5 rot → Freigabe aus, nicht nachbessern unter
Zeitdruck. Ankündigungsmail erst senden, wenn §7 grün ist.

---

## Annahmen

- Annahme: Die vier Sync-/Storage-Migrationen vom 06./07.10. sind auf Prod vorhanden, nur nicht in
  der Migrationsverfolgung — vor L per Tabellenliste bestätigen.
- Annahme: Freigabe und Stichtag als ENV (§2, §5) — Vorschlag, nicht entschieden.
- Annahme: Altes Chiffrat wird einheitlich an S gelöscht, auch für früh umgezogene Firmen (§5).
