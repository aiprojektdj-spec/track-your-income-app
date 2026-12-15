# ZUGFeRD-Ausgabe (PDF/A-3) — Bewertung und Rahmen (2026-08-12)

**Fund:** G5 aus [`archiv/funde-audit-03-feature-gap-2026-08-10.md`](archiv/funde-audit-03-feature-gap-2026-08-10.md)
**Sofort erledigt:** die falsche Bezeichnung (s. Abschnitt 3)
**~~Nicht gebaut: die PDF/A-3-Ausgabe~~ — überholt, gebaut und geprüft seit 2026-12-15 (siehe Abschnitt „Stand 2026-12-15“ am Ende).** Begründung des früheren Verzichts unten, nur zur Herkunft.

---

## 1. Was der Fund richtig gesehen hat

`rechnungen/js/xrechnung.js` trug im Kopf „XRechnung / ZUGFeRD XML Generator", erzeugt aber eine
reine XML-Datei. Dasselbe stand in der `verfahrensdokumentation.html` — also in dem Dokument, das
bei einer Betriebsprüfung vorgelegt wird. Eine Aussage über den eigenen Funktionsumfang, die dort
zu weit geht, ist unangenehmer als eine fehlende Funktion.

Der Unterschied ist real, auch wenn er technisch klein klingt:

| | XRechnung (was Stackr exportiert) | ZUGFeRD / Factur-X |
|---|---|---|
| Ausgabe | `.xml` | PDF/A-3 mit eingebetteter XML |
| XML-Syntax | UN/CEFACT CII | dieselbe CII |
| Für Menschen lesbar | nein | ja, die PDF-Seite |
| Rechtlich E-Rechnung | ja | ja |

Beide erfüllen §14 UStG. ZUGFeRD ist bequemer, weil ein Empfänger ohne E-Rechnungs-Software das
PDF einfach ansehen kann.

**Auf der Empfangsseite kann Stackr ZUGFeRD vollständig** — `rechnungen/js/erechnung-import.js`
liest Factur-X/ZUGFeRD, extrahiert die XML aus dem PDF und weist sogar die Profile MINIMUM und
BASIC-WL als rechtlich unzureichend zurück. Die Lücke besteht ausschließlich beim Erzeugen.

## 2. Warum die Ausgabe kein Nebenbei-Fix ist

Stackr hat **keine PDF-Bibliothek**. Rechnungs-PDFs entstehen über den Druckdialog des Browsers
auf ein Druck-Stylesheet (`rechnungen/js/rechnung.js` ab dem `.inv-wrap`-Block). Der Browser
liefert dabei ein PDF, in das sich von außen nichts einbetten lässt.

Eine ZUGFeRD-Ausgabe verlangt daher der Reihe nach:

1. **PDF-Erzeugung im Code** — neue vendorierte Bibliothek (pdf-lib oder jsPDF), mehrere hundert KB.
2. **Das Rechnungslayout ein zweites Mal bauen**, diesmal in Zeichenbefehlen statt HTML/CSS.
   Damit existieren zwei Layouts, die auseinanderlaufen können — und das für dasselbe Dokument,
   das nach §14 UStG inhaltlich korrekt sein muss.
3. **PDF/A-3-Konformität**: eingebettetes ICC-Farbprofil, vollständig eingebettete Schriften,
   XMP-Metadaten mit der ZUGFeRD-Kennung, `AFRelationship /Alternative` am Anhang. Weder pdf-lib
   noch jsPDF liefern das fertig; es ist Handarbeit an der PDF-Struktur.
4. **Validierung** gegen einen PDF/A-3- und einen ZUGFeRD-Prüfer, sonst bleibt offen, ob das
   Ergebnis beim Empfänger überhaupt angenommen wird.

Schritt 3 ist der eigentliche Aufwand. Ein PDF, das sich ZUGFeRD nennt und die Prüfung nicht
besteht, ist **schlechter als gar kein ZUGFeRD**: der Empfänger verlässt sich darauf und bekommt
eine Datei, die seine Buchhaltung nicht einlesen kann.

## 3. Was stattdessen sofort passiert ist

- `rechnungen/js/xrechnung.js`: Kopf heißt jetzt „XRechnung-Generator (Standalone-XML)", mit
  ausdrücklichem Hinweis, dass ZUGFeRD auf der Empfangsseite unterstützt wird und warum die
  Ausgabeseite fehlt.
- `verfahrensdokumentation.html`: Export ist als XRechnung 3.0 benannt, Import nennt ZUGFeRD/
  Factur-X einschließlich der PDF-Extraktion, und der Satz „Eine eigene ZUGFeRD-*Ausgabe* als
  PDF/A-3 erzeugt Stackr nicht" steht ausdrücklich da.

Die übrigen Fundstellen (`rech-dashboard.js`, `rechnung.js`, `erechnung-import.js`) bleiben
unverändert richtig — sie sprechen von der Empfangspflicht oder vom Import.

## 4. Wann es sich lohnt

