# I1: Gegenprüfung PR #94 (`origin/fix/r7-verkauf-retouren`, `04d6f81`)

Geprüft gegen `origin/master` (`8317d28`) per `git diff` und `git show` (ohne DB-Ausführung).

---

## Fund 1 (Hoch): `shopify-import.js` bucht Retouren bei `server_fuehrt` ohne Server-Nummer — jede Erstattung scheitert

**Ablauf Schritt für Schritt:**
1. `js/shopify-import.js:74`: `erstelleBuchungen` ruft synchron `Retouren.buche({ datum, saleId, ... })` auf, ohne vorher `ServerStore.nummer(Store._companyId, 'retoure')` zu holen.
2. `js/retouren.js:77-78`: `e.nummer` ist `undefined`; `Store.saveRetoure(r)` wird ohne `r.nummer` aufgerufen.
3. `js/store.js:3185-3188`: Bei aktivem `ServerStore.vergibtNummer(this._companyId)` bricht `Store.saveRetoure` mit Toast `'Retoure nicht gespeichert: Nummer vom Server fehlt.'` ab und gibt `null` zurück.
4. `js/shopify-import.js:79`: `r.ok` ist `false`, die Erstattung bleibt ungebucht (`status: 'pruefen'`).

**Schwere:** Hoch (sobald `server_fuehrt` aktiv ist, schlägt jeder Shopify-Erstattungsimport fehl; aktuell läuft Shopify-Stufe-3 noch unter R10, der Aufruf ist aber bereits im Code).

**Kleinster Fix:** `erstelleBuchungen` in `js/shopify-import.js` (oder den Aufrufer) `async` machen und vor `Retouren.buche` bei `ServerStore.vergibtNummer(Store._companyId)` die Nummer über `await ServerStore.nummer(Store._companyId, 'retoure')` holen — analog zu `js/retouren.js:361-363` und `js/storno-vorgang.js:78-81`.

**Passender Test für `test/`:** In `test/test-server-r7-verkauf-retouren.js` prüfen, dass alle Aufrufer von `Retouren.buche` / `Store.saveRetoure` (inkl. `js/shopify-import.js`) bei `server_fuehrt` eine Server-Nummer vorab anfordern.

---

## Fund 2 (Hoch): Abgelehnte Neuanlage im Browser (besonders offline) lässt `purchases` verwaist zurück und löscht den Eintrag still

**Ablauf Schritt für Schritt:**
1. Der Nutzer legt offline (oder vor dem Sync) einen Verkauf `s2` auf Artikel `p1` an (`js/store.js:1679`).
2. `Store.saveSale` (`js/store.js:1707-1721`) bzw. `saveSaleMulti` setzt im selben Zug lokal `p1.status = 'verkauft'` und notiert `purchases` ebenfalls für den Push (`ServerStore.notiere`).
3. Kommt der Browser wieder online, pusht `ServerStore.verarbeite()` (`js/server-store.js:213ff.`) sowohl `p1` (`purchases`) als auch `s2` (`sales`).
4. Auf dem Server wird `p1` (`purchases`) mit `status: 'ok'` gespeichert; `s2` wird vom Trigger mit `status: 'gesperrt'` abgelehnt (entweder wegen Doppelverkauf oder — da `js/server-store.js:233` *jedes* `gesperrt` auf `sales`/`retouren` abfängt — auch wegen festgeschriebener Periode!).
5. `js/server-store.js:233-239` entfernt `s2` lokal (`geloescht: true`) und zieht `ord__sales` nach (`js/server-store.js:257-260`). `p1` in `purchases` wird **nicht** zurückgesetzt.
6. Folge:
   - Wurde `s2` wegen **festgeschriebener Periode** abgelehnt, ist der offline erfasste Verkauf unwiederbringlich gelöscht **und** `p1` steht lokal wie auf dem Server auf `'verkauft'` ohne zugehörigen Verkauf.
   - Bei einer **Retoure** (z. B. online Nummer `RT-2026-007` gezogen, dann Sync fehlgeschlagen/abgelehnt wegen Erstattungsgrenze oder Periode): `Retouren.buche` (`js/retouren.js:81-84`) hat `p1` bereits auf `'verfuegbar'`/`'beschadigt'` gesetzt und pusht das auf den Server; die Retoure wird gelöscht und die Nummer `RT-2026-007` ist auf dem Server verbrannt (Lücke im Nummernkreis).
   - Der Hinweis (`js/server-store.js:261-263`) erscheint nur als flüchtiger Toast; läuft der Sync im Hintergrund oder auf einer anderen Seite, merkt der Nutzer den Verlust möglicherweise nicht.

