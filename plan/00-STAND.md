# Stackr Web 1.7 — Gesamtstand

**Stand: 2026-12-08** (Kopf und „In 60 Sekunden“ nachgezogen; Audit-Teil unten unverändert vom 2026-08-14).
Diese Datei ist der **Einstiegspunkt**. Sie sagt, wo das Projekt steht und wo was liegt.

---

## In 60 Sekunden

- **Richtungswechsel 2026-10-21: Local-First aufgegeben.** Stackr wird serverführend mit
  **lesbaren** Daten in Supabase (wie sevDesk/lexoffice). Begründung in
  [`02-ENTSCHEIDUNGEN.md`](02-ENTSCHEIDUNGEN.md), oben. Jede ältere Aussage in `plan/`, die
  „Local-First“, „kein Supabase“ oder „Schlüssel verlässt das Gerät nie“ als Ziel nennt, ist
  **überholt** — als Beschreibung des *heutigen Produktivstands* stimmt sie noch (siehe nächster Punkt).
- **Umbau-Stand** ([`server-umbau-2026-10-22.md`](server-umbau-2026-10-22.md), Abschnitt 7):
  R1–R7 (Datenmodell + RLS, `api/data.js`, Spiegel `js/server-store.js`, Umzugsdialog
  `js/server-umzug.js`, „Server führt“ je Firma umschaltbar, Modulregeln, StB-Rolle,
  Nachlaufexport/Löschung + Restfixes E1–E5) gebaut; **R8** (Rechtstexte, auf Livegang-Branch
  `feat/r8-rechtstexte-bereit` vorbereitet, Anwalt-Freigabe offen) und **R9** (Livegang:
  Prod-Migrationen, Schalter/Env, Ankündigung) offen.
  Bis R9 laufen Kunden weiter local-first mit Chiffrat-Sync; Landing/AGB/DSE werden **erst am
  Tag des Livegangs** umgestellt.
- **Nur `Web 1.7` wird gepflegt.** `Local 1.7` ist seit 2026-08-11 eingestellt (Entscheidung des
  Users). Ordner bleibt liegen, wird **nicht mehr gespiegelt**. Jede ältere Notiz, die eine
  „Local-Spiegelung" als Aufgabe führt, ist gegenstandslos.
  **Ausnahme:** der Local-**Import** in Web (`js/backup-crypto.js`) bleibt als Migrationspfad für
  Bestandsdaten und muss funktionsfähig bleiben.
- **Ein Vollaudit über 17 Themen ist abgeschlossen** (2026-08-10 bis 08-13), rund 70 Funde.
  Der weitaus größte Teil ist bereits gefixt.
- **Was noch offen ist, steht in [`01-AUFGABEN.md`](01-AUFGABEN.md)** — nach Zuständigkeit
  getrennt, jeder Punkt mit Datei, Zeile und fertigem Fix.
- **Was bewusst *nicht* geändert wird, steht in [`02-ENTSCHEIDUNGEN.md`](02-ENTSCHEIDUNGEN.md).**
  Vor jedem neuen Audit lesen — sonst werden dieselben Dinge erneut als Fund gemeldet.
- **Dieses Repo wird von mehreren Sessions gleichzeitig bearbeitet.** Das ist der Normalzustand,
  kein Sonderfall. Regeln in [`03-ARBEITSREGELN.md`](03-ARBEITSREGELN.md) — **vor dem ersten
  Commit lesen.**
- **Erste Amtshandlung immer:** `git status` und `git log --oneline -5`. Diese Datei kann eine
  Viertelstunde nach dem Schreiben an einer Stelle überholt sein.

---

## Was Stackr ist

Buchhaltung für Selbstständige, mit Schwerpunkt auf **Reseller mit Warenbestand** und **GbR**.
**Heute in Produktion** noch Local-First: die Buchhaltungsdaten liegen in
`localStorage`/`IndexedDB` auf dem Gerät, Cloud-Sync speichert nur Chiffrat. **Ziel** (ab R9):
Server führt, Daten lesbar in Supabase, Browser nur noch Offline-Lesekopie.

