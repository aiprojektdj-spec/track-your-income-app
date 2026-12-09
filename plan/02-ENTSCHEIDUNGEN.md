# Bewusst so — und warum

**Stand: 2026-09-09.** Einstieg: [`00-STAND.md`](00-STAND.md)

Diese Datei existiert, damit dieselben Dinge nicht bei jedem Audit erneut als Fund gemeldet
werden. Alles hier ist **geprüft und bewusst so entschieden**. Wer einen dieser Punkte trotzdem
ändern will, sollte vorher die Begründung entkräften können.

> **Zwei Lesehinweise, aus der Sanierung am 2026-09-09 gelernt:**
>
> 1. **Die Zeilenverweise driften.** Sechs davon zeigten am 2026-09-09 ins Leere oder auf den
>    falschen Block; sie sind korrigiert, veralten aber beim nächsten Eingriff wieder. Im Zweifel
>    nach dem Bezeichner greppen, nicht der Zeilennummer glauben — und diese Datei ist wie jede
>    Plandatei **kein Ersatz für den Blick in den Code** (Regel 3 der [`../CLAUDE.md`](../CLAUDE.md)).
> 2. **Eine Entscheidung, die gebaut wurde, gehört umgeschrieben, nicht nur ergänzt.** OCR stand
>    hier dreimal, in drei Zuständen, und las sich in der jüngsten Fassung als offener Auftrag —
>    obwohl das Feature seit dem 2026-08-27 fertig ausgeliefert ist. Überholte Fassungen gehören
>    in den `<details>`-Block, nicht in den laufenden Text.

---

> **BACKUP-MERKER UND LÖSCHUNG IN SUPABASE — entschieden vom User am 2026-12-02.**
> Stand 2026-12-03: a), b), d) gebaut auf `claude/loeschung-supabase` (nur Node-Tests, nicht gegen
> echte DB). c) entschieden als Variante A und gebaut: Personendaten, Notizen, Tags weg; Zahlungen
> behalten ID, Betraege, Datum, Waehrung (Frist rechtlich ungeprueft). Export fuer Gekuendigte (2026-12-03, "A: JSON plus CSV"):
> `js/export-nachlauf.js`. C4/C6 **nicht gebaut**.
>
> - **C4/C6:** `Store.exportAll()` bleibt bei der aktiven Firma und wird so beschriftet.
>   `last_backup_date`, `_fs_backup_last`, `_fs_backup_last_file` werden **pro Firma** geführt,
>   `cookies.html` wird mitgezogen.
> - **a)** `audit_log` bei Kontolöschung: `alt`, `neu`, `details` leeren, Hash-Kette behalten
>   (braucht eine eng begrenzte Trigger-Ausnahme; `user_id` bleibt).
> - **b)** Gesperrte `records`: nach 30 Tagen hart löschen, Trigger-Ausnahme nur für den Cron.
>   Die Vorwarnmail fordert zum Export auf.
> - **c)** `admin_members`: Personendaten mit der 30-Tage-Löschung entfernen. Zahlungsdaten nur
>   behalten, soweit der Betreiber sie selbst steuerlich aufbewahren muss — **rechtlich prüfen**.
>   Nachtrag 2026-12-03: Für Mitglieder ohne Cloud- und Serverdaten (nur Admin-Spiegel) gilt keine
>   Massen-Schwelle, sie hätte die Vormerkung dauerhaft blockiert. Es bleiben die 30 Tage Frist,
>   der Abbruch bei Whop-Fehlern und die Schwelle für Nutzer mit Daten.
> - **d)** Gekündigte Nutzer dürfen in der 30-Tage-Frist `pull`/`changes` **nur lesend** nutzen.

---

> **LÖSCHFRIST NACH VERTRAGSENDE: 30 TAGE — entschieden vom User am 2026-10-26.**
>
> Serverseitig gespeicherte Daten eines Nutzers werden 30 Tage nach Ende des Abos gelöscht
> (Alternative 6 Monate verworfen: datensparsamer, Nutzer müssen in der Frist exportieren).
> **Noch nicht gebaut:** Heute löscht nichts automatisch nach Kündigung (kein Whop-Ereignis
> verdrahtet, kein Cron). Die Zusage gehört deshalb erst dann in AGB §7 und DSE Ziffer 8, wenn die
> Löschung läuft — spätestens mit dem Klartext-Umzug. Textentwurf: `plan/rechtsaudit-2026-10-24.md`, B4.
> Offen für den Bau: Was zählt als „Ende“ (Whop `went_invalid` bzw. Periodenende), Vorwarnung per
> E-Mail vor der Löschung, Ausnahme GoBD-Prüfliste (bleibt bis Fristablauf, DSE 6.1).

---

> **LOCAL-FIRST AUFGEGEBEN — entschieden vom User am 2026-10-21.**
>
> Stackr wird serverführend mit **lesbaren** Daten (Supabase), wie sevDesk oder lexoffice.
> Gründe des Users: Integrationen (Shopify, Bank, ELSTER), mehrere Geräte ohne Schlüssel-Ärger,
> Handy-Widget, Steuerberater-Zugang. Die Alternative „Server führt, weiter E2E“ wurde abgewogen
> und verworfen, weil sie keinen der vier Gründe vollständig erfüllt. Shopify kommt direkt als
> OAuth-App (Weg b); der Weg über vom Kunden angelegte Zugangsdaten (Weg a) entfällt.
>
> Jeder Abschnitt unten, der mit Local-First oder E2E begründet ist, steht damit unter Vorbehalt
> und wird beim Umbau einzeln umgeschrieben, nicht pauschal gestrichen. Reihenfolge und Folgen
> (AVV Supabase, Datenschutzerklärung, Verfahrensdokumentation, Art. 32 DSGVO, Migration mit
> Einwilligung, Landing-Aussagen zu „Daten bei dir“/E2E) werden im Umbauplan festgelegt.

## Architektur

### Das Whop-Gate ist per Browser-Konsole umgehbar — und das bleibt so

`App._continueAfterAuth()` ist eine öffentliche Methode; zwei Zeilen in der Konsole schalten die
Oberfläche frei. Zusätzlich ist die ganze App eine statische Seite, die man herunterladen und
lokal öffnen kann.

**Warum nicht fixen:** Bei einer Local-First-App liegt die gesamte Rechenlogik beim Client. Das
ist prinzipiell nicht dicht zu bekommen, und jede Stunde, die man in Client-Gate-Härtung steckt,
ist verschwendet. Was serverseitig hängt — Cloud-Sync, Blob-Upload, StB-Freigaben — ist korrekt
gegated und bleibt dem Bypasser verschlossen. **Die richtige Antwort ist Wertverlagerung nach
hinten, nicht mehr Gate.**

### Kein Delta-Sync für Cloud-Sync

Der komplette Blob wird bei jeder Änderung übertragen.

**Warum nicht fixen:** CAS (optimistische Nebenläufigkeit über Versionsvergleich) und der
Merge-Algorithmus sind korrekt und getestet. Ein Delta-Verfahren würde beides erheblich
verkomplizieren und genau dort Fehler einführen, wo heute keine sind — bei der Datenintegrität.
~~**Stattdessen:** Ver-/Entschlüsselung in einen Web Worker (F6 in
[`01-AUFGABEN.md`](01-AUFGABEN.md)), damit die UI nicht einfriert.~~ **F6 ist erledigt seit
2026-08-21** — Krypto-Worker und Sync-Rückmeldung (`617bfc3`, Aufgaben 1.1 und 1.2). Der Verzicht
auf Delta-Sync bleibt davon unberührt.

### Kein Build-System — vorerst

Kein Bundler, keine Minification, kein Tree-Shaking. `package.json` existiert nur für die
Serverless-Funktionen und sagt es selbst: „Kein Build-Schritt für die statische Seite."

**Warum:** Drei Dinge, die kein Cloud-Wettbewerber bieten kann — der ausgelieferte Code **ist**
der geschriebene (bei einem Produkt, das mit „deine Daten verlassen dein Gerät nicht" wirbt,
kann das jeder nachprüfen); praktisch keine Lieferketten-Fläche (**eine** Produktiv-Abhängigkeit
statt hunderter transitiver Pakete); keine Build-Fäulnis.

