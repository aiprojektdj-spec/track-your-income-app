# Rechnungen neu, Stufe 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatische Entwürfe je Verkauf, eindeutiges Abhaken beim Bankimport, ZUGFeRD mit Prüfschranke.

**Architecture:** Neue Fachmodule in `rechnungen/js/`; kein Haken in `Store.saveSale`. Entwürfe entstehen beim Öffnen der Rechnungsliste durch Nachholen (deckt Buchungen, Lager, Excel, JSON und Shopify ab). Bankabgleich bekommt eine reine Funktion `eindeutig()` neben den bestehenden Vorschlägen. ZUGFeRD = vorhandenes PDF + vorhandene XRechnung-XML + PDF/A-3-Zusätze.

**Tech Stack:** Vanilla JS, pdf-lib 1.17.1 (schon vendored), Node-Harnesses in `test/` (Muster `test/_lade-module.js`).

**Spec:** `docs/superpowers/specs/2026-12-10-rechnungen-neu-design.md`

## Global Constraints

- Zweig `feat/rechnungen-stufe2` im Worktree `wt-rechnungen-neu`. Kein Push, nichts live.
- Ein Beleg zu einem gebuchten Verkauf (`ausVerkaufIds`) ist nur ein Dokument; keine Funktion erzeugt daraus Umsatz.
- Entwurf hat keine Nummer und zählt in keiner Summe.
- Keine neue Abhängigkeit oder externe Datei ohne Rückfrage.
- Neue Logik nicht in `app.js`, `store.js`, `lager.js`.
- Muss local-first und mit Server laufen (`Store.get/set`-Pfade, keine eigenen Zähler).
- UTF-8 ohne BOM; Antworten/Kommentare/Commits Deutsch, Commit-Messages ohne Umlaute, `git commit -F <datei> -- <pfade>`.
- Neue Skripte in **beiden** Einstiegen eintragen: `js/app-loader.js` und `rechnungen/index.html`.
- Test je Task: Exit-Code != 0 bei Fehler. Gesamtlauf: `for f in test/*.js; do node "$f" >/dev/null 2>&1 || echo "FAIL $f"; done` ohne Ausgabe.

## Rechtsstand (geprüft 2026-12-14, gesetze-im-internet.de)

- E-Rechnungspflicht nur Unternehmer an Unternehmer im Inland (§ 14 Abs. 2 S. 2 Nr. 1 UStG).
- Ausnahmen: bis 250 EUR brutto (§ 33 UStDV, nicht bei §§ 3c, 6a, 13b), Kleinunternehmer (§ 34a UStDV), steuerfrei nach § 4 Nr. 8-29, Privatkunden. Fahrausweise (§ 34 UStDV) für Stackr ohne Belang.
- Übergang (§ 27 Abs. 38): bis 31.12.2026 für alle; bis 31.12.2027 bei Vorjahresumsatz bis 800.000 EUR (mit Zustimmung).
- Folge: Die Formatwahl braucht keine Datumslogik, ZUGFeRD ist schon heute zulässig.

## Review Focus

- Rechnungsnummer `RE-2026-001` darf nicht in `RE-2026-0010` treffen: keine Automatik.
- Zwei Gutschriften im selben Kontoauszug passen zur selben Rechnung: nur die erste hakt ab.
- Zwei Geräte legen denselben Auto-Entwurf an: nach dem Zusammenführen bleibt einer (feste ID).
- Verkauf wird nach dem Auto-Entwurf storniert: der unberührte Entwurf verschwindet.
- Firma ohne Anschrift oder ohne USt-/Steuerangaben: kein ZUGFeRD, sondern Liste der fehlenden Angaben.

---

### Task 1: Auto-Entwürfe (Logik)

**Files:** Create `rechnungen/js/rech-auto-entwurf.js`; Modify `rechnungen/js/rechnung-aus-verkauf.js`; Test `test/test-rechnung-auto-entwurf.js`

**Interfaces:**
- Produces: `RechAusVerkauf.entwurfAus(ids, opts?)` mit `opts.id` = feste Entwurfs-ID (nur Verkaufszweig). `RechAutoEntwurf.nachholen() -> {neu:number, entfernt:number}`.
- Regeln: Einstellung `Store.getRechSettings().autoEntwurf` (nur `false` = aus), `autoEntwurfSeit` (ISO; fehlt: jetzt setzen). Verkauf zählt, wenn `createdAt >= seit` und `datum >= seit.slice(0,10)`. Entwurfs-ID `'auto-' + sale.id`, Feld `autoEntwurf:true`. Existiert diese ID (auch `geloescht`) oder greift eine Sperre aus `sperrgrund`: überspringen. Unberührte Auto-Entwürfe (`autoEntwurf`, `kundeId` leer) zu stornierten/gelöschten Verkäufen werden entfernt. Bearbeitet der Nutzer den Entwurf, bleibt er.
- Nur-Lesen-Firma: nichts tun.

