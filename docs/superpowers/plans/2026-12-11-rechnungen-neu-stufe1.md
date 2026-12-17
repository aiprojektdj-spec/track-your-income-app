# Rechnungen neu, Stufe 1: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Neue Rechnungsliste und neues Formular, PDF mit einem Klick (3 Vorlagen), Rechnung aus Verkauf/Lager, änderbares Nummernformat.

**Architecture:** Eine neutrale Layout-Beschreibung (`rechnung-layout.js`, reine Funktion Rechnung → Blöcke) speist HTML-Vorschau und PDF-Zeichnung, damit nie zwei Layouts auseinanderlaufen. PDF entsteht mit `pdf-lib` + `fontkit` + Inter, erst beim Speichern geladen. Neue Logik liegt in neuen Modulen unter `rechnungen/js/`; `store.js`/`app.js` bekommen nur minimale Haken.

**Tech Stack:** Vanilla JS ohne Build, `pdf-lib` 1.17.1, `@pdf-lib/fontkit` 1.1.1, Inter `.ttf` (alle drei vom User freigegeben), Node-Harness in `test/` (`_lade-module.js`).

**Spec:** `docs/superpowers/specs/2026-12-10-rechnungen-neu-design.md`

## Global Constraints

- Kein `npm install`; Bibliotheken nur als Dateien in `js/vendor/` mit SHA-256 in `js/vendor/VERSIONS.md`.
- Keine weitere Abhängigkeit oder Datei ohne Rückfrage.
- GoBD: festgestellte Rechnung nur per Storno; Nummern lückenlos; Entwurf zieht keine Nummer (Nummer erst beim Fertigstellen; Server-Modus: `nummer_ziehen` erst dort).
- `Store.createSaleFromInvoice` darf bei Rechnung zu bereits gebuchtem Verkauf nicht doppelt einbuchen.
- Gesetzeswerte in Jahresfunktionen; neue Logik nicht in `app.js`/`store.js`/`lager.js`.
- CSP bleibt je Route in `vercel.json` (`/rechnungen(.*)`: `script-src 'self'`, `font-src 'self'`, `img-src ... blob:` reichen für lokale Dateien).
- Akzent `#E8FF4A`; Texte Deutsch; Commit-Messages ohne Umlaute; pfad-gescoped committen (`git commit -F <datei> -- <pfade>`).
- Keine heutige Funktion fällt weg (XRechnung-Export, Teilzahlung, E-Rechnung-Empfang, Mahnwesen, Wiederkehrend, Protokoll).
- Bestandsrechnungen und -nummern bleiben unverändert.

## Review Focus

- Rechnung ohne Positionen / Betrag 0 → Fertigstellen gesperrt mit klarem Text (Test in Task 5).
- Sehr lange Positionstexte, Umlaute, „€“ und Sonderzeichen im PDF → Zeilenumbruch, keine fehlenden Glyphen (Task 3).
- Mehrseitige Rechnung (>30 Positionen) → Kopf/Summe/Fußzeile korrekt auf Folgeseiten (Task 3).
- Nummernformat-Änderung mitten im Jahr → keine Doppel, keine Lücke, alte Nummern unberührt (Task 4).
- Zwei Rechnungen zum selben Verkauf, oder Verkauf schon bezahlt → keine Doppelbuchung (Task 7).
- Kunde ohne Adresse (Privatkunde, Kleinbetrag) → PDF trotzdem erzeugbar; Pflichtfelder je Einstellung (§19/Regel/§25a) erscheinen richtig (Task 2).

## Vorab geklärt