**Schwere:** Hoch (stiller Datenverlust bei Offline-Buchung in geschlossener Periode; inkonsistenter Lagerstatus auf Server und Client).

**Kleinster Fix:**
1. In `js/server-store.js:233`: Zwischen Doppelverkauf/Erstattungsgrenze und Periodensperre unterscheiden (oder abgelehnte Offline-Neuanlagen nicht kommentarlos löschen, sondern in eine sichtbare Fehler-/Konfliktliste bzw. als Entwurf verschieben).
2. Wenn ein Verkauf abgelehnt und entfernt wird, prüfen, ob die verknüpften `purchaseIds` auf dem Server noch keinen anderen aktiven Verkauf haben, und deren Status ggf. wieder auf `'verfuegbar'` zurücksetzen (oder `purchases`-Änderungen erst serverseitig ableiten).
3. Persistente Benachrichtigung (Badge/Banner) statt nur flüchtigem Toast, solange ungelöste Ablehnungen vorliegen.

**Passender Test für `test/`:** In `test/test-server-r7-verkauf-retouren.js`: `saveSale` auf `p1` + anschließende Server-Ablehnung `gesperrt` für `s2` simulieren und prüfen, dass `p1.status` nicht dauerhaft auf `'verkauft'` hängen bleibt und der Nutzer einen persistenten Hinweis sieht.

---

## Fund 3 (Mittel): Erstattungsgrenze prüft bei Rechnungsverkäufen nur `storniert`, nicht `gegengebucht`

**Ablauf Schritt für Schritt:**
1. `supabase/migrations/20261204000001_r7_verkauf_retouren.sql:88-93`: `r7_verkauf_aktiv(p_data)` definiert einen Verkauf als aktiv, wenn `storniert`, `gegengebucht` und `_gegenbuchungZu` leer/false sind.
2. `supabase/migrations/20261204000001_r7_verkauf_retouren.sql:168-174`: Bei der Erstattungsgrenze für Rechnungsverkäufe (`v_rech <> ''`) filtert die Abfrage nur mit `coalesce(s.data->>'storniert', '') in ('', 'false')`.
3. Enthält dieselbe Rechnung einen `gegengebucht`-Zahlungsverkauf oder eine negative Gegenbuchung (`_gegenbuchungZu`), wird deren Betrag in `v_brutto` mitgezählt bzw. abgezogen.

**Schwere:** Mittel (verfälscht `v_brutto`, falls eine Rechnungsteilzahlung gegengebucht wurde).

**Kleinster Fix:** In `supabase/migrations/20261204000001_r7_verkauf_retouren.sql:174` statt `coalesce(s.data->>'storniert', '') in ('', 'false')` einheitlich `r7_verkauf_aktiv(s.data)` verwenden.

**Passender Test für `test/`:** Statische Prüfung in `test/test-server-r7-verkauf-retouren.js` (und DB-Testfall im Preview-Branch): Rechnungsverkauf mit Gegenbuchung darf `v_brutto` nicht verändern.

---

## Fund 4 (Mittel): `schreibeGeordnet` in `api/data.js` lehnt Offline-Kette „Verkauf → Retoure → Wiederverkauf“ im selben Batch ab

**Ablauf Schritt für Schritt:**
1. Ein Nutzer erfasst offline (oder vor einem gemeinsamen Sync) erst Verkauf `s1` für `p1`, dann Retoure `rt1` für `s1` (`ware: 'zurueck'`), dann Wiederverkauf `s2` für `p1`.
2. `api/data.js:136-150` (`schreibeGeordnet`) sortiert alle aktiven Verkäufe (`s1`, `s2`) in **Stufe 2** und `rt1` (da `s1` in `verkaeufe` steht) in **Stufe 3**.
3. Beim Push läuft Stufe 2 (`s1` und `s2`) **vor** Stufe 3 (`rt1`). Wenn `s1` vor `s2` geschrieben wird, lehnt der Trigger `s2` mit `'Artikel ist bereits verkauft'` ab, obwohl `rt1` im selben Batch `p1` wieder freigegeben hätte.
4. Zusätzlich prüft `aktiv(op)` (`api/data.js:138`) nicht `_gegenbuchungZu` (harmlos im Trigger, landet aber unnötig in Stufe 2 statt Stufe 0).

**Schwere:** Mittel (tritt auf, wenn Verkauf, Retoure und Wiederverkauf desselben Artikels in einem Push-Paket landen).

