# Cockpit Resell vs. Stackr — Vergleich (2026-12-18)

Quelle Cockpit: öffentliche Startseite und Plan-Seite (`/simulation/parcours.html`) von cockpitresell.com, nur gelesen, kein Login, nichts eingetragen. Quelle Stackr: Code (`js/`, `api/`, Root-HTML), nicht Plandateien. Die FAQ-Antworten waren auf der Seite nur gekürzt lesbar. Details dazu sind unsicher.

## Was Cockpit Resell ist

**„Die KI, die dein Vinted verkauft und steuert“.** Es ist ein Verkaufs-Automatisierungstool für Vinted und keine Buchhaltung. Es besteht aus einer Chrome-Erweiterung, die im Browser des Nutzers auf dessen eigenem Vinted-Konto arbeitet, und einer iPhone-App (iOS 17+, kein Android). Der Rechner muss dafür eingeschaltet bleiben.

- **Zielgruppe:** Vinted-Vielverkäufer und Reseller (Kleiderschrank-Shops). Eigene Angabe: +70.000 verfolgte Verkäufe, +65.000 Anzeigen, +340 Shops.
- **Preis:** Es gibt ein kostenloses Konto (nur E-Mail und Passwort, keine Karte) mit 100 KI-Fotos gratis. **Pro kostet 29,99 €/Monat**, ohne Bindung. Pro enthält:
  - 1.000 KI-Anzeigen pro Monat
  - unbegrenztes automatisches Veröffentlichen und Neueinstellen
  - automatische Maße
  - automatisches Foto-Sortieren
  - KI-Agent für Käufer-Antworten
  - Nachrichten an Favoriten
  - Verwaltung der Verkäufe
  - 3 Vinted-Konten
  - Chat-Support in 4 Std.
  - iPhone-App
- **Mehrsprachig:** FR (Hauptsprache), EN, DE, IT, ES.

### Funktionen

1. **Foto zur Anzeige:** Fotos werden ungeordnet hochgeladen. Die KI gruppiert sie pro Artikel und erkennt Marke, Kategorie und Größe. Sie schreibt Titel und Beschreibung, schlägt den Preis vor und misst per iPhone-Foto (Pro-Modelle mit LiDAR) die Maße. Veröffentlicht wird über die Chrome-Erweiterung auf Vinted.
2. **Neueinstellen:** Liegengebliebene Anzeigen werden automatisch neu eingestellt, damit sie wieder nach oben rücken.
3. **KI-Agent:** Er beantwortet Käuferfragen und verhandelt Gegenangebote innerhalb der vom Nutzer gesetzten Preise (Mindestpreis).
4. **Favoriten-Nachrichten:** Nutzer, die einen Artikel favorisiert haben, werden automatisch angeschrieben.
5. **Verkäufe-Übersicht:**
   - Monatsumsatz und Tagesumsatz
   - Liste mit Titel, Marke, Käufer und SKU
   - Status: Vorzubereiten, Versendet, Abgeschlossen, Rücksendungen
   - Push-Meldung bei jedem Verkauf
   - Versandlabels
   - „Marge und MwSt. aktuell – ohne Tabelle“
   - Umsatz der letzten 30 Tage („Zahlen“)
6. **Lieferant:** „Lieferant inklusive“ und „Auf dem PC zu finden“ stehen im Plan. Was damit genau gemeint ist, bleibt unklar (Sourcing?).
7. **Nicht erkennbar:** Buchhaltung, EÜR, Belege und Rechnungen, DAC7, Steuererklärung, Kleinunternehmer-Logik und DATEV. Die „MwSt.“ taucht nur als Randnotiz bei den Verkäufen auf.

## Vergleichstabelle

Aufwand grob: S = Tage, M = 1–2 Wochen, L = mehrere Wochen.

