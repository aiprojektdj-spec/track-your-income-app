# DB-Test R7 Verkauf/Retouren — 2026-12-08

**Ergebnis: 105 von 105 Prüfungen bestanden (Fassung `master`), Nachtest der Fassung `feat/r9-freigabe` 142/142, 1 Befund (unten, offen, nicht behoben).**
Getestet gegen eine echte Supabase-Datenbank (Preview-Branch von stackr-prod), nicht gegen Mocks.

## Rahmen

| | |
|---|---|
| Code-Stand | `origin/master` mit PR #94 (`9fa6aed`), Worktree `wt-r7-nach`, Branch `docs/r7-nacharbeiten` |
| Datenbank | Preview-Branch `r7-verkauf-test2`, ref `uhgmdjqefilbrjztzxjh`, ID `2a5cc65d-0184-437c-8f63-757eafed9225`, angelegt 2026-12-08 13:48 UTC |
| Vorlauf | Erster Branch `r7-verkauf-test` (ref `jzhozjnejpheknnhetbq`) am 2026-12-07 nach dem Einspielen aller Migrationen von unbekannter Seite gelöscht, noch vor dem ersten Testfall. Dort lief die **ganze Kette** (alle Migrationen außer Admin 4/5) ohne Fehler durch |
| Produktion | usrhhjwvoefjdgrwovkg **nicht angefasst** |
| Weg | Supabase-MCP `apply_migration`/`execute_sql`; Aufrufe als `service_role` (wie `api/`), Gegenproben als `postgres` |

## Migrationen auf `r7-verkauf-test2`

Der frische Branch hatte nur blob_budget, whop_sessions, ops_alerts und search_path.

**Abweichung:** Auf dem zweiten Branch ist die Kette auf das reduziert, was der R7-Schreibweg braucht:
- Basis `20261006000001` bis `20261015000001` (gebündelt) und `20261022000001_shopify`.
- `20261022000002_server_datenmodell`: Tabellen, RLS, `datensatz_schreiben`, `datensatz_lesen`, `firma_anlegen`.
- `firma_modus` aus `20261029000001`.
- Zusammengezogen: `rech_freie_felder`, `loeschung_erlaubt` und die endgültige `records_gobd_sperre` aus `20261203000001`.
- **`20261204000001_r7_verkauf_retouren` vollständig**, Code unverändert, nur die Kommentarzeilen entfernt.

Nicht eingespielt: Kündigungen, Admin 1–5, StB-Rolle, Nummernkreise Rechnung/Eigenbeleg, Umzug.
Keiner davon fasst `records`-Trigger oder `datensatz_schreiben` an.

## a) `retoure_nummer_vergeben` (9/9)

- Startwert ist die höchste aktive `RT-2026-…` + 1. Vorhanden waren 007 und 009 aktiv, 050 gelöscht, 2025-099 → erste Nummer **RT-2026-010**.
- Die nächste Nummer überspringt eine von Hand belegte 011 → **RT-2026-012**. Der Kreis steht danach auf `rt_2026=13`.
- Firma B beginnt ihren eigenen Kreis mit RT-2026-001.
- Audit `nummer_vergeben` für jede Nummer, mit Nutzer `u_a` und „Nummernkreis rt_2026“.
- Fremder Owner (`u_b` auf Firma A) und unbekannter Nutzer bekommen jeweils **42501** „kein Schreibrecht“.
- `anon` und `authenticated` haben kein Ausführungsrecht.

## b) Doppelverkauf (43/43)

- Zweiter aktiver Verkauf desselben `purchaseId` → `gesperrt` („Artikel ist bereits verkauft“).
- Wieder frei nach:
  - Löschen des alten Verkaufs
  - `storniert`
  - `gegengebucht`; der Gegenbuchungssatz mit `_gegenbuchungZu` selbst sperrt nicht
  - Rechnungsstorno (`status = storniert`)
  - Retoure Modell 2 mit `ware` `zurueck` oder `defekt`
  - Altmodell mit `zustand` `Unbeschädigt` oder `Beschädigt`
- Bleibt gesperrt:
  - `ware = 'behalten'`
  - Altmodell `zustand = 'Verloren'`
  - Artikel, der in `purchaseIds` steht, aber nicht in den `artikelIds` der Retoure
  - Anderer Verkauf zu einer Rechnung, die noch nicht storniert ist