**Wechselpunkt, falls doch — entschieden 2026-09-12:** wenn das beim **Erstaufruf von `app.html`
eager geladene JavaScript** deutlich über die heutigen **2 767 160 Bytes in 65 Dateien**
(2,64 MiB) wächst. Im Browser nachmessen, nicht auf der Platte — der Befehl gibt direkt die
Zahl aus, die man mit der Schwelle vergleicht:

```js
performance.getEntriesByType('resource')
  .filter(r => new URL(r.name).pathname.endsWith('.js'))
  .filter(r => !/tesseract|apexcharts|chart\.min|xlsx/i.test(r.name))
  .reduce((n, r) => n + r.decodedBodySize, 0)
```

Gegenprobe von der Platte, wenn kein Browser zur Hand ist. Sie zählt dieselben Dateien, liest
aber den **Arbeitsbaum** — Abweichungen im Kilobyte-Bereich sind uncommittete Änderungen anderer
Sessions, keine Messfehler:

```bash
grep -o '<script[^>]*src="[^"]*"' app.html | sed 's/.*src="//;s/"//;s/?.*//;s|^/||' | xargs wc -c | tail -1
```

> ⚠️ **Das `.pathname` im ersten Filter ist nicht kosmetisch.** Ein `r.name.endsWith('.js')`
> übersieht jede Datei mit Cache-Bust-Query — konkret `js/app.js?v=2` (209 659 B, die **größte
> Datei der App**) und `js/user-plan.js?v=3`. Das sind 63 Dateien / 2,43 MiB statt 65 / 2,64 MiB,
> also **8 % zu wenig, und ausgerechnet der dickste Brocken fehlt**. Am 2026-09-12 stand genau
> dieser Filter hier und hat die Schwelle zu niedrig angesetzt; nachgemessen und korrigiert
> am selben Tag.

**Nicht mitgezählt wird, was erst bei Bedarf kommt:** Tesseract (7 970 224 B ≈ 7,6 MiB),
SheetJS (951 904 B), ApexCharts (539 664 B) und Chart.js (205 399 B). Genau diese Unterscheidung
konnte die alte Schwelle nicht treffen.

<details>
<summary>Warum die alte ~1,8-MB-Schwelle ersetzt wurde (2026-09-10 gerissen, 2026-09-12 entschieden)</summary>

Hier stand: „wenn der Anwendungscode deutlich über die jetzigen ~1,8 MB wächst **oder** die zwei
parallel laufenden Chart-Bibliotheken (~800 KB) grundsätzlich angegangen werden."

**Beide Hälften des Satzes waren unbrauchbar geworden — jede auf ihre Weise.**

**Die Zahl war gerissen, ohne dass es jemanden erreicht hat.** Gemessen am 2026-09-10: 2,33 MB
in `js/` ohne Vendor (+29 %), 2,96 MB mit den Sub-Apps (+65 %). Der Befund kam aus einer
Doku-Drift-Prüfung, nicht daher, dass jemand etwas gemerkt hätte.

**Und sie maß das Falsche.** Die drei Gründe oben hängen an keiner Stelle an der Dateigröße —
der ausgelieferte Code *ist* der geschriebene, ob er 1,8 oder 3 MB wiegt. Vor allem aber wog
sie Code, der **nie geladen wird**: Die knapp 8 MB Tesseract-WASM (`js/vendor/tesseract*`,
gemessen 7 970 224 B) liegen auf der Platte und kommen erst, wenn jemand einen Beleg scannt.

**Deshalb ersetzt statt gestrichen.** Die Byte-Zahl war ein Stellvertreter für die eigentliche
Frage — *wann tut die fehlende Optimierung dem Nutzer weh* —, und die Antwort darauf ist eine
bessere Kennzahl, nicht gar keine. Ohne jede Schwelle fiele die Frage künftig einfach weg.

**Die zweite Hälfte ist ersatzlos entfallen, weil sie schlicht nicht mehr stimmt.** Die zwei
Chart-Bibliotheken laufen **nicht** parallel: Beide werden längst lazy geladen — ApexCharts über
`_ensureApexCharts()` ([`js/dashboard.js:11`](../js/dashboard.js), ebenso
`eigenbelege/js/app.js`), Chart.js über `_ensureChartJs()`
([`js/statistiken.js:300`](../js/statistiken.js)); [`app.html:256`](../app.html) hält
ausdrücklich fest, dass es nicht mehr eager geladen wird. Im Browser gegengeprüft: nach dem
Erstaufruf sind `ApexCharts` und `Chart` beide `undefined`. **Die 800 KB liegen in keinem
Ladepfad.** Dass zwei Diagramm-APIs dieselbe Aufgabe erledigen, bleibt ein Wartungsthema — als
Ladezeit-Argument taugt es nicht, und als Auslöser für ein Build-System schon gar nicht.

**Der eigentliche Hebel liegt gar nicht im Code.** Messung vom 2026-09-12, Erstaufruf `app.html`
auf frischem Port: 73 Requests, 3 659 474 B (3,49 MiB) dekomprimiert. Größter Einzelposten ist
die Tabler-Symbolschrift mit **457 384 B plus 208 958 B CSS = 666 342 B (651 KiB) allein für
Symbole** — mehr als beide Chart-Bibliotheken zusammen. Wer hier Ladezeit sucht, fängt dort an,
nicht beim Bundling.

*(Einheiten in diesem Abschnitt durchgehend binär — MiB/KiB, also 1024er-Schritte. Derselbe
Wert in Dezimal-MB gelesen klingt um 5 % größer und hat beim Gegenlesen schon einmal wie eine
Abweichung ausgesehen, wo keine war.)*

*(Die Zeitwerte derselben Messung — DOMContentLoaded 225 ms — taugen nur als Nulllinie:
localhost, ohne Kompression und ohne Netzlatenz. Eine Aussage über echte Nutzer bräuchte eine
Messung in Produktion.)*

</details>

### Rate-Limits fallen bei Redis-Ausfall offen

Alle fünf Endpunkte mit Rate-Limit behandeln Redis-Fehler als nicht-blockierend (`sync.js`,
`blob-upload.js`, `whop-token.js`, `whop-access.js`, `whop-refresh.js` — `blob-cleanup.js` hat
keines).

**Warum:** Ein zahlender Kunde darf nicht an einem Redis-Ausfall scheitern. Fail-open ist hier
die richtige Entscheidung. ~~**Einzige Empfehlung:** Die `console.error`-Zeilen sollten einen
Alert auslösen statt nur im Log zu versanden.~~ **Erledigt 2026-08-16:** `api/_alert.js` meldet
jeden offenen Deckel an `ALERT_WEBHOOK_URL` (Slack- und Make.com-kompatibel), entprellt auf eine
Meldung je Ereignis und 5 Minuten. **20 Stellen in sechs Endpunkten** (Stand 2026-09-14,
`grep -rn "alertOps('" api/*.js | wc -l`), inklusive des Blob-Byte-Budgets, das dieselbe
Fail-open-Eigenschaft hat. *Die Zahl wächst mit jedem neuen Deckel — sie stand am 2026-08-16 bei
neun und am 2026-09-10 bei 19. Deshalb der Befehl daneben: nachzählen dauert zwei Sekunden,
und die Zahl hier ist im Zweifel älter als der Code.*

**Nachtrag 2026-09-10 — zweites Ziel, damit die Meldung nicht am fehlenden Webhook hängt:**
`api/_alert.js` legt dieselbe Nutzlast zusätzlich als JSON unter `stackr/alerts/` im
Blob-Speicher ab. Bewusst Blob und **nicht Redis**: Blob ist ein anderes System und überlebt
genau den Ausfall, der gemeldet werden soll — dasselbe Argument, an dem der Dead-Man-Switch
scheitert. `BLOB_READ_WRITE_TOKEN` ist in Produktion ohnehin gesetzt, das Ziel ist also ohne
Zutun aktiv; `api/blob-cleanup.js` räumt dort nach 30 Tagen auf. Nur wenn **beide** Ziele
fehlen, bleibt es wie früher beim reinen `console.error`. Belegt durch `test/test-alert-ops.js`
(23/23) und einen echten Schreib-Lese-Lösch-Durchstich gegen den produktiven Blob-Store.

