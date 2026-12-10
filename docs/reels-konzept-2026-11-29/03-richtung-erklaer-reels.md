# Richtung „ruhiger Erklär-Reel“ (2026-12-05)

Entwurf nach drei neuen Vorbildern von Jonathan. Noch nicht freigegeben; ersetzt bei Freigabe
Konzept und Styleguide aus `02-konzept-und-skripte.md` (absurde „Stackr-Logik“).

## Vorbilder

| Account | Länge | Aufrufe | Likes | Gespeichert | Hook |
|---|---|---|---|---|---|
| krynoth_11 | 69 s | 148 Tsd. | 17,3 % | 3,5 % | „Looking rich and being rich are not the same thing.“ |
| jessmakesai (Millionär) | 224 s | 310 Tsd. | 22,7 % | 7,0 % | „You can also be a millionaire at 20.“ |
| jessmakesai (Aufschieben) | 190 s | 225 Tsd. | 16,2 % | 4,0 % | „Why do highly intelligent people wait until the last minute?“ |

(Quoten = Anteil an den Aufrufen, Stand 2026-12-05.)

## Gemeinsame Formel

1. **Satz 1 ist eine These oder Warum-Frage** über die Zuschauer selbst. Kein Intro, kein Logo.
2. **Gegenintuitive Auflösung:** „Nicht weil …, sondern weil …“.
3. **Beleg:** Name, Studie oder Rechnung.
4. **Einwand vorwegnehmen:** „Jetzt denkst du …“, „Aber Achtung …“.
5. **Schlusssatz zum Merken**, nimmt den Hook wieder auf. Das bringt das Speichern.

Kurze Sätze, ein Gedanke pro Satz, rund 140 Wörter pro Minute, ruhiger Erzähler, kein Witz.

## Optik

- Schwarz, nur Weiß und Grau, weicher Glow. Keine Akzentfarbe (Gelb entfällt).
- Immer dieselbe Figur (Kopf-Kreis, Körper-Kapsel) auf Boden- oder Zeitlinie.
- Pro Satz genau ein Bildobjekt: Uhr, Podest, Kurve, Gebäude, Zähler, Baum.
- Text synchron zum Sprecher, Wörter blenden grau → weiß ein; das Schlüsselwort groß und unterstrichen.
- Viel Leerraum, optional Lichtkegel auf die Figur.

## Übertragung auf Stackr

- Deutsch, 60–75 s (kurz anfangen, 3 Minuten erst wenn die Haltequote stimmt).
- Publikum: Selbstständige und Reseller. Themen: Geld behalten, Überblick, Fristen.
- Stackr höchstens ein Satz am Ende, über Stackr nur: Belege, Rechnungen, EÜR, 7 Tage gratis.
- **Keine erfundenen oder ungeprüften Zahlen.** Die Vorbilder nennen teils Werte ohne Quelle
  („23 % kreativer“). Jede Steuerzahl wird vor Veröffentlichung gegen das Gesetz geprüft.
- Label „KI-generiert“ setzen.

### Styleguide-Prompt für Antigravity

```
Hochkant 1080x1920, 30 fps. Reiner schwarzer Hintergrund, nur Weiss und Grautoene, weicher Glow.
Eine wiederkehrende Figur (Kopf = Kreis, Koerper = Kapsel) auf einer duennen Bodenlinie.
Pro Satz genau ein neues Bildobjekt in duennen weissen Linien, sanft einblenden, viel Leerraum.
Sprechertext oben synchron: Woerter wechseln von Grau auf Weiss, Schluesselwort gross und unterstrichen.
Keine Gesichter, keine Farben, keine Emojis, keine harten Effekte. Leise ruhige Flaeche als Musik.
Szenenschnitte nach zeiten.json.
```

## Ablauf je Folge (ergänzt 2026-12-09)

Angeregt durch Dominik Lebersorger, „Sind KI Shorts ein Moneyglitch?“
(youtu.be/gwfOhN_Xbv0, gesponsert, ohne eigene Reichweitenzahlen).