- Zahlungen derselben Rechnung (`_invoiceId`) dürfen denselben Artikel tragen.
- Bearbeiten eines bestehenden Verkaufs ist erlaubt. Umhängen auf einen schon verkauften Artikel → `gesperrt`.
- Firmen sind getrennt: dieselbe ID in Firma B → ok.

## c) Erstattungsgrenze (29/29)

- Verkauf 50 + Käuferversand 4,90: 30 ok, 24,91 gesperrt, 24,90 ok. Danach 0,01 gesperrt, 0,004 ok (Toleranz 0,005).
- Ändern: Senken ist ok. Erhöhen über den Rest (30,01) ist gesperrt, 29,996 ok. Eine gelöschte Retoure gibt ihren Betrag wieder frei.
- Rechnung mit Teilzahlungen 60 + 40: Die Grenze gilt über beide. 100,01 gesperrt, 80 auf z1 ok, danach 20,01 auf z2 gesperrt, 20 ok, weitere 0,01 gesperrt.
- **Zusatz: Rechnung mit gegengebuchter Teilzahlung.** Teilzahlungen 70 + 30, vorher Grenze 100 (100,01 gesperrt). Dann wird z4 (30) gegengebucht, mit Gegenbuchungssatz −30 und derselben `_invoiceId`.
  - Für eine Retoure auf z3 gilt danach die Grenze 70: 70,01 gesperrt, 70 ok, danach 0,01 gesperrt.
  - **`v_brutto` bleibt richtig:** Die gegengebuchte Zahlung zählt nicht mehr mit, und der negative Gegenbuchungssatz zieht nichts ab.
- Retoure zu einem Verkauf, den es auf dem Server nicht gibt: wird nicht geprüft (Annahme der Migration), ok.

## d) `server_fuehrt = false` (8/8)

- Firma C im Spiegelmodus: Doppelverkauf ok, Erstattung 500 auf einen Verkauf von 10 ok. Nichts wird abgelehnt.
- Nach dem Umstellen auf „Server führt“:
  - Vorhandener Doppelverkauf und vorhandene Über-Erstattung bleiben bearbeitbar (gleiche Artikel, kein höherer Betrag).
  - Ein neuer dritter Verkauf wird gesperrt.

## e) Shopify-Doppelimport (3/3)

- Zweiter Import mit derselben `quelle` und demselben Artikel → **`doppelt`** mit `id` des ersten Imports, nicht `gesperrt`. Der Unique-Index greift vor dem After-Trigger.
- Andere Bestellung zum selben Artikel → `gesperrt`.

## Konsistenz (6/6)

- Keine abgelehnte Schreibung hat einen Datensatz oder einen Audit-Eintrag hinterlassen (16 IDs geprüft).
- Audit-Kette von Firma A ist lückenlos (`prev_hash` = Vorgänger).
- Abgelehnte Updates lassen den alten Stand und die Version stehen.
- `r7_verkauf_pruefen()` ist für `service_role` nicht ausführbar.

## Push-Kette Verkauf → Retoure → Wiederverkauf (7/7)

Der echte Endpunkt lässt sich nicht gegen den Branch laufen: Dessen Service-Role-Key ist über MCP
nicht erreichbar, und es gibt keinen Whop-Login. Deshalb so:

1. **Echtes `api/data.js`** (`schreibeGeordnet`) mit einem aufzeichnenden fetch-Mock. Paket in verdrehter
   Eingangsreihenfolge: Wiederverkauf `k2`, Lagerartikel `p_k`, Retoure `kr1` (`ware` `zurueck`),
   Verkauf `k1`. Der Endpunkt schickt **p_k → k1 → kr1 → k2**, nach Anlagezeit.
   Skript: `push-kette.js` im Scratchpad dieser Session, nicht im Repo.
2. **Genau diese vier `datensatz_schreiben`-Aufrufe** mit identischen Parametern gegen den Branch:
   **alle vier `ok`**.
3. Kontrolle mit der unsortierten Reihenfolge (Wiederverkauf zuerst): Der Erstverkauf am Ende wird
   `gesperrt`. Die Sortierung im Endpunkt ist also nötig und wirkt.