**Erledigt 2026-09-13: `ALERT_WEBHOOK_URL` ist gesetzt** (Production und Preview) und das
Make-Szenario `stackr-ops-alert` ist aktiv — Webhook → Mail, zwei Testläufe mit Success.
Dabei fiel auf, dass Make `application/json` **ohne** `charset` als Latin-1 dekodiert; der
Gedankenstrich aus jedem `text`-Feld kam zerstört an. `api/_alert.js` schickt den Parameter
jetzt mit, `test/test-alert-ops.js` B6 hält das fest. Stand und der eine noch fehlende
Beweis: [`offen-alert-webhook.md`](offen-alert-webhook.md).

### Kein Mehrbenutzer-/Teamzugang

Die Gerätesperre bindet lokale Daten fest an **eine** Whop-User-ID. Der StB-Read-only-Grant ist
die einzige Freigabe.

**Warum:** Passt zur Zielgruppe Solo-Selbstständige. ~~Sollte im Marketing aber nicht
verschwiegen werden.~~ **Erledigt 2026-08-16:** FAQ-Eintrag „Können mehrere Personen mit
demselben Konto arbeiten?" in `index.html` — benennt das Nein, den StB-Lesezugang als Ausnahme
und die GbR-Gewinnverteilung, und sagt ausdrücklich, wann Stackr das falsche Werkzeug ist.
**Nachgezogen am 2026-09-09:** `landing-v2.html` hat den inhaltsgleichen Eintrag jetzt auch — die
Datei war beim ersten Anlauf von einer parallelen Session gehalten. Beide Landings sind über
[`vercel.json`](../vercel.json) ausgeliefert; wenn eine von beiden eine Aussage über den
Funktionsumfang bekommt, gehört sie in **beide**, sonst laufen sie auseinander.

---

## Automatisierung, die einen Server mit Klartextzugriff bräuchte

> **AUFGEHOBEN für zwei der vier Lücken — entschieden am 2026-09-21.**
>
> Anlass war das *Anforderungsprofil Buchhaltung* (Prüfprotokoll für Einzelunternehmen), das der
> User beigebracht hat: **ELSTER-Schnittstelle** und **Live-Bankanbindung** stehen dort als
> PFLICHT, und der User hat entschieden, dass Stackr alle Punkte erfüllen muss — die
> Local-First-Zusage wird für diese beiden Funktionen **aufgegeben**.
>
> Der Einwand unten ist damit abgewogen und entschieden. **Er gehört nicht erneut vorgetragen.**
> Was bleibt, ist das Abräumen der Folgen (FAQ-Eintrag, Datenschutztext, AGB,
> Verfahrensdokumentation, Art. 30 / Art. 28 / Art. 35 DSGVO) — vollständig aufgeführt in
> [`pruefliste-buchhaltung-2026-09-21.md`](pruefliste-buchhaltung-2026-09-21.md), dort auch der
> Bauplan und die entscheidende technische Frage, wo das ELSTER-Zertifikat des Nutzers liegt.
>
> **Unverändert gültig bleiben** die beiden anderen Zeilen der Tabelle: automatischer
> Mahnungsversand und lesende REST-API. Über die ist nicht neu entschieden worden.

Diese vier Lücken haben **dieselbe Ursache** und sind keine Versäumnisse, sondern die Kehrseite
der Local-First-Entscheidung. Sie gehören so kommuniziert — nicht als Rückstand.

| Lücke | Warum blockiert |
|---|---|
| **ELSTER-Direktübermittlung** | ERiC ist eine native Bibliothek und muss serverseitig laufen. Dieser Server sähe die Umsatzsteuerdaten im Klartext |
| **PSD2-Bankanbindung** | Braucht einen lizenzierten Kontoinformationsdienst — serverseitig, mit Sicht auf Klartext-Umsätze |
| **Automatischer Mahnungsversand** | Setzt einen Server voraus, der Rechnungsinhalte kennt |
| **Lesende REST-API** | Die Daten liegen im Browser des Nutzers, nicht auf einem Server |

**Empfehlung für ELSTER:** nicht bauen, sondern zur Haltung machen — *„Deine Steuerdaten
verlassen dein Gerät nie, auch nicht für die Übermittlung"* — plus eine Schritt-für-Schritt-
Anleitung nach dem CSV-Export. Kostet fast nichts und macht aus der Lücke ein Argument.
**Die Anleitung ist gebaut** ([`js/euer.js:1083`](../js/euer.js)): Modal mit drei Schritten statt eines Toasts,
inklusive Hinweis, dass Z64 eine Sammelzeile ist. ~~Offen bleibt nur der Marketing-Teil.~~

**Erledigt am 2026-09-09 — der Marketing-Teil steht:** FAQ-Eintrag „Kann Stackr direkt an ELSTER
übermitteln?" in `index.html` **und** `landing-v2.html`. Er beginnt mit „Nein, und das ist
Absicht", nennt den Grund (ein Server, der die Steuerdaten im Klartext sähe) und endet auf der
Zusage. Die Kennzahlen-Aufzählung ist bewusst **nicht** drin — sie war der technischste Teil des
Entwurfs und sagt einem Interessenten nichts.

**Warum der Eintrag überhaupt sein muss:** sevDesk und lexoffice werben mit der
Direktübermittlung. Wer vergleicht, sucht danach — und findet ohne den Eintrag *nichts*, was
schlechter ist als ein begründetes Nein. Vorher kam „ELSTER" auf der Landing überhaupt nicht vor,
obwohl die App die Kennzahlen fertig ausrechnet.

**Belegbarkeit vor dem Formulieren geprüft** (§5 UWG, und diese Zielgruppe prüft): die
ELSTER-Kennzahlen stehen in [`js/ustvoranmeldung.js`](../js/ustvoranmeldung.js), die Zeilen der
Anlage EÜR und der CSV-Export in [`js/euer.js`](../js/euer.js), die dreischrittige Anleitung im
Modal ebenda. Kein Satz des Eintrags geht über das hinaus, was die App tut.

**Preisrecherche zu den vier Lücken:** [`server-kosten-psd2-2026-08-16.md`](server-kosten-psd2-2026-08-16.md)
— Kernbefund: der Server ist nicht das Kostenproblem (er läuft längst), und die einzige
kostenlose PSD2-Abkürzung (Nordigen/GoCardless) nimmt seit 2025 keine Neukunden mehr auf. Ein
Aggregator kostet 3–4 € je Kunde und Monat, also **24–32 % vom Nettoerlös** — bei Anbietern mit
Sockelbetrag 500–2.000 € im Monat ab Tag 1. Der vorhandene CAMT.053-/MT940-Import
(`js/bank-import.js`) deckt denselben Bedarf zum Preis eines Klicks im Online-Banking.

**Die eine Ausnahme:** **OCR** ließ sich als **Browser-OCR** bauen, ohne die Zusage zu brechen —
und **ist seit dem 2026-08-27 gebaut**, siehe „OCR ist gebaut" weiter unten. Von den fünf Lücken
in diesem Abschnitt ist damit die einzige geschlossen, die sich ohne Server schließen ließ. Die
vier in der Tabelle bleiben, was sie sind: die Kehrseite der Local-First-Entscheidung.

---

## Produkt und Preis

### Ein Preis, keine Staffel — entschieden 2026-08-21

15 €/Monat für alle, unabhängig von Nutzungsintensität und Firmenanzahl.

**Warum:** „Keine Tarif-Treppe" ist auf der Landingpage bereits ein Verkaufsargument und die
Spitze gegen Lexware, das die E-Rechnung erst im 32,90-€-Tarif freischaltet. Eine eigene Staffel
würde genau dieses Argument entwerten.