- **Gesetz (Stand meines Wissens, vor Livegang mit `legal-reviewer` gegenprüfen):** Empfang E-Rechnung seit 01.01.2025 Pflicht. Ausstellung B2B inländisch: ab 01.01.2027 bei Vorjahresumsatz > 800.000 €, ab 01.01.2028 für alle; bis dahin PDF/Papier erlaubt. Ausgenommen: Kleinbetragsrechnungen ≤ 250 €, Privatkunden (B2C), Kleinunternehmer § 19 (keine Ausstellungspflicht). → Stufe 1 = PDF reicht; ZUGFeRD (Stufe 2) wird für Firmenkunden wichtig, nicht für Privatkunden/§19.
- **ICC-Profil für PDF/A-3:** offen, gehört zu Stufe 2. Download nur nach Rückfrage.
- **Fremde Änderungen:** In `rechnungen/index.html` (Zeile ~132, `app-willkommen.js`) und `rechnungen/js/app.js` (`showAgbModal`, ~Z. 270–285) liegt uncommitteter Code der AGB-/Willkommen-Sitzung, nicht Rechnungsarbeit. Diese Hunks nicht anfassen. Wo ich `index.html`/`app.js` ändern muss (Task 5/8), erst committen, wenn diese Dateien sauber sind, sonst vorher abstimmen.

## Dateien

| Datei | Aufgabe |
|---|---|
| `js/vendor/pdf-lib.min.js`, `fontkit.umd.min.js`, `fonts/Inter-*.ttf`, `VERSIONS.md` | Fremdbibliotheken (Task 1) |
| `rechnungen/js/pdf-lader.js` | lädt Bibliotheken erst beim Speichern |
| `rechnungen/js/rechnung-layout.js` | Rechnung → Layout-Blöcke (rein) |
| `rechnungen/js/rechnung-pdf.js` | Layout → PDF-Bytes, 3 Vorlagen, + HTML-Vorschau |
| `rechnungen/js/rechnung-nummer.js` | Nummernformat + Stichtag |
| `rechnungen/js/rechnung-liste.js` | neue Liste, Filter, Summen |
| `rechnungen/js/rechnung-formular.js` | neues Formular, Entwurf, Fertigstellen |
| `rechnungen/js/rechnung-teilen.js` | Speichern/Teilen, „versendet" |
| `rechnungen/js/rechnung-aus-verkauf.js` | Rechnung aus Verkauf/Lager |
| `rechnungen/js/rechnung-einstellungen.js` | Reiter Einstellungen |
| `test/test-rechnung-*.js` | je Modul ein Test |

### Task 1: Bibliotheken einbinden

**Files:** Create `js/vendor/pdf-lib.min.js`, `js/vendor/fontkit.umd.min.js`, `js/vendor/fonts/Inter-Regular.ttf`, `Inter-SemiBold.ttf`; Modify `js/vendor/VERSIONS.md`; Create `rechnungen/js/pdf-lader.js`; Test `test/test-rechnung-vendor.js`

**Interfaces:** Produces `RechPdfLader.laden(): Promise<{PDFLib, fontkit, fonts:{regular:ArrayBuffer, semibold:ArrayBuffer}}>` (lädt nur einmal).

- [ ] Test: Datei-SHA-256 aus `VERSIONS.md` stimmt mit den Dateien überein; `PDFLib.PDFDocument` existiert nach Laden der Datei im Node-`vm`.
- [ ] Download von den freigegebenen Quellen (npm-Tarball-Inhalt bzw. Inter-Release auf GitHub), Dateien ablegen, Hashes in `VERSIONS.md` mit Quelle/Version/Datum eintragen. Inter-Lizenz (OFL) als `js/vendor/fonts/OFL.txt` beilegen.
- [ ] `RechPdfLader.laden()`: `<script>`-Tags dynamisch anhängen, Schriften per `fetch` als ArrayBuffer.
- [ ] Test grün; Commit.

### Task 2: Layout-Beschreibung

**Files:** Create `rechnungen/js/rechnung-layout.js`; Test `test/test-rechnung-layout.js`

**Interfaces:** Produces `RechLayout.bauen(inv, firma, kunde, optionen): { kopf, absender, empfaenger, meta, positionen[], summen, zahlung, hinweise[], fuss }` (reines Datenobjekt, keine Darstellung). `optionen = {vorlage:'schlicht'|'modern'|'klassisch', logo?, farbe?}`.

