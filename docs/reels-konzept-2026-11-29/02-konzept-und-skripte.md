# Stackr-Reels: Konzept + 10 Skripte (für Antigravity)

Entscheidungen (Jonathan, 2026-11-29): Deutsch · voll absurd · eigene Stimme lokal geklont · 10 Skripte.
Ziel: Kunden für Stackr (7-Tage-Trial, 15 €/Monat).

## 1. Konzept

**Serie:** „Stackr-Logik“. Jede Folge beweist mit todernster Scheinlogik eine absurde Geld-These.
Die ersten ~40 s sind reine Unterhaltung (Reichweite). Die letzten ~8 s kippen trocken auf Stackr,
und zwar immer im selben Satzmuster, damit es zum Running Gag wird:

> „Und das Finanzamt? Das macht Stackr. Link in der Bio.“

**Warum so:** Die Vorbilder holen 2–6 Mio Views mit genau dieser Formel. Werbung, die als Werbung startet,
wird weggewischt. Der Stackr-Schluss ist der „Twist“ und deshalb kein Abbruchgrund.

**Ablauf jeder Folge (45–60 s):**

| Zeit | Teil | Bild |
|---|---|---|
| 0–4 s | Hook-Frage | Titel als Text oben, ein Bild zur Frage |
| 4–8 s | „Hier ist warum.“ + Prämisse | Szene aufbauen |
| 8–35 s | „Erstens / Zweitens / Drittens“ | weiße Pill oben: „ZWEITENS: DIE BLASEN“ |
| 35–45 s | „Jetzt die Mathe.“ | Zahlen-Zähler läuft hoch |
| 45–52 s | Pointe | großes Bild, gelbes Highlight |
| 52–58 s | Stackr-Kipppunkt + CTA | Stackr-Logo, „Kommentiere STACKR“ |

**CTA-Varianten testen:** (a) „Folg für mehr Stackr-Logik“, (b) „Kommentiere STACKR, ich schick dir den Trial“
(höhere Interaktion, braucht DM-Automatik oder Handarbeit).

**Rechtlich:** Absurdes ist erkennbar Satire. Alles, was über **Stackr** gesagt wird, muss stimmen
(nur: Belege, Rechnungen, EÜR, 7 Tage gratis testen). Keine Steuerversprechen wie „zahlst weniger Steuern“.
Ab 2027 bei KI-Stimme/-Bild an Kennzeichnung denken (Plattform-Label „KI-generiert“ setzen).

## 2. Styleguide für Antigravity (jeder Prompt beginnt damit)

```
Erstelle ein Hochkant-Video 1080x1920, 30 fps, als animierte Szene (z. B. mit Remotion oder HTML-Canvas).
Stil: reiner schwarzer Hintergrund (#000). Alles in weißen Linien-Piktogrammen, 4 px Strich,
leichter weißer Glow. Figuren: Kopf = Kreis, Körper = Halbkreis, keine Gesichter außer Punkt-Augen.
Boden = eine dünne weiße Linie im unteren Drittel. Pro Szene eine Bühne in der Mitte.
Kapitel-Label oben mittig als weiße Pill mit schwarzer Schrift, Versalien, z. B. "ZWEITENS: DIE BLASEN".
Großer Titeltext oben in Weiß, fett, max. 2 Zeilen; ein Schlüsselwort darin gelb hinterlegt (#F5D90A).
Zahlen als Zähler, der in 1 s hochzählt. Jede 1–2 s passiert eine neue Bewegung (Pop-in, Wackeln, Zoom).
Untertitel: Wort-für-Wort mittig unten, weiß, fett.
Letzte Szene: Stackr-Logo (assets/stackr-brand/) weiß auf schwarz, darunter "7 Tage gratis testen".
Ton: Sprecher-Datei voiceover.wav, Szenen exakt auf die Zeitmarken unten schneiden. Leise Lo-fi-Musik, -24 dB.
```

## 3. Stimme (kostenlos, lokal)

**Chatterbox Multilingual** (Resemble AI, MIT-Lizenz, Deutsch, Voice-Cloning aus ~10–30 s Referenz):
Eingerichtet am 2026-11-29 in einer eigenen venv (`~/.venvs/chatterbox`, braucht numpy < 2 und `setuptools<81`,
deshalb nicht in der globalen Python-Installation). Läuft auf CPU mit etwa 17-facher Echtzeit: Ein Reel mit 55 s
dauert ca. 15 min.

1. Jonathan nimmt 20–30 s ruhig, tief und monoton auf, als WAV, in leiser Umgebung, z. B. `output/reels/stimme-referenz.wav`.
2. Pro Skript:
   ```
   & "$HOME\.venvs\chatterbox\Scripts\python.exe" scripts\reel-voiceover.py output\reels\stimme-referenz.wav 01
   ```