Der praktische Druck ist heute gering: die Empfangspflicht gilt seit 01.01.2025, die
**Versandpflicht** greift gestaffelt ab 2027, und für sie genügt XRechnung. Ein Empfänger, der
zwingend ZUGFeRD will, ist die Ausnahme.

Auslöser, die die Bewertung kippen würden:
- Häufung von Kundenanfragen nach einem menschenlesbaren PDF mit eingebetteter XML.
- Eine PDF-Bibliothek kommt ohnehin ins Projekt (z. B. für serverlose PDF-Erzeugung).
- Ein Großkunde oder eine Behörde macht ZUGFeRD zur Bedingung — dann zusammen mit der
  Leitweg-ID-Unterstützung (T6, bereits gebaut) als B2G-Paket.

Bis dahin gilt: XRechnung erfüllt dieselbe gesetzliche Pflicht, und die Bezeichnung im Produkt
sagt jetzt die Wahrheit.

---

## Stand 2026-12-15: ZUGFeRD-Ausgabe gebaut und geprüft

Das „Nicht gebaut“ oben ist **überholt**. Alter Text bleibt zur Herkunft stehen.

**Gebaut (Branch `feat/rechnungen-stufe2`)**
- `rechnungen/js/rech-zugferd.js`: PDF/A-3b mit eingebetteter `factur-x.xml` (CII, Profil EN 16931); lehnt bei fehlenden Pflichtangaben oder verletzter Regel ab (`Error.fehlend`), dann entsteht keine Datei.
- `rechnungen/js/rech-erechnung.js`: `RechErechnung.formatFuer(inv, kunde, brutto)` entscheidet das Format (`zugferd` / `xrechnung` / `pdf`); Schalter `zugferdFreigegeben` jetzt `true`.
- `rechnungen/js/rechnung-teilen.js`: PDF-Download und Teilen nutzen das Format. Bei fehlenden Angaben Rückfrage „Für eine E-Rechnung fehlen: …“, nie stilles Ersatz-PDF; Hinweis „Als E-Rechnung (ZUGFeRD) gespeichert“.
- `rechnungen/js/pdf-lader.js` (ICC-Profil), `rechnungen/js/xrechnung.js` (Profil `en16931`), `scripts/zugferd-proben.js` (Proben).
- Tests: `test/test-rechnung-zugferd.js`, `test/test-rechnung-erechnung-format.js`, `test/test-rechnung-zugferd-freigabe.js`.

**Externe Validierung (2026-12-15)**
- veraPDF 1.30.4 (demo.verapdf.org), PDF/A-3b: **Passed, 0 fehlgeschlagene Prüfungen** bei 8 Proben (muster-1, 01-standard-19-7, 02-25a-gebraucht, 03-gutschrift, 04-storno, 05-lange-liste (7 Seiten), 06-null-euro-zeile, 07-ohne-adresse-artikel).
- e-rechnung-validator.de (KoSIT-Validator 1.6.3 + Mustang 2.27.0, EN16931-Regeln 1.3.16, ZUGFeRD 2.6 / Factur-X 1.10): gültig für 01, 02 (nach Entfernen der ExemptionReason auf Zeilenebene im Profil en16931), 03, 04, 05, 06. Probe 07 nicht hochgeladen (gleicher Codepfad).
- Verbleibende Hinweise „nur Mustang“ BR-DE-15 (Buyer reference) und BR-DE-21 (XRechnung-Spezifikations-ID) gehören zur XRechnung-CIUS und gelten nicht für das Profil EN 16931.
- Probe 08 (Kleinunternehmer ohne Adresse/Steuernummer) wird vom Gate korrekt abgelehnt.

**Erneut prüfen:** `node scripts/zugferd-proben.js <ordner>`, dann die PDFs bei veraPDF-Demo und e-rechnung-validator.de hochladen. Nur Musterdaten, nie echte Rechnungen. Der Validator erlaubt 10 Prüfungen pro Tag.

**Rechtlicher Rahmen**
- E-Rechnungspflicht nur für inländische B2B-Umsätze. Ausnahmen: Rechnungen bis 250 EUR brutto (§ 33 UStDV, nicht bei § 3c / § 6a / § 13b), Kleinunternehmer (§ 34a UStDV), Privatkunden, steuerfreie Umsätze nach § 4 Nr. 8–29.
- Übergang § 27 Abs. 38 UStG: bis 31.12.2026 für alle, bis 31.12.2027 bei Vorjahresumsatz bis 800.000 EUR (mit Zustimmung des Empfängers) weiter Papier/PDF.
- Welches Format ein Beleg bekommt, entscheidet allein `RechErechnung.formatFuer`.

**Bekannte Grenze:** Die Reverse-Charge-Erkennung (§ 13b usw.) ist eine Freitext-Heuristik auf `steuerbefreiung`.

**Bewusst offen:** `verfahrensdokumentation.html` und die Rechtstexte (AGB, DSE, Landing) werden erst am Tag des Livegangs angepasst, nicht vorher.

Entscheidung 2026-12-15: Fehlen Pflichtangaben oder scheitert die Erzeugung, wird keine Datei ausgeliefert (auch kein normales PDF). Der Nutzer sieht den Grund als Meldung.