- [ ] **Step 1: Failing Tests** mit diesen Namen: `zweimal nachholen = ein Entwurf`; `geloeschter Entwurf kommt nicht wieder`; `Schalter aus = 0`; `Verkauf vor dem Einschalten = 0`; `Importierter Altverkauf (datum vor seit) = 0`; `Verkauf aus Rechnung (_invoiceId) = 0`; `Storno entfernt unberuehrten Entwurf`; `kein Verkauf, keine Nummer, getRechInvoices unveraendert`; `zwei Geraete = gleiche ID`.
- [ ] **Step 2:** `node test/test-rechnung-auto-entwurf.js` -> FAIL.
- [ ] **Step 3:** Bauen. Vorher prüfen, ob `js/server-store.js` feste Nicht-UUID-IDs annimmt; wenn nicht: stoppen und melden.
- [ ] **Step 4:** Test PASS, Gesamtlauf.
- [ ] **Step 5:** Commit.

### Task 2: Auto-Entwürfe (Oberfläche)

**Files:** Modify `rechnungen/js/rechnung-liste.js`, `rechnung-einstellungen.js`, `rechnung-aus-verkauf.js`, `js/app-loader.js`, `rechnungen/index.html`; Test `test/test-rechnung-auto-entwurf-ui.js`

**Interfaces:**
- Consumes: `RechAutoEntwurf.nachholen()`.
- Produces: `RechEinstellungen.setzeAutoEntwurf(an:boolean)` (Einschalten setzt `autoEntwurfSeit` neu).
- Liste ruft `nachholen()` in `render()`; bei `neu>0` Hinweis „N neue Entwürfe aus Verkäufen“. Einstellungen: Kontrollkästchen „Bei jedem Verkauf einen Rechnungsentwurf anlegen“.
- „Rechnung aus Verkauf“ öffnet einen vorhandenen Entwurf statt „gibt es schon einen Rechnungsentwurf“.

- [ ] Step 1: Tests `Schalter speichert und setzt seit neu`, `Rechnung aus Verkauf liefert vorhandenen Entwurf` -> Step 2: FAIL -> Step 3: bauen -> Step 4: PASS -> Step 5: Commit.

### Task 3: Bankabgleich, Regel

**Files:** Modify `js/bank-import.js`; Test `test/test-bank-auto-abhaken.js`

**Interfaces:**
- Produces: `BankImport.eindeutig(tx, invoices) -> {inv, regel:'nummer+betrag'|'name+betrag'} | null`
- Betrag = offener Rest auf Cent. Regel 1: Nummer steht im Zweck und es folgt keine weitere Ziffer; genau ein Treffer. Regel 2: genau eine offene Rechnung mit diesem Rest **und** Kundenname (mind. 4 Zeichen) im Zweck. Nie: Zahlung vor Rechnungsdatum, Rechnung mit Lagerartikel-Positionen (dort braucht „bezahlt“ Angaben zum Einkauf), Rechnungs- oder Zahldatum festgeschrieben. Nennt der Zweck die Nummer einer **anderen** Rechnung, greift Regel 2 nicht.

- [ ] Step 1: Tests `Nummer+Betrag`, `Name+Betrag einzige`, `zwei gleiche 20 EUR = null`, `Teilbetrag = null`, `nur Betrag = null`, `RE-2026-001 vs 0010 = null`, `Zahlung vor Datum = null`, `Lagerposition = null` -> FAIL -> bauen -> PASS -> Commit.

### Task 4: Bankabgleich, Buchen und Rücknahme

**Files:** Modify `js/bank-import.js`, `rechnungen/js/rechnung-teilen.js`, `rechnung-liste.js`; Test `test/test-bank-auto-buchen.js`

**Interfaces:**
- Consumes: `eindeutig()`, `RechTeilen.bezahltZuruecknehmen(id)`.
- Produces: `BankImport.autoAbhaken(transactions) -> [{tx, inv, regel}]`, läuft beim „Datei analysieren“, bucht nacheinander wie der Handweg (`status='bezahlt'`, `bezahltAm=tx.date`, `bezahltDurch:'bank-auto'`, `Store.saveRechInvoice`, `registriere`). Protokoll: Eintrag mit „automatisch per Bankimport (<Regel>)“.
- Oberfläche: Kasten über der Tabelle „Automatisch als bezahlt markiert“ mit je „Rückgängig“; Liste zeigt „✓ automatisch“. `bezahltZuruecknehmen` löscht `bezahltDurch`. Zurückgenommene Zahlungen werden nicht erneut automatisch gebucht.