3. Ergebnis in `output/reels/01/`: `voiceover.wav` und `zeiten.json` (Start und Ende je Satz) → beides an Antigravity,
   Szenen auf die Zeiten aus `zeiten.json` schneiden (statt auf die groben Zeitmarken im Skript).

Ausweichlösung ohne Klon: Gemini-API-TTS (kostenloser Tarif, fertige Stimmen, z. B. „Charon“, Stilanweisung
„ruhig, trocken, deadpan“).

## 4. Die 10 Skripte

Format: `[Zeit] Sprechertext` → *Bild*

---

### 01 – Warum du mit deinem Kumpel in die Badewanne musst, um die Steuer zu sparen
**Titel:** Warum ihr ZU ZWEIT baden müsst, um reich zu werden

- [0] Warum ein Bad mit deinem Kumpel die Steuer erledigt. → *Badewanne, zwei Figuren, Blasen.*
- [4] Hier ist warum. Jede gute Idee kommt unter der Dusche. Aber die Dusche ist für eine Person. → *Dusche, eine Figur, Glühbirne.*
- [9] Erstens: das Wasser. Wasser leitet. Deine Idee fließt direkt in seinen Kopf. Kabelloses Brainstorming. → *Pill „ERSTENS: DAS WASSER“, Blitz zwischen Köpfen.*
- [17] Zweitens: die Blasen. Jede Blase ist eine Rechnung, die du noch schreiben musst. Eine Wanne hat zehntausend Blasen. → *Pill „ZWEITENS: DIE BLASEN“, Zähler 0→10.000.*
- [26] Drittens: die Quietscheente. Sie hört zu. Sie urteilt nicht. Sie ist euer Steuerberater. → *Ente mit Krawatte.*
- [33] Jetzt die Mathe. Zwei Kumpels, zehntausend Rechnungen, eine Ente. Das ist ein Konzern. → *Gleichung, Zähler zu 1.000.000.000 €.*
- [42] Nur ein Problem: Wenn ihr rauskommt, sind alle Belege nass. → *Zettel weichen auf, tropfen.*
- [48] Und das Finanzamt? Das macht Stackr. Belege abfotografieren, fertig. Link in der Bio. → *Handy fotografiert Beleg, Stackr-Logo.*

### 02 – Warum dein Kumpel ohne Steuernummer Milliardär wird
- [0] Der Kumpel, der seine Steuernummer nicht findet, wird eher Milliardär als du. → *Zwei Figuren, Vermögenszähler 55 € vs. 55 €.*
- [5] Hier ist warum. Wer seine Steuernummer nicht findet, hat zu viel Papier. Wer zu viel Papier hat, hat zu viele Kunden. → *Papierberg wächst.*
- [13] Erstens: der Papierberg. Ab drei Metern zählt er als Immobilie. → *Pill „ERSTENS: DER BERG“, Haus-Umriss um den Berg.*
- [20] Zweitens: die Suche. Er sucht jeden Tag drei Stunden. Das ist Ausdauertraining. Milliardäre machen Sport. → *Figur rennt um den Berg.*
- [28] Drittens: Er öffnet keine Briefe vom Finanzamt. Wer keine Briefe liest, hat keinen Stress. Kein Stress, längeres Leben, mehr Zinsen. → *Brief fliegt in Mülleimer.*
- [37] Jetzt die Mathe. Drei Meter Papier mal 70 Jahre Zinsen. Eine Milliarde. → *Zähler.*
- [43] Leider steht am Ende ein Mann vor der Tür. → *Figur mit Aktenkoffer klingelt.*
- [48] Und das Finanzamt? Das macht Stackr. Alles an einem Ort, auch die Steuernummer. Link in der Bio. → *Stackr-Logo.*

### 03 – Warum Kaffee to go dein Startkapital ist
- [0] Warum jeder Coffee to go dich reicher macht. → *Becher mit Dampf.*
- [4] Hier ist warum. Jeder Becher hat einen Kassenbon. Jeder Bon ist Papier. Papier ist Holz. → *Bon → Baum.*
- [11] Erstens: Nach 2.000 Kaffees besitzt du einen Wald. → *Pill „ERSTENS: DER WALD“, Bäume poppen auf.*
- [17] Zweitens: Wald ist Grundbesitz. Grundbesitzer sind reich. Das weiß jeder. → *Figur mit Krone im Wald.*
- [24] Drittens: Im Wald gibt es kein WLAN. Ohne WLAN keine Online-Shopping-Ausgaben. Nur Ersparnis. → *durchgestrichenes WLAN-Symbol.*
- [32] Jetzt die Mathe. Zweitausend Bons gleich ein Wald gleich null Ausgaben gleich unendlich Geld. → *Zähler bis ∞.*
- [40] Problem: Du musst die Bons aufheben. Zehn Jahre lang. → *Schuhkarton platzt.*
- [46] Und das Finanzamt? Das macht Stackr. Bon fotografieren, Karton wegwerfen. Link in der Bio. → *Karton in Mülleimer, Stackr-Logo.*