**Kleinster Fix:** In `schreibeGeordnet` für `sales`/`retouren`, die denselben Artikel bzw. dieselbe `saleId` berühren, die tatsächliche zeitliche Reihenfolge (`createdAt` / `ord__sales`) respektieren oder Stufe 2/3 bei Abhängigkeitsketten seriell nach `createdAt` abarbeiten.

**Passender Test für `test/`:** In `test/test-server-r7-verkauf-retouren.js`: Batch mit `[s1 (p1), rt1 (saleId: s1, ware: 'zurueck'), s2 (p1)]` an `api/data.js` senden und Reihenfolge `s1 → rt1 → s2` prüfen.

---

## Fund 5 (Niedrig): Löschen/Ändern einer Retoure prüft keinen nachfolgenden Verkauf nach

**Ablauf Schritt für Schritt:**
1. `p1` wird verkauft (`s1`), per Retoure `rt1` zurückgenommen und erneut verkauft (`s2`).
2. Wird `rt1` anschließend in einer offenen Periode gelöscht (`geloescht = true`) oder auf `ware = 'keine'` geändert, bricht `r7_verkauf_pruefen` (`supabase/migrations/20261204000001_r7_verkauf_retouren.sql:109, 150-182`) früh ab bzw. prüft nur die Erstattungsgrenze.
3. Ergebnis: `s1` und `s2` stehen beide aktiv für `p1` in `records`, ohne dass eine wirksame Retoure dazwischenliegt.

**Schwere:** Niedrig (im Browser nimmt `Retouren.loesche` die Lagerbewegung ohnehin nur zurück, wenn `p1` noch nicht weiterverkauft wurde; per direktem API-Aufruf oder Zwei-Geräte-Konflikt wäre es möglich).

**Kleinster Fix:** Im Trigger bei `UPDATE` oder `geloescht = true` einer Retoure mit `ware in ('zurueck', 'defekt')` prüfen, ob ein anderer aktiver Verkauf für dieselben `artikelIds` existiert (außerhalb des eigenen `saleId`).

**Passender Test für `test/`:** DB-Testfall: `s1 → rt1 → s2`, danach `DELETE`/`geloescht=true` auf `rt1` muss `SR001` liefern.

---

## Geprüfte Punkte ohne Befund (soweit statisch prüfbar)

- **Umgehung durch Update statt Insert (`sales`):** `supabase/migrations/20261204000001_r7_verkauf_retouren.sql:116-120` speichert `v_alt` nur, wenn `not old.geloescht and r7_verkauf_aktiv(old.data)`. Reaktivieren eines gelöschten/stornierten Verkaufs oder Hinzufügen eines neuen Artikels prüft `v_pid` vollständig.
- **Umgehung durch zwei gleichzeitige Transaktionen:** `datensatz_schreiben` (`supabase/migrations/20261022000002_server_datenmodell.sql:506`) sperrt zu Beginn die Zeile in `companies` (`update companies set change_seq = change_seq + 1`), sodass parallele Schreibvorgänge derselben Firma serialisiert werden.
- **Erlaubte Vorgänge:** Teilretoure (`modell = '2'` prüft `artikelIds ? v_pid`, Zeile 141), mehrere Retouren zu einem Verkauf (Summe `v_bisher` in Zeile 176-178, Toleranz `+ 0.005` in Zeile 180), Wiederverkauf nach Retoure (`not exists` in Zeile 135-142) und Altdaten-Umzug (`not c.server_fuehrt` in Zeile 110) sind korrekt berücksichtigt.

## Ohne Datenbank nicht prüfbar

- Echtes Laufzeitverhalten von `r7_verkauf_pruefen` in Postgres (inkl. `sqlstate 'SR001'`-Abfang in `datensatz_schreiben`, `jsonb ? text`-Operator, Performance ohne speziellen Index auf `r.data->'purchaseIds'`).
- Parallelverhalten von `retoure_nummer_vergeben` (`pg_advisory_xact_lock` + `for update`) unter echter Last.

## Offene Entscheidungen (Fragen an den User)

1. **Verhalten bei Offline-Ablehnung (`js/server-store.js:233`):** Soll ein offline angelegter Verkauf/eine Retoure bei Ablehnung durch den Server (`gesperrt`, z. B. geschlossene Periode oder Doppelverkauf) wirklich automatisch lokal gelöscht werden, oder soll er als Konflikt/Entwurf zur manuellen Korrektur stehen bleiben und der verknüpfte Lagerartikel zurückgesetzt werden?
2. **Shopify-Import (`js/shopify-import.js:74`):** Soll die asynchrone Server-Nummernvergabe für Retouren dort schon jetzt in PR #94 nachgezogen werden oder erst mit R10?