1. Idee aus echten Fragen (Reseller-Foren, Reddit). **Freigabe 1.**
2. Skript schreiben.
3. **Prüfschritt** durch einen zweiten, unabhängigen Prüfer (Mensch oder zweiter KI-Lauf):
   Trägt Satz 1? Welches Wort kann weg? Wo springt man ab? Stimmt jede Steuerzahl mit dem Gesetz?
   Zurück zu 2, bis nichts mehr offen ist. **Freigabe 2.**
4. Produktion mit **J-Cuts:** Der Ton der nächsten Szene beginnt kurz vor dem Bildwechsel.
5. Kein Autopilot, nichts geht ohne beide Freigaben raus.

Dazu einmal festlegen: Figurenblatt und eine feste Stimme.

## Tempo-Test mit der Pilotfolge

Gleicher Text, gleiche Stimme, zwei Fassungen:

- **A (ruhig):** ein Bildobjekt pro Satz.
- **B (dicht):** alle 1–2 Sekunden eine neue Einblendung, Optik sonst wie A.

Verglichen werden Haltequote und gespeichert pro Aufruf. Die bessere Fassung wird Standard.

## Pilotfolge: „Umsatz ist nicht dein Geld“ (VERWORFEN, 2026-12-10)

> **Nicht produzieren.** Totes Konzept, am 2026-12-05 durch „Die Umsatz-Falle“ ersetzt
> (`output/reels/umsatz-falle/`). Das Skript unten bleibt nur zur Herkunft stehen.
>
> Achtung, gilt auch für „Die Umsatz-Falle“: 5.000 € bzw. 3.000 € im Monat liegen aufs Jahr über
> der Kleinunternehmergrenze (§ 19 UStG, 25.000 € Vorjahresumsatz). Ohne den Status ginge noch
> Umsatzsteuer ab. Vor dem Posten die Zahlen anpassen.

| Sprechertext | Bild |
|---|---|
| Viel Umsatz und viel Geld sind nicht dasselbe. | Figur zwischen zwei Stapeln |
| Nicht wegen dem, was reinkommt. Sondern wegen dem, was bleibt. | ein Stapel schrumpft |
| Stell dir zwei Reseller vor. | zweite Figur |
| Der erste macht 5.000 Euro Umsatz im Monat. | Zähler 5.000 |
| Der zweite nur 3.000. | Zähler 3.000 |
| Du denkst, der erste verdient mehr. | erste Figur aufs Podest |
| Aber er zahlt 3.800 Euro für Ware, Versand und Gebühren. | Blöcke fallen vom Stapel |
| Ihm bleiben 1.200. | Zähler 1.200 |
| Der zweite zahlt 1.200. Ihm bleiben 1.800. | Podest wechselt |
| Weniger Umsatz. Mehr Geld. | großes Wort „BLEIBT“ |
| Und davon will später noch das Finanzamt einen Teil sehen. | Teil wird grau |
| Das Problem: Die meisten kennen ihren Gewinn erst im nächsten Jahr. | Kalender blättert |
| Dann ist das Geld oft schon weg. | leere Hand |
| Schreib deshalb jeden Beleg sofort auf. Nicht im Mai. | Beleg wandert in einen Ordner |
| Stackr macht daraus Rechnungen, Belege und deine EÜR an einem Ort. | schlichtes Logo |
| Umsatz zeigt, wie beschäftigt du bist. Gewinn zeigt, was dir bleibt. | Figur, ein Stapel |

Die Zahlen sind ein frei gewähltes Rechenbeispiel und werden im Video als „Beispiel“ eingeblendet.

## Weitere Themen

1. Warum dein Kontostand dich anlügt (Rücklage für Steuern)
2. Warum Selbstständige im Mai Panik bekommen (Belege laufend statt gesammelt)
3. Die Grenze, die viele Kleinunternehmer zu spät bemerken (§19 UStG, vorher prüfen)
4. Warum eine offene Rechnung kein Geld ist
5. Der teuerste Kassenbon ist der verlorene