Falls das je aufgemacht wird: **nach Firmenanzahl staffeln, nie nach Features.** Ein Pflichtthema
wie die E-Rechnung hinter einen höheren Tarif zu legen, ist der Fehler, den Stackr dem
Wettbewerb vorhält.

~~**Offen und davon unberührt:** das Steuerberater-Modell. Der StB-Zugang ist gebaut und
kostenlos, eine Kanzlei mit 40 Mandanten zahlt nichts. Wenn das angegangen wird, dann zusammen
mit dem Grant-Deckel (R4) — erst das Leck schließen, dann Preis verlangen.~~ **Beides ist
seither entschieden:** Der Grant-Deckel (R4) ist gebaut, und der StB-Zugang bleibt bewusst
kostenlos — er ist ein Vertriebskanal, kein entgangener Umsatz. Siehe „Steuerberater-Zugang
bleibt kostenlos — entschieden 2026-08-23". **An dieser Stelle ist nichts mehr offen.**

### Zielgruppe: die EÜR-Rechtsformen stehen vorn — entschieden 2026-08-21

Beworben werden **Einzelunternehmen, Freiberufler, GbR und eGbR**. Die Bilanz-Formen (OHG, KG,
GmbH, UG, GmbH & Co. KG) sind in `js/rechtsform.js` vollständig hinterlegt und werden auf der
Seite genannt, aber nicht in den Vordergrund gestellt — die Bilanz-Tiefe ist nicht auditiert.

„Reseller" ist **keine Rechtsform**, sondern ein Anwendungsfall; die Stärke dort liegt im
Lager-Modul und trifft quer durch alle Formen. Die drei Personas auf der Landing
(Freelancer/GbR/Reseller) bleiben deshalb bestehen.

**Zeiterfassung wird nicht gebaut** — eigenes Produktfeld mit guten Speziallösungen, die Energie
gehört zu Reseller und GbR.

### Die Zahl ist 29 — und sie heißt „Bereiche", nicht „Module" (2026-08-21)

**Ersetzt die Festlegung auf 28 vom selben Tag.** Beide Zahlen sind am Code belegbar, der
Unterschied ist genau das Dashboard: `App.pages` registriert **29** Einträge, 28 davon ohne das
Dashboard. Der Betreiber hat sich für „alles zählen" entschieden — ein Dashboard ist unstrittig
ein *Bereich*, auch wenn man streiten kann, ob es ein *Modul* ist. Damit entfällt die
Definitionsfrage, und die Zahl ist direkt aus `App.pages` nachzählbar.

Der zweite Teil der Entscheidung ist der wichtigere: **das Wort wechselt von „Module" auf
„Bereiche".** Grund ist eine Verwechslung, die die 28er-Eintragung selbst schon notiert hatte:
die Akademie wirbt auf derselben Seite mit „9 Module, 31+ Lektionen" — das sind *Lernmodule*,
nicht Funktionsbereiche. Zwei verschiedene Dinge hießen gleich und standen zwei Bildschirme
auseinander. Jetzt heißt das eine „Bereiche", das andere bleibt „Module".

Zum Vergleich, alles am 2026-08-21 ausgezählt: 29 Einträge in `App.pages`, davon rund sechs an
die Rechtsform gebunden und für ein Einzelunternehmen unsichtbar (Körperschaftsteuer, Bilanz,
Lohnsteuer, Gewerbesteuer, GbR …) · 17 Sidebar-Menüpunkte · 6 Topnav-Oberbereiche ·
3 eigenständige Sub-Apps.

Die ursprüngliche Angabe „12 Module" war aus nichts ableitbar und hat die App unter Wert
verkauft. Umgesetzt an allen vier Stellen der Landingpage in `7635b2f`; im Browser gegengeprüft,
dass die einzige verbliebene Modulzahl die 9 der Akademie ist.

### OCR ist gebaut — Browser-OCR, und wird nicht beworben (2026-08-27)

**Fasst die drei früheren OCR-Eintragungen zusammen** (Zurückstellung 2026-08-16, „wird gebaut"
2026-08-23, Aufhebung der Zurückstellung 2026-08-27). Die ersten beiden stehen im
`<details>`-Block weiter unten; hier gilt nur noch dieser Absatz.

**Das Feature ist fertig und ausgeliefert** — Belegerkennung ausschließlich im Browser, wie
festgelegt. Am Code nachzählbar: [`js/beleg-ocr.js`](../js/beleg-ocr.js), Tesseract vollständig
lokal in `js/vendor/` (`tesseract.min.js`, Worker, zwei WASM-Kerne, `tessdata/deu.traineddata.gz`,
alle mit SHA-256 in `js/vendor/VERSIONS.md` und `-text binary` in `.gitattributes`), abgesichert
durch [`test/test-beleg-ocr.js`](../test/test-beleg-ocr.js) und
[`test/test-ocr-worker-csp.js`](../test/test-ocr-worker-csp.js). In
[`01-AUFGABEN.md`](01-AUFGABEN.md) ist es Aufgabe 1.0, erledigt am 2026-08-27.

**Keine Server-OCR, auch nicht als Fallback** — das bräche dieselbe Zusage, an der PSD2 und die
ELSTER-Direktübermittlung gescheitert sind. Das ist der Punkt, an dem Local-First vom
Zugeständnis zum Verkaufsargument wird: *Belegerkennung, bei der der Beleg dein Gerät nie
verlässt* kann kein Wettbewerber mit Server-OCR behaupten. Es ist zugleich **keine neue
Abhängigkeit** im Sinne von Regel 6 — nichts kommt aus `npm`, alles liegt versioniert im Repo.

**Die vorab erteilte CSP-Freigabe wurde nicht gebraucht — und ist damit erledigt, nicht offen.**
Hier stand, `'wasm-unsafe-eval'` dürfe auf `/app.html` und `/eigenbelege` gesetzt werden. Die
Umsetzung kam ohne aus; [`eigenbelege/index.html:9`](../eigenbelege/index.html) hält ausdrücklich
fest: „`'wasm-unsafe-eval'` ist NICHT noetig und wurde bewusst nicht gesetzt". **Eine stehende
Erlaubnis, die niemand einlöst, ist eine Einladung für die nächste Session** — deshalb gilt sie
als verbraucht: Wer sie doch braucht, holt sie neu ein. Hintergrund in Abschnitt 7 der
Spezifikation (beantwortet 2026-08-12).

**Die Betragserkennung bleibt in Beobachtung.** Die Rückfallregel steht auf sehr wenigen echten
Bons; drei Fehler daran sind gefunden und geschlossen, ein vierter Umbau wartet bewusst auf mehr
gemessene Belege — [`funde-betragsregel-2026-08-30.md`](funde-betragsregel-2026-08-30.md). Das
ist kein offener Fehler, sondern die Bedingung, unter der weitergebaut wird.

**OCR wird auf der Landingpage nicht beworben — entschieden 2026-08-27.**

Das Feature wird gebaut und ist in der App ganz normal benutzbar. Es taucht aber **nicht** auf
`index.html` auf: kein Feature-Punkt, kein Bullet in der Preisliste, kein FAQ-Eintrag, keine
Zeile in der Wettbewerbs-Vergleichstabelle, kein Wort im `<title>` oder in der Meta-Description.

Der Grund ist derselbe, aus dem der Lexware-Preis aus M1 herausgeflogen ist: **Auf der Seite
steht nur, was belegbar ist.** Wie zuverlässig Browser-OCR einen zerknitterten Tankbeleg oder
einen Thermobon liest, weiß bis zu echten Kundenbelegen niemand. Eine beworbene Belegerkennung,
die im Alltag danebengreift, ist teurer als gar keine — sie erzeugt Erwartung, Enttäuschung und
im Zweifel eine §5-UWG-Diskussion über eine Eigenschaft, die die Kaufentscheidung getragen hat.

**Wiederaufgreifen:** sobald an echten Belegen eine Trefferquote gemessen ist, die man
hinschreiben kann. Dann gehört die gemessene Zahl in die Aussage, nicht das Wort „automatisch".