- [ ] Step 1: Tests `gleicher Import zweimal = einmal gebucht`, `zwei Zahlungen, eine Rechnung = eine`, `Ruecknahme stellt offen/versendet her, Einnahme storniert, protokolliert`, `nach Ruecknahme kein erneutes Auto`, `ausVerkaufIds nie` -> FAIL -> bauen -> PASS -> Commit.

### Task 5: Formatwahl

**Files:** Create `rechnungen/js/rech-erechnung.js`; Test `test/test-rechnung-erechnung-format.js`

**Interfaces:**
- Produces: `RechErechnung.formatFuer(inv, kunde, brutto) -> 'pdf'|'zugferd'|'xrechnung'`; `RechErechnung.zugferdFreigegeben` (Anfang `false`; solange `false`, liefert `formatFuer` statt `'zugferd'` `'pdf'`, und XRechnung bleibt wie heute unter „Mehr“).
- Reihenfolge: `inv.leitwegId` -> xrechnung; nicht Rechnung/Gutschrift/Storno -> pdf; Kunde ohne `firma` oder Land nicht DE -> pdf; Kleinunternehmer -> pdf; Brutto-Betrag <= 250 (nicht bei Reverse-Charge) -> pdf; sonst zugferd.
- Annahme: Firma = Feld `firma` ausgefüllt.

- [ ] Step 1: je ein Test pro Zweig, Grenzwerte 250,00 und 250,01 -> FAIL -> bauen -> PASS -> Commit.

### Task 6: ZUGFeRD-Datei erzeugen

**Voraussetzung:** Antwort zum Farbprofil.

**Files:** Create `rechnungen/js/rech-zugferd.js` (ggf. `js/vendor/srgb.icc` + `VERSIONS.md`); Modify `rechnungen/js/rechnung-pdf.js`, `xrechnung.js`; Test `test/test-rechnung-zugferd.js`

**Interfaces:**
- Produces: `RechZugferd.erzeuge(layout, vorlage, inv, libs) -> Promise<Uint8Array>`; `XRechnung.generate(inv, {profil:'en16931'})` (Kennung `urn:cen.eu:en16931:2017`; ohne Option unverändert).
- PDF/A-3b: OutputIntent mit sRGB, XMP mit Factur-X-Angaben (`fx:DocumentType INVOICE`, `ConformanceLevel EN 16931`, `DocumentFileName factur-x.xml`), Anhang `factur-x.xml` mit `AFRelationship /Alternative` und `/AF` im Katalog, Dokument-ID; Schriften eingebettet; keine Transparenz (Storno-Wasserzeichen in ZUGFeRD deckend hell).
- Fehlen Pflichtangaben (`validatePflichtfelder`/`pruefeRegeln`): Ablehnung mit Liste, keine Datei.

- [ ] Step 1: Tests `Anhang heisst factur-x.xml und ist die CII-XML`, `AFRelationship, OutputIntent, XMP vorhanden`, `eigener Import liest die Datei` (`erechnung-import.js`), `Pflichtfeld fehlt = keine Datei`, `XRechnung ohne Option unveraendert` -> FAIL -> bauen -> PASS -> Commit.

### Task 7: Prüfung und Freischaltung

**Voraussetzung:** Antwort zum Prüfwerkzeug.

**Files:** Create `scripts/zugferd-proben.js`; Modify `rechnungen/js/rech-erechnung.js`, `rechnung-teilen.js`, `plan/erechnung-zugferd-2026-08-12.md`; bei Bestehen `verfahrensdokumentation.html` erst zum Livegang (nur vermerken).

- [ ] Step 1: Musterdateien erzeugen (19 %, 7 % gemischt, § 25a, Gutschrift, Storno, lange Liste mit Umlauten).
- [ ] Step 2: Prüfen (PDF/A-3 und XML), Ergebnis mit Datum in der Plandatei festhalten.
- [ ] Step 3: Nur wenn **alle** bestehen: `zugferdFreigegeben = true`, „PDF“ und „Teilen“ liefern bei Firmen ZUGFeRD. Sonst bleibt alles wie in Task 5, melden.
- [ ] Step 4: Test `freigegeben: Firma bekommt zugferd`, Gesamtlauf, Commit.

### Task 8: Sichtprüfung und Gesamtprüfung

- [ ] Step 1: Vorschauseite mit Musterdaten im Scratchpad (nicht committen, kein Login-Umgehen im Code der App), frischer Port; Claude in Chrome, PC- und Handybreite: Liste, Einstellungen, Bankimport-Kasten, Formular, PDF. Konsole leer.
- [ ] Step 2: Gesamtlauf und Review des ganzen Zweigs.