- [ ] Tests mit Beispielen: §19 → Hinweistext §19 UStG, keine USt-Zeilen; Regelbesteuerung mit 7 % und 19 % → zwei Steuerzeilen, Summen stimmen auf den Cent; §25a → Differenzbesteuerungs-Hinweis, keine USt; Privatkunde ohne Adresse → Layout ohne Fehler.
- [ ] Implementierung: Beträge/Texte aus den bestehenden Rechenfunktionen und Hinweistexten von `rechnung.js` (`generatePreviewHtml`, `positionsZeilen`) übernehmen statt neu zu erfinden (vorher per grep prüfen), Logik dorthin herausziehen.
- [ ] Tests grün; Commit.

### Task 3: PDF und Vorschau aus dem Layout

**Files:** Create `rechnungen/js/rechnung-pdf.js`; Test `test/test-rechnung-pdf.js`

**Interfaces:** Consumes `RechLayout.bauen`, `RechPdfLader.laden`. Produces `RechPdf.erzeuge(layout, vorlage): Promise<Uint8Array>` und `RechPdf.vorschauHtml(layout, vorlage): string`.

- [ ] Tests (Node, mit `pdf-lib` aus `js/vendor`): Ergebnis beginnt mit `%PDF-`; Text „Müller & Söhne, 12,50 €" erzeugt keinen Fehler; 60 Positionen → mehr als 1 Seite, jede Seite mit Fußzeile; sehr langer Positionstext bricht um; alle drei Vorlagen laufen durch.
- [ ] Implementierung: A4, Inter eingebettet, Textumbruch über `font.widthOfTextAtSize`, Seitenumbruch mit Wiederholung des Tabellenkopfs, Logo (PNG/JPG aus `firma.logo`) und Farbe (Standard `#E8FF4A` nur als Akzentlinie, nie als Textfarbe auf Weiß).
- [ ] `vorschauHtml` aus demselben Layout, CSS-Klassen statt Inline-Styles.
- [ ] Tests grün; Commit.

### Task 4: Nummernformat

**Files:** Create `rechnungen/js/rechnung-nummer.js`; Modify `js/store.js` (nur Haken in `peekRechInvoiceNumber`/`nextRechInvoiceNumber`, um das Format zu holen); Test `test/test-rechnung-nummer.js`

**Interfaces:** Produces `RechNummer.format(typ, jahr, lfd, einstellung): string` und `RechNummer.einstellungFuer(datum): {muster, ab}`; Muster mit Platzhaltern `{JJJJ}`, `{LFD:n}`, Präfix je Typ. Ein Formatwechsel gilt ab Stichtag `ab`, davor gilt das alte Muster.

- [ ] Tests: Standardmuster ergibt dieselben Nummern wie heute (Bestand, aus vorhandenen Testdaten); Wechsel zum Stichtag: Zähler läuft lückenlos weiter, kein Doppel; zweiter Wechsel wird abgelehnt (einmalig laut Spec); bereits vergebene Nummern bleiben unverändert.
- [ ] Implementierung und minimaler Haken im Store (Nummernzähler und Doppelprüfung `F1/B7` bleiben unberührt). Vorher `nummer_ziehen`-Pfad im Server-Modus lesen.
- [ ] Alle `test/*.js` laufen (Schleife aus CLAUDE.md); Commit.

### Task 5: Formular mit Entwurf

**Files:** Create `rechnungen/js/rechnung-formular.js`; Modify `rechnungen/js/app.js` (nur Seitenregistrierung), `rechnungen/index.html`, `css/…` (neue Klassen); Test `test/test-rechnung-entwurf.js`

**Interfaces:** Produces `RechFormular.oeffne({typ, kundeId?, positionen?, quelle?})`, `RechFormular.speichereEntwurf(daten)` (Status `entwurf`, keine Nummer), `RechFormular.fertigstellen(id)` (Nummer ziehen, Status `offen`, Protokolleintrag).