| | |
|---|---|
| Auth + Zahlung | **Whop** (Merchant of Record, US, SCC). Kein Paddle. |
| Datenbank | **Supabase** (Pro) — Migrationen in `supabase/migrations/`; Prod-Migrationen führt nur der User aus |
| Preis | 15 €/Monat · 135 €/Jahr (inkl. MwSt.), **7-Tage-Trial mit Kartenpflicht** |
| Zugang | Hard-Gate `AuthUI.boot()`, kein Free-Tier im Web |
| Architektur | Vanilla JS, **kein Build-Schritt**, 1 Produktiv-Abhängigkeit (`@vercel/blob`) |
| Umfang | Einträge in `App.pages` (`js/app.js`): 28 Module + 2 eingebettete Sub-Apps (Rechnungen, Eigenbelege); dazu eigenständige Sub-Apps `rechnungen/`, `lager/`, `eigenbelege/` |
| Serverless | Endpunkte in `api/` — Zahl über `ls api/*.js \| grep -v '/_' \| wc -l` (`_`-Dateien sind Helfer) |
| Tests | Node-Harnesses in `test/`, cache-immun — Zahl über `ls test/*.js \| wc -l` |
| Hosting | Vercel; Cloud-Sync-Speicher je nach `STORAGE_BACKEND` Upstash Redis oder Supabase (`api/_sync-store.js`), Anhänge in Vercel Blob |
| Integrationen | Shopify als OAuth-App (Public, ungelistet), Endpunkte `api/shopify-*.js`; Install-Test im Dev-Store offen |

---

## Das Vollaudit 2026-08 — 17 Themen, alle abgeschlossen

| # | Thema | Funde | Kernbefund |
|---|---|---|---|
| 01 | [Red-Team](funde-audit-01-red-team-2026-08-10.md) | 10 | Kein Zugriff auf fremde Klardaten möglich. Probleme sind Umsatz und Betriebskosten, nicht Datenschutz |
| 02 | [UX-Journey](archiv/funde-audit-02-ux-journey-2026-08-10.md) | 12 | Handwerk stark; alle Schwächen in den **ersten 10 Minuten** |
| 03 | [Feature-Gap](archiv/funde-audit-03-feature-gap-2026-08-10.md) | 10 | Bank-Import, E-Rechnung, DATEV, Mahnwesen existieren **alle** — 28 Module, nicht 12 |
| 04 | [Security-Delta](funde-audit-04-security-delta-2026-08-10.md) | 6 | ✅ vollständig gefixt (SheetJS-CVEs, Backup-Restore-Allowlist) |
| 05 | [Steuer-Vergleich](funde-audit-05-vergleich-steuer-2026-08-10.md) | 7 | Steuerlich an mehreren Stellen **genauer als der Markt** |
| 06 | [UI-Checker](funde-audit-06-ui-checker-2026-08-10.md) | 4 | ✅ **alle vier zu** (Stand 2026-08-16): `.action-btn`, `.akademie-tip` und `.data-table` sind definiert, der Versions-Kommentar zeigt auf `app.html`. **Kein** Design-System-Drift |
| 07 | [Product-Manager](archiv/funde-audit-07-product-manager-2026-08-10.md) | 6 | Positionierungsproblem, kein Produktproblem |
| 08 | [Copy/Marketing](archiv/funde-audit-08-copy-marketing-2026-08-10.md) | 6 | Copy überdurchschnittlich; Schwächen sind **Auslassungen** |
| 09 | [Performance](funde-audit-09-performance-2026-08-10.md) | 7 | Defer-Optimierung war nur auf `app.html` angewendet |
| 10 | [Steuer-Delta](funde-audit-10-steuern-delta-2026-08-10.md) | 2 | ✅ gefixt. Teilzahlung war steuerlich sauber gebaut |
| 11 | [Compliance/Legal](funde-audit-11-compliance-legal-2026-08-10.md) | 6 | Zwei widersprüchliche AGB-Fassungen (✅ gefixt) |
| 12 | [Accessibility](funde-audit-12-accessibility-2026-08-10.md) | 5 | **45 von 45 Farbpaarungen erfüllen AA** |
| 13 | [Monetarisierung](archiv/funde-audit-13-monetarisierung-2026-08-10.md) | 5 | Trial war in der App unsichtbar (✅ gefixt) |
| 14 | [Datenschutz](archiv/funde-audit-14-datenschutz-2026-08-10.md) | 10 | Analytics lud ungefragt; Drittanbieter-Ladungen |
| 15 | [UI-Vergleich](archiv/funde-audit-15-vergleich-ui-2026-08-10.md) | 3 | Dark/Light-Mode **vollständig — im Vergleichsfeld einzigartig** |
| 16+17 | [Technik + Buchhaltung](archiv/funde-audit-16-17-vergleich-technisch-buchhaltung-2026-08-10.md) | 0 | **Keine neuen Funde** — vorherige Audits waren vollständig |