*Nicht zu verwechseln mit der Zurückstellung vom 2026-08-16: Der Bau ist ausdrücklich freigegeben.
Zurückgehalten wird nur die Bewerbung.*

**Am 2026-09-09 gegengeprüft: `index.html` enthält kein einziges Vorkommen von „OCR",
„Belegerkennung" oder „Texterkennung".** Die Zurückhaltung wird eingehalten.

*Der Einwand aus der Zurückstellung bleibt der Vollständigkeit halber festgehalten — kein Kunde
hat die Belegerfassung bisher als Schmerz genannt, die Annahme stammt aus dem Wettbewerbsvergleich.
Der User hat das abgewogen und anders entschieden. Kein Grund, die Frage erneut aufzuwerfen.*

### Top-of-Funnel: die Demo wird ausgebaut, die Kartenpflicht bleibt — entschieden 2026-08-23

Seit der Local-Einstellung führt der einzige Weg über Landing → Checkout **mit Kartenpflicht**.
Drei Wege standen zur Wahl; gewählt ist der **Ausbau der bestehenden interaktiven Demo**
(`index.html`, Abschnitt `#demo` — Dashboard, Buchungen, EÜR, GoBD-Protokoll).

**Nicht gewählt und warum:**

- **Trial ohne Kartenpflicht** hätte die größte Conversion-Wirkung, verlangt aber eine
  Whop-Umkonfiguration und eine erneute Prüfung der **§356a-Widerrufsklausel** — die wartet
  ohnehin auf den Anwalt. Ein Widerrufsrecht, das nicht trägt, ist bei einem Trial-Modell der
  teuerste Fehler.
- **Read-only-Tier** wäre ein echter Free-Tier gegen den Wettbewerb, aber der größte Bauaufwand
  (Gate-Logik, Feature-Flags, Rechtstexte) — und kannibalisiert womöglich das Abo.