## Befund (offen, nicht behoben — Entscheidung nötig)

**Erstattung auf eine gegengebuchte Teilzahlung selbst rechnet diese Zahlung in die Grenze ein.**

Gleiche Rechnung wie oben: z3 70 aktiv, z4 30 gegengebucht, 70 schon auf z3 erstattet. Eine Retoure
mit `saleId = z4` über 0,01 wird **angenommen**.

Grund: Die Summe nimmt `s.id = v_sale_id` ohne `r7_verkauf_aktiv`. Bei einer Retoure auf z4 zählt also
z4 (30) plus die aktive z3 (70), zusammen 100. Auf der Rechnung lassen sich damit bis zu 100 erstatten,
obwohl nur 70 aktiv bezahlt sind. Dasselbe gilt für eine Retoure auf einen stornierten oder
gegengebuchten Einzelverkauf ohne Rechnung: Dessen Grenze bleibt der volle Betrag.

In der App ist eine Retoure auf eine gegengebuchte Zahlung vermutlich nicht vorgesehen. Über die API
ist sie erreichbar. Mögliche Korrektur, erst nach Entscheidung des Users: auch den Verkauf selbst nur
mitzählen, wenn er aktiv ist. Sonst wird die Retoure abgelehnt oder gar nicht erst geprüft.

## Nachtest: Fassung aus `feat/r9-freigabe` (`ded7a8c`, J1 Fund 5) — 142/142

Die Session „Livegang-Check R8/R9“ hat darauf hingewiesen: Der lokale, noch nicht gemergte Branch
`feat/r9-freigabe` ändert `20261204000001` nachträglich. Geändert ist nur `r7_verkauf_pruefen()`:
- Neuer Block vorne: Wird eine Retoure geändert oder gelöscht, die einen Artikel freigestellt hat, prüft er, ob der Artikel inzwischen weiterverkauft ist.
- Der frühe Ausstieg bei `new.geloescht` steht jetzt hinter diesem Block.

Diese Funktion auf demselben Preview-Branch eingespielt (Stand `feat/r9-freigabe` am 2026-12-08,
Spitze `91a06b5`), dann auf frischen Firmen A2, B2 und C2:

- **Regression 96/96:** alle Fälle a–e, Erstattungsgrenze samt gegengebuchter Teilzahlung,
  Push-Kette und Kontrolle, Konsistenz. Ergebnis unverändert, auch der Befund oben.
- **Neu, 46/46:**
  - **Gesperrt, wenn der Artikel weiterverkauft ist:** Retoure löschen, auf `ware = 'keine'` ändern, den Artikel aus `artikelIds` nehmen, auf einen anderen Verkauf umhängen. Altmodell: Löschen und `zustand` auf „Verloren“.
  - **Weiter erlaubt:**
    - Erstattungsbetrag senken.
    - `zurueck` ↔ `defekt` sowie Unbeschädigt ↔ Beschädigt tauschen.
    - Löschen ohne Weiterverkauf.
    - Löschen, wenn der Weiterverkauf storniert ist.
    - Löschen, wenn eine zweite Retoure denselben Artikel weiter freistellt. Löscht man auch diese letzte, ist das gesperrt.
    - Einen Artikel aus einer Mehrartikel-Retoure nehmen, der nicht weiterverkauft ist. Beim weiterverkauften ist das gesperrt.
    - Löschen, wenn der „Weiterverkauf“ eine Zahlung derselben Rechnung ist.
    - In der Spiegel-Firma (ohne „Server führt“) bleibt alles erlaubt.
  - Die Erstattungsgrenze greift weiter (20,01 auf 20 gesperrt).
  - Gesperrte Änderungen lassen Stand, Version und Audit-Log unverändert.
- Erster Durchlauf von j1 mit falschen Testdaten (Verkauf ohne Preis): Die Erstattungsgrenze hat
  korrekt abgelehnt. Mit Preis wiederholt, kein Codefehler.

**Damit ist 1.12 a auf `feat/r9-freigabe` gegen die echte DB bestätigt.** Auf Prod gehört
`20261204000001` in dieser Fassung, nicht in der von `master`.

Preview-Branch `r7-verkauf-test2` nach dem Nachtest auf Wort des Users gelöscht.