**Sammelübersicht aller Funde am Stück:** [`funde-gesamt-2026-08-10.md`](funde-gesamt-2026-08-10.md)

---

## Was das Audit über das Produkt ergeben hat

### Stärken, die belegbar über dem Marktniveau liegen

Diese Punkte sind am Code verifiziert und **gehören ins Marketing** — dort stehen sie heute nicht:

1. **E-Rechnung im Basispreis.** Bei Lexware Office erst im XL-Tarif für **32,90 €**, bei Stackr
   für 15 € enthalten. Stärkste einzelne Verkaufsaussage aus dem gesamten Audit.
2. **§14c-Sperre.** Die App verhindert aktiv, dass eine Kleinunternehmer-Rechnung je einen
   Steuerbetrag ausweist — genau der Fehler, bei dem man die Steuer nach §14c Abs. 1 UStG
   schuldet. Wettbewerber warnen dort nicht, sie lassen es zu.
3. **§19-Grenzprüfung mit historischen Fassungen**, strikter „übersteigt"-Auslegung und
   90-%-Vorwarnung.
4. **Audit-Log als Hash-Kette** mit externem Cloud-Anker (GoBD Rz. 64).
5. **Verfahrensdokumentation mitgeliefert** — bei Lexware nur über den Steuerberater-Zugang.
6. **Dark/Light-Mode vollständig**; im Vergleichsfeld ließ sich zu Dark Mode bei sevDesk,
   Lexware und FastBill **nichts** finden.
7. **45 von 45 Farbpaarungen erfüllen WCAG AA** — bei einem Dark-Theme selten.
8. **Fehlermeldungen mit Rechtsgrund** („§14 UStG Pflichtangabe" statt „Feld ungültig").
9. **Lager + §25a-Differenzbesteuerung + GbR-Gewinnverteilung** — im Vergleichsfeld konkurrenzlos.

### Schwächen, die strukturell sind

- **Automatisierung braucht einen Server mit Klartextzugriff** — OCR, PSD2-Bankanbindung,
  ELSTER-Übermittlung, automatischer Mahnungsversand. *(Nachtrag 2026-12-01: genau deshalb
  wurde Local-First am 2026-10-21 aufgegeben — siehe oben.)*
- **Drei beworbene Zielgruppen, zwei wirklich bediente.** Reseller und GbR haben eigene Module,
  Freelancer bekommt nur den Standard.
- **Kein Top-of-Funnel mehr**, seit Local eingestellt ist: nur Landing → Checkout **mit
  Kartenpflicht**, die höchste Hürde im Vergleichsfeld.

---

## Wo was liegt

| Datei | Inhalt |
|---|---|
| `plan/00-STAND.md` | **diese Datei** — Einstieg und Gesamtbild |
| `plan/01-AUFGABEN.md` | Was noch zu tun ist, nach Zuständigkeit getrennt — **nur noch Offenes** |
| `plan/02-ENTSCHEIDUNGEN.md` | Was bewusst **nicht** geändert wird, mit Begründung |
| `plan/03-ARBEITSREGELN.md` | Parallele Sessions, Fallen, Verifikationswege |
| `plan/server-umbau-2026-10-22.md` | Umbau auf serverführende Datenhaltung, Schritte R0–R11 mit Stand |
| `plan/ERLEDIGT-2026-08.md` | Abgeschlossenes aus 08/2026 — **mit den Abweichungen zur Aufgabenbeschreibung** und den Fallen, die beim nächsten Anfassen wieder greifen (Theme-Vertrag, N3-Startzustand, SheetJS-CVE) |
| `plan/funde-gesamt-2026-08-10.md` | Alle Audit-Funde am Stück, eine Zeile je Fund |
| `plan/funde-audit-01…17-*.md` | Die einzelnen Audits mit Datei:Zeile je Fund |
| `plan/OFFEN.md` | ältere Statusliste — **von `01-AUFGABEN.md` abgelöst**, nur noch Archiv |
| `plan/archiv/uebergabe-2026-08-12.md` | Übergabe vom 12.08. — **von diesen vier Dateien abgelöst** |
| `plan/PLAN.md` | Archiv der Prompt-Texte. **Nicht als Arbeitsliste benutzen** — enthält viel Erledigtes ohne Markierung |
| `test/` | Node-Harnesses, cache-immun, gute Vorlage für neue Rechen-Tests |