Die Demo ist der billigste Hebel: kein Eingriff ins Gate, keine Rechtstext-Änderung, kein
Missbrauchsrisiko. Sie existiert bereits und ist echt („kein Video und keine Animation").

**Umgesetzt am 2026-08-25** (`69361f1`, `b6be27c`, `cb95d40`) — Aufgabe 1.0b in
[`01-AUFGABEN.md`](01-AUFGABEN.md). *Die inhaltsgleiche Fassung vom 2026-08-16 steht im
`<details>`-Block; maßgeblich ist dieser Absatz.*

### Steuerberater-Zugang bleibt kostenlos — entschieden 2026-08-23

Der StB-Zugang wird **nicht bepreist**. Begründung: Steuerberater, die Stackr im Mandat sehen,
empfehlen es weiter — der Zugang ist ein Vertriebskanal, kein entgangener Umsatz.

**Wichtig, weil in älteren Notizen anders vermerkt:** Der Grant-Deckel aus **R4 ist bereits
gebaut**. `MAX_GRANTS` steht per Default auf 10 aktive Freigaben je Owner
([`api/sync.js:156`](../api/sync.js)) und wird in [`api/sync.js:508`](../api/sync.js) mit einem
`409 grant_limit` durchgesetzt, anhebbar über `SYNC_MAX_GRANTS` ohne Codeänderung. Ein Pro-Abo
kann also **nicht** unbegrenzt Gratiszugänge erzeugen. Die Kanzlei mit 40 Mandanten ist davon
unberührt: der Deckel zählt Freigaben **pro Owner**, nicht pro Kanzlei — 40 Mandanten sind
40 Owner mit je einer Freigabe.

*(Die Fassung vom 2026-08-16 im `<details>`-Block lässt die Preisfrage noch offen und will erst
die laufenden Freigaben zählen. Sie ist mit diesem Absatz beantwortet — maßgeblich ist dieser.)*

Damit ist an dieser Stelle **nichts zu bauen**.

---

<details>
<summary>Überholt: die Zurückstellung vom 2026-08-16</summary>

### OCR wird zurückgestellt — Auslöser sind Trustpilot-Bewertungen (2026-08-16)

**Korrigiert die Eintragung vom 2026-08-23, die OCR als „wird gebaut" nach Abschnitt 1 der
Aufgabenliste gesetzt hat.** OCR ist **kein offener Auftrag**.

**Warum:** Es ist das größte Einzelvorhaben im Backlog (mehrere Sitzungen, neue Abhängigkeit
Tesseract.js, CSP-Freigabe) und dafür das am schlechtesten belegte. Kein Kunde hat die
Belegerfassung bisher als Schmerz genannt — die Annahme stammt aus dem Wettbewerbsvergleich,
nicht aus Kundenkontakt.

**Auslöser zum Wiederaufgreifen: Es liegen Trustpilot-Bewertungen vor.** Dann gibt es echtes
Kundenfeedback, und die Frage lässt sich beantworten statt raten. Nennen mehrere Bewertungen die
Belegerfassung, wird gebaut — sonst nicht.

Die Spezifikation bleibt liegen ([`ocr-belegerkennung-2026-08-12.md`](ocr-belegerkennung-2026-08-12.md),
`9567630`) und verfällt nicht. Wenn gebaut wird, dann **ausschließlich als Browser-OCR** — der
Beleg verlässt das Gerät nie, keine Server-OCR, auch nicht als Fallback.

### Top-of-Funnel: die Demo wird ausgebaut, die Kartenpflicht bleibt (2026-08-16)

Von vier Wegen — Demo aufwerten, Trial ohne Kartenpflicht, Read-only-Tier, alles lassen —
gewinnt der erste.

**Warum nicht Trial ohne Karte:** Hängt an der §356a-Klausel im AGB, die noch auf die
Anwaltsprüfung wartet. Eine Widerrufsklausel, die nicht trägt, ist bei einem Trial-Modell der
teuerste Fehler — nicht vor der Freigabe anfassen.

**Warum kein Read-only-Tier:** Ein zweiter Berechtigungszustand, den jeder der 29 Bereiche kennen
muss. Bauaufwand in der Breite für eine unbelegte Annahme.

**Warum die Demo:** Sie existiert, ist echt (Dashboard, Buchungen, EÜR, GoBD-Protokoll) und
lässt Gate-Logik wie Rechtstexte unberührt. Ausbau statt Umbau.

> **Nebenbefund, der die Dringlichkeit dämpft:** Bei rund 100 Besuchern die Woche — eigene
> Aufrufe eingerechnet — ist die Engstelle eher der Zulauf als die Umwandlung. Eine perfekte
> Demo vor leerem Saal ändert wenig.

### Steuerberater-Zugang bleibt vorerst kostenlos — erst messen (2026-08-16)

Der Zugang ist gebaut, der Grant-Deckel aus R4 steht (`SYNC_MAX_GRANTS`, Default 10 in
[`api/sync.js:156`](../api/sync.js)). Das Leck ist zu, die Preisfrage bleibt offen.

**Vor jeder Preisentscheidung steht eine Zahl, die niemand hat:** Wie viele Freigaben laufen
überhaupt? Whop weiß das nicht, es steht in Upstash (`grantsby:<userId>`). Solange die Antwort
„eine Handvoll" lauten könnte, ist jedes Kanzlei-Preismodell eine Lösung ohne Problem.

**Nächster Schritt, wenn das angegangen wird:** Grants zählen, nicht Tarife entwerfen.


</details>
---

## Recht und Datenschutz

### Die §25a-Marge wird mit 19 % gerechnet — der ermäßigte Satz gilt dafür nie (2026-09-03)

Die fest verdrahteten 19 in [`js/euer.js:174`](../js/euer.js),
[`js/gbr-modul.js:88`](../js/gbr-modul.js) und an vier Stellen in
[`js/ustvoranmeldung.js`](../js/ustvoranmeldung.js) sind **kein Vereinfachungs-Provisorium,
sondern der Gesetzeswortlaut**:

> **§25a Abs. 5 Satz 1 UStG:** „Die Steuer ist mit dem allgemeinen Steuersatz nach § 12 Abs. 1 zu
> berechnen."

Der ermäßigte Satz von 7 % auf Kunstgegenstände und Sammlungsstücke, der seit dem 1.1.2025 wieder
gilt (§12 Abs. 2 Nr. 13 UStG, Anlage 2 Nr. 53/54), betrifft Lieferung, innergemeinschaftlichen
Erwerb und Einfuhr in der **Regelbesteuerung**. Auf die Differenz greift er nicht.

**Warum das hier steht:** Ein Audit hat den Punkt am 2026-08-16 als Fund gemeldet und dabei Abs. 5
**Satz 2** zitiert — der regelt Steuerbefreiungen, nicht den Steuersatz. Die daraus abgeleitete
Empfehlung, ein Satz-Feld am Artikel zu bauen, hätte 7/107 statt 19/119 abgeführt und damit eine
systematische **Unterzahlung** erzeugt. Der Fund war nicht bloß überflüssig, er war gefährlich.
Deshalb: **nicht erneut aufmachen.** Herleitung in
[`25a-ermaessigter-satz-recherche.md`](25a-ermaessigter-satz-recherche.md).

Ebenfalls entschieden: **kein Guard für §25a Abs. 7 Nr. 1 Buchst. c.** Der Ausschluss gilt nur
„in den Fällen des Absatzes 2" — einem Wahlrecht, das der Wiederverkäufer gegenüber dem Finanzamt
erklären muss und das Stackr nirgends kennt. Beim Ankauf von Privatpersonen nach Abs. 1 greift er
nicht. Wird die Abs.-2-Option je gebaut, gehört der Ausschluss zu ihr.

**Nachtrag 2026-09-04.** Derselbe falsche 7-%-Hinweis stand ein zweites Mal am Warenart-Feld der
Rechnungsposition ([`rechnungen/js/rechnung.js:329`](../rechnungen/js/rechnung.js)) — korrigiert.
Die **Pflichtangabe nach §14a Abs. 6 UStG ist auf der PDF-Rechnung korrekt umgesetzt** und damit
kein offener Punkt mehr.

**Nachtrag 2026-09-05 — E-Rechnung gefixt.** `taxCategoryFor()` in
[`rechnungen/js/xrechnung.js`](../rechnungen/js/xrechnung.js) wies §25a-Positionen als
„Steuerfreier Umsatz" aus und ließ die §14a-Abs.-6-Pflichtangabe in der XML ganz fehlen. Dabei kam
heraus, dass eine differenzbesteuerte Lieferung an einen EU-Kunden mit USt-IdNr als **steuerfreie
ig. Lieferung** (Kategorie `K`) gemeldet wurde — §25a Abs. 5 Satz 2 UStG nimmt genau diese
Befreiung ausdrücklich aus, das war eine **Unterzahlung**. Die Ausfuhr (`G`) bleibt dagegen
korrekt, weil dieselbe Norm sie nicht mit aufzählt. Abgesichert durch
[`test/test-25a-xrechnung.js`](../test/test-25a-xrechnung.js), 23 Checks, gegen den Stand vor dem
Fix gegengeprüft.

**Nachtrag 2026-09-05 — Pauschalmarge gebaut.** §25a Abs. 3 **Satz 3** UStG (nicht Satz 2, wie
diese Datei zuvor zitierte): 30 % des Verkaufspreises, wenn der Einkaufspreis eines
**Kunstgegenstands** (Anlage 2 Nr. 53) nicht ermittelbar oder unbedeutend ist. Sammlungsstücke und
Antiquitäten sind ausdrücklich nicht erfasst, die Warenart wird deshalb überall mitgeprüft. Die
30 % sind ein Bruttobetrag — Satz 4 hält die USt aus der Bemessungsgrundlage heraus, sie wird also
herausgerechnet und nicht aufgeschlagen. Details und die zwei Auslegungsentscheidungen
(Sammelverkauf, Ausschluss aus der Gesamtdifferenz) in der Recherche-Datei; abgesichert durch
[`test/test-25a-pauschalmarge.js`](../test/test-25a-pauschalmarge.js), 29 Checks.

**Weiterhin offen:** der XRechnung-Export läuft **ohne KoSIT-/Schematron-Validierung** — das sagt
der Export-Toast selbst, und die Kategorie-`E`-Zuordnung für §25a gehört vor produktivem Versand
durch den offiziellen Validator.

### Kein Reparaturlauf für „verkauft ohne Umsatz" — gemessen, nicht geschätzt (2026-09-05)

Fund 1.5 war real: die Rechnungsmaske markierte einen Lagerartikel schon beim Verknüpfen als
verkauft, und wer sie ohne Speichern verließ, ließ ihn so stehen — aus Bestand und Lagerwert
verschwunden, ohne dass ihm ein Umsatz gegenübersteht. Behoben in `69461b4` und `39df75a`
(vier Ausgänge: eigene Sub-Nav, `beforeunload`, Top-Nav, eingebettete Sidebar).

**Was bewusst *nicht* gebaut wird: ein Reparaturlauf, der beim Laden der Lager-Seite Artikel
sucht, die als verkauft markiert sind, aber weder von einem Verkauf noch von einer
Rechnungsposition referenziert werden — und sie automatisch zurücksetzt.**

Grund ist eine Zählung, keine Schätzung. Am 2026-09-05 über alle acht Firmen direkt aus der
IndexedDB (`oyi_maindata`, Schlüssel `<firmaId>__reselling_purchases` / `__reselling_sales` /
`__rechnungsbuch_dokumente`), Kriterium `status === 'verkauft'` und nicht storniert und weder
über `purchaseId`/`purchaseIds` noch über `lagerArtikelId` belegt:

| Firma | Artikel | hängend |
|---|---|---|
| Reck & Schwarz GbR | 139 | **0** |
| Demo | 202 | **0** |
| Secondlife Vintage (3×) + secondlife | 1 | **0** |
| ghhfk | 0 | **0** |
| Test | 7 | 3 (unsere eigenen Testartikel) |

**Null in jeder echten Firma**, auch in der GbR mit 139 Artikeln über Monate. Zwei Sessions haben
unabhängig voneinander gezählt und kamen Zahl für Zahl auf dasselbe.

Der Tausch wäre also: stille Selbstheilung in eine **GoBD-Buchhaltung** einbauen — Daten, die
sich beim Seitenaufruf von selbst ändern — gegen ein Problem, das in über hundert echten
Verkäufen nachweislich nie entstanden ist. Auch die mildere Variante, ein Hinweis-Dialog statt
einer Korrektur, wäre eine Warnung vor etwas, das nicht vorkommt.

**Wenn sich das ändern soll,** ist die Zählung die Bedingung, nicht das Bauchgefühl: erst wieder
messen, und nur bei Treffern in einer echten Firma neu entscheiden. Die Abfrage läuft auch bei
aktivem Whop-Gate — die Daten hängen am Origin, nicht an der Anmeldung.

### KoSIT-Validierung: einmalig manuell — entschieden 2026-09-09

**Beantwortet die Frage, die der folgende Abschnitt gestellt hat.** Von den drei Wegen — gar
nicht validieren, einmalig manuell, dauerhaft in CI — ist **einmalig manuell vor dem ersten
produktiven Versand** gewählt. Damit bleibt Regel 6 der [`../CLAUDE.md`](../CLAUDE.md) unberührt:
keine Java-Abhängigkeit, kein CI-Aufbau, der bisher nicht existiert.

**Vier Beispielrechnungen liegen fertig erzeugt in [`../kosit-proben/`](../kosit-proben)**, aus
dem ausgelieferten Generator, nicht aus einer Sonderfassung: Regelfall 19/7 als Gegenprobe,
§25a-Gebrauchtgegenstand (Kategorie `E`), gemischt `S`+`E`, und §25a an einen EU-Kunden mit
USt-IdNr — der Fall, der bis `e265a4b` fälschlich als `K` gemeldet wurde. Alle vier passieren
`XRechnung.pruefeRegeln()` ohne Beanstandung; genau deshalb sind sie der interessante Test.
Ablauf, Fundstellen und der Datenschutzvorbehalt beim Hochladen stehen in
[`kosit-validierung-2026-09-09.md`](kosit-validierung-2026-09-09.md).

**Was der Lauf nicht beantwortet:** ob Kategorie `E` die steuerlich richtige Zuordnung für §25a
ist. Der Validator prüft die Form, nicht die Subsumtion — die steht im Abschnitt darüber.

**Ergebnis 2026-10-23/24 — alle sechs Proben gültig.** Geprüft mit e-rechnung-validator.de
(Engine Mustang 2.26.0, KoSIT-Validator 2.4.0, Profil XRechnung 3.0), nur Musterdaten. Die Proben
erzeugt jetzt `node scripts/kosit-proben.js` aus dem ausgelieferten Generator. Der erste Lauf fand
zwei echte Fehler, die bis dahin in **jeder** exportierten XRechnung steckten: `PaymentReference`
nach `InvoiceCurrencyCode` (XSD-ungültig) und die alte Kennung `urn:xoev-de:…` statt
`urn:xeinkauf.de:kosit:xrechnung_3.0` (BR-DE-21). Behoben in `9364d51`; danach 01–06 ohne
Fehler und ohne Warnung. Der Vorbehalt „nicht gegen den amtlichen Validator geprüft“ entfällt
für diese Fälle — bei Änderungen am Generator Proben neu erzeugen und erneut prüfen.

### KoSIT-Validierung der E-Rechnung — die Herleitung (2026-09-05)

Der XRechnung-Export läuft ohne offizielle Schematron-Prüfung; der Toast beim Export sagt das
selbst. Nach den §25a-Korrekturen in `e265a4b` (Kategorie E mit §14a-Abs.-6-Pflichttext, kein
Kategorie K mehr bei innergemeinschaftlicher Lieferung) ist die Zuordnung die fachlich übliche,
aber sie ist **nicht gegen den amtlichen Validator geprüft**.

**Das ist keine Entscheidung gegen die Validierung, sondern eine offene Frage an den Betreiber.**
Der KoSIT-Validator ist eine Java-Anwendung mit Schematron-Regelsatz. Damit fällt er unter Regel 6
in [`../CLAUDE.md`](../CLAUDE.md): keine neue Abhängigkeit ohne Rückfrage — es gibt genau eine
produktive (`@vercel/blob`), und der Verzicht auf einen Build-Schritt ist Architektur, nicht
Zufall. Eine Session hat das am 2026-09-05 bewusst **nicht** nebenbei mitgenommen.

Drei Wege stehen offen und sollten gegeneinander entschieden werden: gar nicht validieren und
den Hinweis im Export deutlicher machen; einmalig manuell durch den Online-Validator vor dem
ersten produktiven Versand; oder die Prüfung dauerhaft in CI, was die Java-Abhängigkeit
bedeutet — aber nur dort, nicht im ausgelieferten Produkt.

**Nachtrag desselben Tages — die abhängigkeitsfreie Teilmenge ist gebaut.** Die Java-Frage bleibt
offen wie oben beschrieben; unabhängig davon prüft `XRechnung.pruefeRegeln()` jetzt in reinem JS,
was sich ohne Schematron prüfen lässt: die arithmetischen Konsistenzregeln BR-CO-10 und BR-CO-15
sowie BR-E-10 und Geschwister (jede Kategorie ohne USt braucht einen Befreiungsgrund). Verstöße
**blockieren den Export nicht**, sondern werden gemeldet — die Datei ist ja erzeugt und der Nutzer
kann sie brauchen, etwa um sie selbst durch den Validator zu schicken.

**Dabei kam ein handfester Fehler heraus: BR-DE-15 war nicht umgesetzt.** BT-10 (Käuferreferenz)
hat in der XRechnung die Kardinalität **1..1** — sie ist in *jeder* XRechnung Pflicht, nicht nur
bei Rechnungen an Behörden. Der Generator gab `BuyerReference` nur aus, *wenn* das Feld gefüllt
war, der Kommentar dort nannte es „optional but recommended for B2G", und das Eingabefeld war mit
„nur bei Rechnungen an Behörden" beschriftet. Wer also einer normalen Firma eine XRechnung
schickte, erzeugte eine Datei, die das Empfangssystem mit genau dieser Regelnummer zurückweist.

Der Export **blockiert jetzt**, wenn BT-10 fehlt. Das ist eine spürbare Verhaltensänderung, aber
die richtige: die Datei wäre ohnehin abgelehnt worden, und ein stiller Export wäre die
schlechtere Überraschung. Im B2G-Fall gehört die Leitweg-ID hinein, im B2B-Fall genügt eine
eigene Referenz (Kunden- oder Auftragsnummer) — das sagt das Feld jetzt auch.

Abgesichert durch [`test/test-xrechnung-regeln.js`](../test/test-xrechnung-regeln.js), 15 Checks.
`test/test-xrechnung-fixes.js` hielt eine Rechnung **ohne** Käuferreferenz für vollständig; dort
wurde die **Erwartung** korrigiert, nicht die Regel — die so beschriebene Rechnung wäre
zurückgewiesen worden.

### Der Banner ist zweistufig — die notwendige Speicherung bleibt ohne Ablehnen-Button

**Geändert am 2026-08-15.** Bis dahin stand hier: „Der Cookie-Banner hat keinen Ablehnen-Button —
das ist korrekt." Für die **technisch notwendige** Speicherung gilt das unverändert: sie ist nach
**§25 Abs. 2 Nr. 2 TDDDG einwilligungsfrei**, ein Ablehnen-Button wäre dort irreführend, weil es
nichts abzulehnen gibt. Sie lässt sich im Banner deshalb bewusst nicht abwählen.

Als Gesamtaussage stimmte der Satz aber nicht mehr, sobald **Vercel Web Analytics** dazukam —
und das war schon vorher der Fall, siehe den nächsten Abschnitt. Der Banner hat seit D0 zwei
Schaltflächen: *Nur notwendige* und *Statistik erlauben*. Nur die zweite lädt das Messskript.
Widerruf nach Art. 7 Abs. 3 DSGVO über eine Schaltfläche in `cookies.html`.

*(L4 — „Cookies" statt localStorage/IndexedDB — ist mit dem neuen Bannertext erledigt.)*

### Kein GoBD-Testat

Lexware Office hat ein Testat nach IDW PS 880. Stackr nicht — das kostet Geld und bindet an einen
Versionsstand, was für ein Ein-Personen-Produkt kaum zu rechtfertigen ist.

**Wichtig ist nur die sprachliche Sauberkeit:** **nie „GoBD-zertifiziert" schreiben**, sondern
„GoBD-konform umgesetzt" mit Verweis auf die mitgelieferte Verfahrensdokumentation. Aktuell steht
der falsche Begriff **nirgends** — bitte so lassen.

### Kein Churn-Tracking im Produkt — mit einer Ausnahme, über die noch entschieden wird

**Korrektur vom 2026-08-15.** Hier stand: „Es gibt keine Nutzungsmessung, und das soll so
bleiben." Der erste Halbsatz war **falsch**: `/_vercel/insights/script.js` lag statisch in sechs
Seiten und maß Seitenaufrufe, Referrer, Browser/Gerät und Herkunftsland — ungefragt, auf zwei
Seiten sogar ohne eingebundenen Consent-Banner.

**Der Grundsatz bleibt richtig:** Ein Local-First-Produkt mit E2E, das „deine Daten verlassen dein
Gerät nicht" verspricht, darf kein Nutzungsverhalten messen, ohne genau dieses Versprechen zu
beschädigen. **Die Geschäftskennzahlen liefert Whop ohnehin:** aktive Mitgliedschaften,
Kündigungsquote, Trial-Konversion, Plan-Verteilung.

**Entschieden am 2026-08-16: Messung nur auf den öffentlichen Seiten, und dort nur nach
Einwilligung.** In `app.html`, `lager/`, `rechnungen/` und `eigenbelege/` wird weder gemessen noch
ein Banner gezeigt (`IS_APP_PAGE` in [`js/cookie-banner.js`](../js/cookie-banner.js)).

Grundlage waren die echten Zahlen aus dem Vercel-Dashboard (7 Tage: 100 Besucher, 417 Aufrufe,
61 % Absprung) und zwei Überlegungen:

- **In der App käme kaum etwas heraus.** Modulwechsel laufen über `history.replaceState`
  ([`js/app.js:542`](../js/app.js)) — gemessen würde im Wesentlichen „App geöffnet". Wie viele
  Leute die App öffnen, sagt Whop genauer, inklusive Abo-Status.
- **Auf der Landing ist es die einzige Quelle** für Herkunft und Absprung, und ein Besucher dort
  ist noch kein Kunde, dem die Zusage „deine Daten bleiben auf deinem Gerät" gilt.

**Beim Lesen der Zahlen beachten:** Eigene Aufrufe zählen mit, Vercel Hobby hat keinen IP-Filter.
Bei ~100 Besuchern die Woche ist der Anteil eigener Besuche erheblich — auf den eigenen Geräten
im Banner *Nur notwendige* wählen, dann fällt er weg. Die 4,2 Aufrufe je Besucher vom August 2026
sind aus diesem Grund vermutlich zu hoch.

Fällt die Messung später ganz weg, gehen zurück: der zweite Banner-Button, die
Widerrufs-Schaltfläche in `cookies.html`, deren gelockerte CSP (`script-src 'self'` → `'none'`,
Meta **und** `vercel.json`) und die entsprechenden Absätze in `datenschutz.html` und `cookies.html`.

### Der Audit-Log-Zeitstempel ist Client-Zeit

Wer die Systemuhr zurückstellt, kann rückdatieren; die Hash-Kette bleibt gültig, weil sie
Inhalte verkettet, nicht Zeiten.

**Warum nicht vollständig lösbar:** Bei einer App ohne Serverzwang geht es nicht. Der externe
Cloud-Anker (serverseitiges `ts` in `api/sync.js`) ist die richtige Antwort — er ist nur opt-in.
~~**Empfehlung:** den Anker im Protokoll-Modul bewerben statt still anbieten.~~ **Erledigt:**
`js/protokoll.js:342` zeigt eine eigene Karte, die den Zustand offen benennt — grün mit
„Externer Zeitnachweis aktiv", sonst gelb mit dem Hinweis, dass die Kette ohne Anker nur
geräteintern beweiskräftig ist, plus dem Weg dorthin. Die Schwelle ist `CloudSync.isHealthy()`,
nicht ein bloßes Eingeschaltet-Flag. Inzwischen erkennt das Log zusätzlich Uhr-Rücksprünge
(`41b21b6`), und `js/cloud-sync.js:1815` prüft die Anker täglich von selbst.

---

## Sicherheit — geprüft und bewusst offen gelassen

| Punkt | Begründung |
|---|---|
| **Access-Token in localStorage** | SPA-Standard-Tradeoff. Der Sync-Schlüssel liegt inzwischen als nicht-extrahierbarer CryptoKey in IndexedDB (`eafc902`) |
| **Blob-Objekte `access: 'public'`** | Dokumentierte Restgrenze. Der Inhalt ist E2E-verschlüsselt; die URLs tragen einen Zufallssuffix |
| **CSP `style-src 'unsafe-inline'`** | Eigenes Refactoring-Projekt — die App baut Styles inline auf. Kein Quick-Fix |
| **Grace-Token gegen Systemuhr** | Wer die Uhr stellen kann, kann auch die Konsole öffnen. Irrelevant neben dem Gate-Bypass |
| **Kein SRI an `js/vendor/*.js`** | SRI schützt bei **lokal ausgelieferten** Dateien vor nichts. Ersatz: SHA-256 in `js/vendor/VERSIONS.md` **plus** `.gitattributes` mit `js/vendor/*.js -text` — ohne das hätte `core.autocrlf=true` die dokumentierten Hashes beim Checkout zerstört |

---

## Design und UI

### Hardkodierte Hex-Farben in JS sind überwiegend korrekt

Rund 270 Vorkommen. Ein Zähllauf legt Design-System-Drift nahe — die Einzelprüfung entkräftet
das vollständig:

- **ApexCharts- und Chart.js-Literale** — Chart-Bibliotheken können keine CSS-Variablen auflösen.
  Der Code verzweigt sogar korrekt über `isDark`.
- **Das Druck-Stylesheet der Rechnung** (`rechnungen/js/rechnung.js` ab Zeile 1149) — eine
  Rechnung muss unabhängig vom App-Theme auf weißem Papier lesbar sein. CSS-Variablen wären
  dort ein **Fehler**.
- **Farbpaletten als Daten** — Kategorie- und Firmenfarben. Der Hex-Wert *ist* die Nutzdatenangabe.
- **`var(--token, #fallback)`** in den Gate-Overlays — richtig, weil sie erscheinen können,
  bevor `style.css` geladen ist.
- **`js/steuerberater.js`** baut ein eigenständiges Download-HTML mit eigenem `<style>`.

**Echte Funde wären nur:** `var(--primary)` (das Token existiert nicht) und
`var(--token,#hex)`-Fallbacks mit veralteten Werten — beide aktuell auf null.
**Die Kennzahl „hartkodierte Hex-Werte" taugt für dieses Projekt nicht als Drift-Indikator.**

### Local 1.7 wird nicht mehr gepflegt

Entscheidung vom 2026-08-11. Ordner bleibt liegen, wird **nicht** gespiegelt, **nicht** gefixt,
**nicht** gelöscht.

**Was bleibt:** der Local-**Import** in Web (`js/backup-crypto.js`, Firmen-Auswahl) als
Migrationspfad für Bestandskunden. Der muss funktionsfähig bleiben.

**Ein Rest, der dadurch offen blieb:** Local war bei der Input-Härtung (`maxlength`, `min`/`max`,
`Number.isFinite`) an einigen Stellen *voraus*. Das war bisher als Spiegelungsaufgabe geführt und
ist jetzt ein **eigenständiger Web-Fund** — teilweise nachgezogen (`641840b`), ~~systematisch
erhoben wurde es nie~~ **systematisch erhoben am 2026-08-16:**
[`funde-input-haertung-2026-08-16.md`](funde-input-haertung-2026-08-16.md).

474 `<input>`-Tags geprüft. Nach Triage bleiben 11 Zahlenfelder ohne Untergrenze, 63 persistierte
Textfelder ohne `maxlength` — und **ein echter Bug**, der bereits gefixt ist: `js/steuerberater.js`
setzte `maxlength` auf ein `type="number"`-Feld, wo es **keine Wirkung hat** — die
Steuerberater-PIN war unbegrenzt lang und verlor führende Nullen.

**Der eigentliche Befund ist ein anderer als erwartet:** `Number.isFinite` fehlt kaum irgendwo
sinnvoll (469 von 660 `parseFloat`-Aufrufen sind abgesichert). Das Muster ist überall
`parseFloat(…) || 0` — und das fängt `NaN` ab, aber **nicht `-500`**. Negative Verkaufspreise und
negative Plattformgebühren landen ungeprüft in der EÜR. **Wie bei den Hex-Farben taugt die
Rohzahl nicht als Kennzahl** — die Triage in der Funddatei ist der Punkt.

---

## Formulierungen, die nicht verwendet werden sollen

| Nicht schreiben | Stattdessen | Warum |
|---|---|---|
| „GoBD-zertifiziert" | „GoBD-konform umgesetzt" | Kein IDW-PS-880-Testat |
| „ZUGFeRD" für den Ausgang | „XRechnung" | Es wird Standalone-XML erzeugt, kein PDF/A-3-Hybrid (G5) |
| Erfundene Nutzerzahlen oder Testimonials | echte Zahlen (29 Bereiche, 200+ Tests) | §5 UWG, und diese Zielgruppe prüft |
| „Alle Daten werden gelöscht" | die tatsächliche Ausnahme benennen | Die Anker-Liste bleibt bewusst erhalten (GoBD-Tamper-Evidence) |