- [ ] Tests: Entwurf hat `nummer` leer und der Zähler bleibt gleich; Löschen eines Entwurfs ist erlaubt und lässt keine Lücke; Fertigstellen vergibt genau eine Nummer; Fertigstellen ohne Positionen oder mit Betrag 0 wird abgelehnt; Fertigstellen ist idempotent (Doppelklick = eine Nummer).
- [ ] UI PC: links Kunde, Artikel (Lager-Auswahl und freie Zeile), eingeklappt „Datum, Zahlungsziel, Texte", Schalter Wiederholen; rechts Live-Vorschau (`RechPdf.vorschauHtml`) mit Vorlagenwahl. Felder nur gemäß Einstellung (§19/Regel/§25a/B2B).
- [ ] UI Handy (<720 px): drei Schritte „Wer?", „Was?", „Fertig?".
- [ ] Browser-Test auf frischem Port (neuer `launch.json`-Eintrag, höchster Port + 1), PC- und Handybreite, nur gegen lokale Daten; Login-Gate nicht umgehen (User meldet sich einmal im Pane an).
- [ ] Alle Tests; Commit.

### Task 6: Neue Liste

**Files:** Create `rechnungen/js/rechnung-liste.js`; Modify `rechnungen/index.html` (Reiter Rechnungen · Kunden · Einstellungen, ein „Neu"-Knopf), `rechnungen/js/app.js`; Test `test/test-rechnung-liste.js`

**Interfaces:** Produces `RechListe.filtern(rechnungen, {filter, suche}): {zeilen[], summeOffen, summeUeberfaellig}`; Filter `alle|entwuerfe|offen|ueberfaellig|bezahlt`.

- [ ] Tests: Summen offen/überfällig stimmen mit Teilzahlungen; Suche nach Nummer, Kunde, Betrag; Stornos zählen nicht als offen; Entwürfe ohne Nummer erscheinen nur unter Entwürfe.
- [ ] Zeilenaktionen: PDF, Teilen, Mehr; überfällig „Mahnen"; Entwurf „Weiter"/Löschen. Bestehende Aktionen aus `dokumente.js` (Storno, Zahlung, Angebot→Rechnung, Mahnung) bleiben erreichbar unter „Mehr"; Produkte, Protokoll, Testrechnung unter Einstellungen verschieben (`rechnung-einstellungen.js`).
- [ ] Browser-Test PC/Handy; Commit.

### Task 7: Speichern, Teilen, aus Verkauf/Lager

**Files:** Create `rechnungen/js/rechnung-teilen.js`, `rechnungen/js/rechnung-aus-verkauf.js`; Test `test/test-rechnung-aus-verkauf.js`

**Interfaces:** Produces `RechTeilen.teile(inv)` (Handy: `navigator.share({files})`, sonst Download plus vorbereiteter Mailtext; setzt Status `versendet`, rücknehmbar), `RechAusVerkauf.entwurfAus(verkaufIds[] | lagerArtikelIds[]): rechnungsEntwurf` (bei bezahltem Verkauf direkt `bezahlt`).

- [ ] Tests: Rechnung zu bereits gebuchtem Verkauf erzeugt keine zweite Einnahme (über `Store.createSaleFromInvoice` mit Verkaufsbezug); zwei Rechnungen zum selben Verkauf werden abgelehnt; mehrere Artikel → mehrere Positionen; Status `versendet` ist zurücknehmbar.
- [ ] Knopf „Rechnung erstellen" am Verkauf und im Lager (Mehrfachauswahl) – Haken in den dortigen Listen nur als Aufruf, Logik bleibt im Modul.
- [ ] Browser-Test; Commit.

## Self-Review

- Spec-Abdeckung Stufe 1: Liste (6), Formular PC/Handy (5), PDF + 3 Vorlagen (3), Verkauf/Lager (7), Nummernformat (4), Teilen (7), Einstellungen (6). Stufe 2 (ZUGFeRD, Auto-Entwürfe, Bankabgleich) bewusst nicht hier.
- Noch zu klären vor Task 4: wie Server-Modus das Format kennt (`nummer_ziehen`); wird beim Start von Task 4 gelesen, bei Konflikt Rückfrage.
