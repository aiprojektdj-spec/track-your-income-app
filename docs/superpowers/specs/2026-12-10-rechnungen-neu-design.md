# Rechnungen neu: Design (2026-12-10)

Alle Punkte unter „Entschieden“ hat der User im Gespräch beantwortet. „Vorschlag“ stammt von Claude
und ist noch nicht ausdrücklich bestätigt. Den gezeichneten Entwurf (Liste, PC-Formular, Handy in drei Schritten) hat der User am 2026-12-11 abgenommen ("passt alles so").

## Warum

Alle vier stören: Schreiben dauert zu lange, kein Weg vom Verkauf zur Rechnung, unübersichtlich,
sieht nicht gut aus. Das Ergebnis muss sich einfach auf dem Gerät speichern lassen. Am Handy und am
PC einfach zu bedienen.

## Entschieden

- **Zielgruppe:** alle; jeder sieht nur die Felder zu seiner Einstellung (§19, Regel, §25a, B2B).
- **E-Rechnung wie Lexware, nach Gesetz,** ohne Formatwahl: privat = PDF, inländische Firma =
  ZUGFeRD, Behörde mit Leitweg-ID = XRechnung.
- **Start:** am Verkauf und im Lager (auch mehrere Artikel); zusätzlich zuschaltbar automatischer
  Entwurf je Verkauf.
- **Dokumentarten:** eine Liste, ein Knopf „Neu“ (Rechnung/Angebot). Angebot per Klick zu Rechnung.
  Storno, Korrektur, Mahnung an der betroffenen Rechnung. „Wiederholen“ als Schalter.
- **PDF:** drei Vorlagen (schlicht, modern, klassisch) mit Logo und Farbe.
- **Versand:** Speichern und Teilen (Handy: Teilen mit Anhang; PC: Mailtext vorbereitet).
  Mailversand durch Stackr kommt später.
- **Bezahlt:** Bankimport hakt automatisch ab, sonst von Hand.
- **Bestand:** alte Rechnungen unverändert, Nummern laufen lückenlos weiter; Nummernformat darf ab
  einem Stichtag einmal geändert werden.
- **PDF-Technik (Weg 1):** `pdf-lib` 1.17.1 (npm „pdf-lib“, ~520 KB), `fontkit.umd.min.js` 1.1.1
  (npm „@pdf-lib/fontkit“, ~750 KB), Inter `.ttf` (offizielles Inter-Release auf GitHub, ~1 MB).
  Download vom User freigegeben. Vendored in `js/vendor/` mit SHA-256 in `VERSIONS.md`, kein
  `npm install`, erst beim Speichern geladen.
- **Umfang:** Stufe 1 und 2 werden gebaut, Stufe 3 später.

## Stufen

1. Neue Liste und neues Formular, PDF mit einem Klick, drei Vorlagen, Rechnung aus Verkauf/Lager,
   Nummernformat.
2. ZUGFeRD, automatische Entwürfe, automatisches Abhaken beim Bankimport.
3. (später) Stackr verschickt Mails selbst.

## Oberfläche (Entwurf)

- Reiter: **Rechnungen · Kunden · Einstellungen**. Produkte, Protokoll, Testrechnung, automatische
  Entwürfe und Nummernformat unter Einstellungen. „E-Rechnung öffnen“ als kleiner Knopf neben „Neu“.
- Liste: Filter Alle / Entwürfe / Offen (Summe) / Überfällig (Summe) / Bezahlt, Suche. Je Zeile:
  Nummer, Kunde, Betrag, Status, Aktionen (PDF, Teilen, Mehr; überfällig: „Mahnen“; Entwurf:
  „Weiter“, Löschen).
- Formular PC: links Kunde, Artikel (aus dem Lager / freie Zeile), eingeklappt „Datum, Zahlungsziel,
  Texte“, Schalter Wiederholen, „Als Entwurf“ / „Fertigstellen“; rechts Live-Vorschau mit
  Vorlagenwahl.
- Handy: drei Schritte „Wer?“, „Was?“, „Fertig?“, danach Speichern und Teilen.
- Akzent `#E8FF4A`.

## Vorschläge von Claude (am 2026-12-11 geklärt)

- **Entwurf ohne Nummer**, löschbar; Nummer erst beim Fertigstellen. (bestätigt)
- **Automatische Entwürfe je Verkauf: von Anfang an AN**, abschaltbar in den Einstellungen. (User entschied gegen Claudes Vorschlag „anfangs aus"). Annahme: Entwürfe haben eigenen Filter und zählen nicht in Summen.
- **Auto-Abhaken nur eindeutig:** Betrag + Rechnungsnummer im Zweck, oder genau eine offene Rechnung mit Betrag und Name. Sichtbar, rücknehmbar, protokolliert. (bestätigt)
- **Aus bezahltem Verkauf = sofort „bezahlt"; „Teilen" setzt „versendet"**, beides mit einem Klick rücknehmbar. (bestätigt)
- **„Gutschrift" behält den Namen** (nicht „Rechnungskorrektur"). (User entschied gegen Claudes Vorschlag)
- Keine heutige Funktion fällt weg (XRechnung, Teilzahlung, E-Rechnung-Empfang usw.).
- Vorschau (HTML) und PDF aus derselben Layout-Beschreibung.

## Nicht verhandelbar

- GoBD: festgestellte Rechnungen nur per Storno; lückenlose Nummern.
- Eine Rechnung zu einem gebuchten Verkauf bucht die Einnahme **nicht** ein zweites Mal
  (`Store.createSaleFromInvoice` beachten).
- Keine weitere Abhängigkeit ohne Rückfrage. CSP je Route in `vercel.json`.
- Server-Umbau (`plan/server-umbau-2026-10-22.md`): R9 nicht live. Muss local-first und mit Server
  laufen; Server vergibt dort Nummern (`nummer_ziehen`), Entwürfe dürfen keine ziehen.
- Gesetzeswerte in Jahresfunktionen; neue Logik in Fachmodule, nicht in `app.js`/`store.js`/`lager.js`.

## Vor dem Plan zu prüfen

- Gesetzestext: Ausnahmen der Ausstellungspflicht (Kleinunternehmer, Kleinbeträge, Privatkunden),
  Fristen 2027/2028.
- ZUGFeRD braucht PDF/A-3 (ICC-Profil, XMP, `AFRelationship`) und Validator-Prüfung, siehe
  `plan/erechnung-zugferd-2026-08-12.md`. Ein ZUGFeRD, das die Prüfung nicht besteht, wird nicht
  ausgeliefert. Woher das ICC-Profil kommt, ist offen (Download = Rückfrage).
- Am 2026-12-10 lagen uncommittete Änderungen in `rechnungen/index.html` und `rechnungen/js/app.js`
  (fremde Session). Vor dem Bauen abstimmen.

## Was dem Builder überlassen ist

Dateiaufteilung, Reihenfolge innerhalb der Stufen, Tests, Details der drei Vorlagen.