> Hinweis zu 03: „10 Jahre aufheben“ stimmt grob (GoBD 8 bzw. 10 Jahre); Stackr ersetzt die Aufbewahrung nur,
> wenn das ersetzende Scannen erfüllt ist. Im Video bleibt es Witz, nicht als Rechtsaussage formulieren.

### 04 – Warum zwei Freelancer in einem Bett eine GbR sind
- [0] Warum ein Bett zu zweit die beste Firmengründung ist. → *Zwei Betten, beide Figuren im selben.*
- [4] Übernachtung. Zwei Betten. Ihr nehmt beide dasselbe. → *Pfeil, zweites Bett „UNBENUTZT“.*
- [9] Erstens: das leere Bett. Fünfzig Prozent weniger Miete. Das ist Kostenmanagement. → *Pill, Zähler −50 %.*
- [15] Zweitens: drei Uhr nachts. Keiner schläft. Jede Idee klingt genial. Ihr gründet eine GbR. → *Uhr 3:00, Sprechblasen.*
- [24] Drittens: Vertrauen. Ihr teilt schon ein Bett. Eine Firma teilen ist einfach. → *Handschlag.*
- [30] Jetzt die Mathe. Null Miete, ein Bett, zwei Gründer. Eine Billion. → *Zähler.*
- [37] Am Morgen fragt einer: Wer macht eigentlich die Buchhaltung? Stille. → *Beide schauen weg, Grille zirpt.*
- [44] Stackr. Mehrere Firmen, ein Konto. Link in der Bio. → *Stackr-Logo.*

### 05 – Warum Kassenbons im Portemonnaie dich schützen
- [0] Warum dein Portemonnaie voller Bons dich unbesiegbar macht. → *Dickes Portemonnaie.*
- [4] Erstens: Dicke. Ab fünf Zentimetern hält es eine Kugel auf. → *Pill, Pfeil prallt ab.*
- [11] Zweitens: Taschendiebe greifen rein, finden nur Bons, verlieren den Glauben ans Verbrechen. → *Dieb mit Bon-Lawine, Tränen.*
- [20] Drittens: Du sitzt schief. Schiefe Haltung, du siehst gefährlich aus. Niemand verhandelt mit dir. → *Figur kippt, Gegner flieht.*
- [29] Jetzt die Mathe. Fünf Zentimeter Bons, null Diebstahl, hundert Prozent Respekt. → *Zähler.*
- [36] Nur der Rücken. Der Rücken sagt Nein. → *Figur, roter Blitz am Rücken.*
- [42] Und das Finanzamt? Das macht Stackr. Bon scannen, Portemonnaie auf Normalgewicht. Link in der Bio. → *Portemonnaie schrumpft, Stackr-Logo.*

### 06 – Warum deine Oma die beste Buchhalterin der Welt ist
- [0] Warum deine Oma mehr über Steuern weiß als dein Steuerberater. → *Oma mit Strickzeug.*
- [4] Erstens: Sie hat jeden Kassenbon seit 1974. In einer Keksdose. → *Pill, Dose öffnet sich, Bons fliegen.*
- [12] Zweitens: Sie rechnet im Kopf. Schneller als Excel. Excel stürzt ab, Oma nicht. → *Laptop raucht, Oma ruhig.*
- [20] Drittens: Sie sagt bei jedem Kauf: Brauchst du das wirklich? Das ist Liquiditätsplanung. → *Sprechblase.*
- [28] Jetzt die Mathe. Fünfzig Jahre Keksdosen gleich achtundvierzig Dosen gleich eine Bank. → *Zähler, Dosen stapeln sich zu Bank.*
- [36] Problem: Oma hat keine Zeit. Sie hat Bingo. → *Oma rennt weg, Bingo-Kugel.*
- [41] Ohne Oma? Stackr. Belege, Rechnungen, EÜR. Link in der Bio. → *Stackr-Logo.*

### 07 – Warum dein Kühlschrank ein Steuerbüro ist
- [0] Warum dein Kühlschrank dein Steuerbüro sein sollte. → *Kühlschrank mit Magneten.*
- [4] Erstens: Magnete. Ein Magnet hält einen Beleg. Hundert Magnete, hundert Belege. Ein Archivsystem. → *Pill, Zettel poppen auf die Tür.*
- [12] Zweitens: Kälte. Kalte Belege verblassen langsamer. Das ist Wissenschaft. → *Thermometer, Schneeflocke.*
- [19] Drittens: Du gehst zwanzig Mal am Tag zum Kühlschrank. Zwanzig Mal Buchhaltung. Ohne es zu merken. → *Zähler 1→20, Figur läuft hin und her.*
- [28] Jetzt die Mathe. Zwanzig Besuche mal 365 Tage. Siebentausend Buchhaltungssitzungen. Du bist Steuerberater. → *Diplom poppt auf.*
- [37] Dann öffnest du die Tür. Alles fliegt raus. → *Zettel-Explosion.*
- [42] Und das Finanzamt? Das macht Stackr. Kühlschrank wieder für Käse. Link in der Bio. → *Käse, Stackr-Logo.*