| Funktion Cockpit | In Stackr vorhanden? (Code) | Lücke | Aufwand | Passt zur Chrome-Extension-Planung |
|---|---|---|---|---|
| Verkäufe-Liste mit Status und Käufer (Vorzubereiten, Versendet, Abgeschlossen, Rücksendungen) | Teilweise. Verkaufserfassung mit Plattform `Vinted` (`js/lager.js`, `js/buchungen.js`), Status frei editierbar (`Store.getLagerStatusListe`), Retouren in `js/retouren.js`. Automatischer Zufluss fehlt. Es gibt nur manuellen Import (`js/import-lager.js`, Excel/JSON) und Shopify (`api/shopify-*`, `js/shopify-import.js`). | Kein automatischer Vinted-Verkaufsabruf. Verkäufe müssen von Hand oder per Datei rein. | M, mit dem Format-Validator (`api/_verkauf-format.js`) und der Eingangs-Migration schon vorbereitet | **Ja, Kern.** Entspricht dem lesenden Verkaufs-Import der Extension (Spec 2026-12-13). |
| Einkäufe/Käufer-Seite von Vinted lesen | Eigenbeleg-Modul vorhanden (`js/import-eigenbelege.js`). Kein Vinted-Einlesen. | Privatankäufe und Eigenbelege sind nicht aus Vinted befüllt. | M | **Ja.** Die Spec nennt „Verkäufe und Einkäufe“, nur lesend. |
| Gewinn/Marge pro Artikel | **Ja.** Netto-Gewinn live im Lager (`js/lager.js` ~Z. 475), Margenbesteuerung §25a, Pauschalmarge 30 %, Gebühren, Versand. | Kein Gewinn-Feed aus importierten Vinted-Daten. Die Rechenlogik steht, nur die Datenzufuhr fehlt. | S bis M | Folgt automatisch, sobald der Import da ist. |
| Umsatz heute / Monat, „Zahlen“ | Ja. Dashboard (`js/dashboard.js`), Statistiken (`js/statistiken.js`), EÜR (`js/euer.js`). | Keine reseller-spezifische Tagesansicht. | S | Nebeneffekt. |
| MwSt./Steuer-Status der Verkäufe | **Stackr-Stärke.** USt-Voranmeldung, Differenzbesteuerung, Kleinunternehmer, OSS, DATEV, GoBD. | Gegenüber Cockpit kein Mangel, sondern ein Vorsprung. | – | Argument für die Positionierung („Cockpit verkauft, Stackr bucht“). |
| Lager/SKU/Bestand | Ja. `js/lager.js` (2.850 Zeilen), `js/materiallager.js`, `js/bestandscheck.js`, eigene Artikelnummern. | Anzeigen-Zuordnung (Vinted-Artikel-ID/URL zu Lagerartikel) fehlt. | S bis M | **Ja.** Beim Import den Vinted-Artikel auf eine SKU matchen. |
| Foto pro Artikel | Ja, einzelnes Foto je Lagerartikel (`p.foto`, Base64). | Keine Mehrfachfotos, keine Gruppierung. | M | Eher nein. |
| KI-Foto zu Anzeige (Titel, Beschreibung, Preis, Marke, Größe) | **Nein.** Beleg-OCR läuft lokal (`tesseract.js`). | Komplette Funktion fehlt. | L, und **Regel 12: kein externer KI-Dienst ohne Rückfrage** (AI Act Art. 50, DSE, AVV) | Nein. Das ist eine andere Produktkategorie (Listing-Tool). |
| Automatisches Veröffentlichen/Neueinstellen auf Vinted | Nein. | Fehlt. Es braucht Schreibzugriff auf Vinted, bei Vinted nicht erlaubt und mit hohem Kontorisiko. | L, plus Risiko | **Nein.** Die Spec legt die Extension auf „nur lesend“ fest. |
| KI-Agent für Käufer-Antworten und Gegenangebote | Nein. | Fehlt. Würde Vinted-Nachrichten schreiben. | L, KI-Dienst nötig | Nein (Außerhalb der Buchhaltung). |
| Nachrichten an Favoriten | Nein. | Fehlt. | M | Nein. |
| Automatische Maße per iPhone/LiDAR | Nein. | Fehlt, native App nötig. | L | Nein. |
| Versandlabels | Nein. Es gibt keinen Versand-Code. Retouren und Versandkosten werden nur gebucht. | Fehlt. | M bis L | Nein. |
| iPhone-App | Nein, nur Web (PWA?). Nicht geprüft. | Keine Mobile-App. | L | Nein. |
| Push bei Verkauf | Nein (kein Push-Code gefunden). | Fehlt. | M | Optional später. |
| Mehrere Konten (3 Vinted-Konten) | Teilweise. Mehrere Firmen (`js/companies.js`), aber nicht je Vinted-Konto. | Mehrere Vinted-Konten pro Firma importieren. | S | Beim Import `Quelle`/`Konto` im Datenformat mitführen. |
| DAC7-Übersicht, Plattformmeldung | Nur als Ratgeber (`dac7-reseller-plattformmeldung.html`, Akademie). Kein Rechner in `js/`. | Ein DAC7-Zähler (Schwellen 30 Verkäufe/2.000 €) ist noch Content, kein Feature. Es läuft eine Session `dac7-zaehler`. | S bis M | **Ja.** Importierte Verkäufe füttern den Zähler. Cockpit hat nichts Vergleichbares. |

## Die wichtigsten Erkenntnisse

1. **Kein direkter Konkurrent, sondern Nachbar.** Cockpit automatisiert das *Verkaufen* (Anzeigen, Antworten, Neueinstellen, iPhone-App). Stackr macht das *Buchen und Versteuern*. Cockpit kennt weder EÜR, Differenzbesteuerung, DAC7 noch DATEV. Die Lücke in Stackr ist nicht die KI, sondern der **automatische Verkaufszufluss aus Vinted**. Genau den liefert die geplante lesende Extension.
2. **Preisanker 29,99 €/Monat** bei Cockpit gegenüber 15 €/Monat bei Stackr (135 €/Jahr). Eine Reseller-Kundin mit beiden Tools zahlt rund 45 €/Monat. Das spricht gegen ein Feature-Wettrennen (KI/Neueinstellen) und für „kombinierbar“. Ein Hinweis auf Cockpit-Export wäre denkbar, falls Cockpit überhaupt einen anbietet. Das ist nicht geprüft.
3. **Nicht nachbauen:** Auto-Veröffentlichen, Neueinstellen, KI-Agent und Favoriten-Nachrichten schreiben auf Vinted und verstoßen vermutlich gegen deren AGB. Außerdem brauchen sie einen externen KI-Dienst (CLAUDE.md Regel 12) und sind eine andere Produktkategorie. Die Extension bleibt „nur lesend“, siehe Spec. Mitnehmen sollte man dagegen zwei Dinge. Das eine ist die Verkaufsliste mit Status, Käufer und SKU (als Import-Format). Das andere ist die Einrichtung „in 5 Minuten“ (Extension installieren und Konto verbinden), also ein sehr kurzer Onboarding-Pfad für die Extension.

## Unsicherheiten

- Die FAQ-Antworten, die Datenschutzseite und die Nutzungsbedingungen von Cockpit sind nicht gelesen. Ob Cockpit einen Export oder eine API hat, ist unbekannt.
- Preise stammen nur aus der Plan-Seite. Weitere Stufen oder ein Jahresrabatt sind möglich.
- Ob Stackr Push-Meldungen oder eine PWA hat, wurde nur per Stichwortsuche geprüft, nicht vollständig.