### 08 – Warum du deine Rechnungen schreien lassen solltest
- [0] Warum unbezahlte Rechnungen nachts schreien. → *Rechnung mit offenem Mund, Mond.*
- [4] Erstens: Jede unbezahlte Rechnung wird älter. Ab dreißig Tagen kriegt sie schlechte Laune. → *Pill, Rechnung kriegt Falten, Zähler Tag 1→30.*
- [12] Zweitens: Sie trifft andere unbezahlte Rechnungen. Sie gründen eine Gewerkschaft. → *Rechnungen mit Schildern.*
- [20] Drittens: Sie streiken. Dein Konto steht still. → *Konto-Symbol mit Schloss.*
- [27] Jetzt die Mathe. Zehn Rechnungen, eine Gewerkschaft, null Euro. → *Zähler.*
- [33] Du kannst sie beruhigen. Mit einer Mahnung. → *Figur streichelt Rechnung.*
- [38] Stackr zeigt dir, wer noch nicht bezahlt hat. Und schreibt die Mahnung. Link in der Bio. → *Stackr-Logo.*

> Vor Veröffentlichung prüfen, ob die Mahnfunktion in Stackr live ist, sonst Satz streichen.

### 09 – Warum Freelancer nie Urlaub machen dürfen
- [0] Warum Freelancer am Strand reicher werden als im Büro. → *Figur mit Laptop unter Palme.*
- [4] Erstens: Sand. Sand ist Silizium. Aus Silizium baut man Chips. Du sitzt auf Kapital. → *Pill, Sandkorn wird Chip.*
- [12] Zweitens: die Sonne. Solarstrom. Dein Laptop lädt kostenlos. Keine Stromkosten. → *Sonne, Blitz in Laptop.*
- [19] Drittens: Kunden glauben, du bist im Ausland. Das ist international. International verdoppelt den Preis. → *Preisschild 50 € → 100 €.*
- [28] Jetzt die Mathe. Strand mal Sonne mal internationaler Preis. Eine Million. → *Zähler.*
- [35] Dann kommt eine Welle. Und nimmt den Ordner mit. → *Welle, Ordner schwimmt weg.*
- [41] Und das Finanzamt? Das macht Stackr. Auf dem Handy, auch am Strand. Link in der Bio. → *Handy, Stackr-Logo.*

### 10 – Warum dein Steuerordner ein Lebewesen ist
- [0] Warum dein Steuerordner lebt. → *Ordner mit Punkt-Augen.*
- [4] Erstens: Er wächst. Jedes Jahr. Ohne dass du ihn fütterst. → *Pill, Ordner wird dicker, Zähler 2024→2026.*
- [11] Zweitens: Er versteckt sich. Immer genau dann, wenn du ihn brauchst. → *Ordner hinter Sofa.*
- [18] Drittens: Er riecht Angst. Im Mai wird er doppelt so schwer. → *Kalender Mai, Gewicht ×2.*
- [26] Jetzt die Mathe. Ein Ordner, drei Jahre, zweitausend Seiten. Das ist kein Ordner mehr. Das ist ein Haustier. → *Ordner mit Leine.*
- [35] Haustiere brauchen Liebe. Du hast keine Zeit. → *Ordner weint.*
- [40] Lass ihn frei. Stackr. Alles digital, alles an einem Ort. Link in der Bio. → *Ordner fliegt als Vogel weg, Stackr-Logo.*

## 5. Pipeline (Lehre aus Reel #2 und #7)

1. **Skript** – Claude, aus diesem Dokument oder neu nach der Formel.
2. **Stimme** – Chatterbox lokal mit Jonathans Referenz → `voiceover.wav`.
3. **Video** – Antigravity: Styleguide + Skript + `voiceover.wav`.
4. **Freigabe** – Jonathan schaut jedes Video an. Nichts geht ohne Freigabe live.
5. **Posten** – TikTok + Reels, Label „KI-generiert“ setzen.
6. **Auswerten** – nach 7 Tagen: Views, Kommentare „STACKR“, Trial-Starts über UTM-Link in der Bio
   (`?utm_source=tiktok&utm_campaign=reel-01`). Gewinner-Hooks → nächste 10 Skripte.

Später als Skill bauen (`stackr-reel`), damit Schritt 1–3 aus einem Satz entsteht.
