# Stackr Reseller Academy – Bauplan Phase 0 und 1

Einzige Wahrheit für die Academy-Arbeit im Stackr-Repo. Stand immer gegen den Code prüfen.
Koordination: Hauptsession „Stackr Reseller Academy Phase 0/1“ (2026-11-26). Teil-Sessions auf Sonnet,
je eigener Worktree/Branch, **nichts pushen** (Push auf master veröffentlicht).

Stand: 2026-11-27, gegen Code geprüft (master 030ad3c; drei Branches je 172–173 Tests grün, untereinander konfliktfrei).

## Pakete

| WP | Inhalt | Status | Besitzer | Dateien | Commit |
|---|---|---|---|---|---|
| WP0 | Kursseite `reseller-academy.html` + `css/reseller-academy.css`, CSP-Route, Alt-Domain-Weiterleitung | **fertig, geprüft** (Branch `claude/gifted-dubinsky-00c0c2`, gemergt 2026-11-27) | academy-seiten | `reseller-academy.html`, `css/reseller-academy.css`, `vercel.json`, Tests Weiterleitung | dde20ee |
| WP1 | Dubletten, Zeilennummer+Grund, Fehlerdatei, Periodensperre | **erledigt** für 5 CSV-Importe (Pakete 0–2, 6, 7, 9) | – | `js/import-*.js` | 8c95efe, 7d05106, 701b7b1, 9a26369, c411497, 39eca76 |
| WP1-Rest | Excel-Vorlage-Import: Periodensperre + Bericht (Fachmodul); Schalter „alle Dubletten“ | **fertig, geprüft** (Branch `claude/focused-mcnulty-0e7990`, gemergt 2026-11-27) | import-rest | `js/import-excel-vorlage.js` (neu), `js/app.js` (nur Block), `js/import-lager.js`, Tests | 52aef6e |
| WP2 | Format-Doku | Doku **erledigt** (`docs/IMPORT-FORMATE.md`); Seite + statische Vorlage **fertig, geprüft** (Branch `claude/gifted-dubinsky-00c0c2`) | academy-seiten | `import-formate.html`, `vorlagen/stackr-lager-vorlage.csv`, `test/test-vorlage-statisch.js` | d0f49dd |
| WP3 | Lagerort, Kategorie, Tags, Notizen, Gebühr EUR | **erledigt** (Pakete 3, 4) | – | – | a052512, 0baa454 |
| WP3-Rest | Zustand, Einkaufsnebenkosten | **zurückgestellt** (Datenmodell-Änderung; Steuerwirkung Nebenkosten auf EÜR/Wareneinsatz klären) | – | – | – |
| WP4 | Einkaufs-CSV, Ausgaben-CSV, Lager-Export Rundlauf, Eigenbeleg-CSV | **erledigt** (Pakete 5–9) | – | – | bc67ab2, 54fae25, 9a26369, c411497, 39eca76 |
| WP5 | Spike Bonus Variante B → ADR-0003 (proposed; Mechanik durch 23c11d8 überholt) | **Entwurf fertig** (Branch `claude/objective-euler-d79816`), 18 Aussagen unbelegt | bonus-spike | `docs/decisions/0003-bonus-codes-variante-b.md`, `docs/decisions/README.md` | cb71bc5 |
| WP6 | Bonus-Seite `stackr-bonus.html` (noindex, ohne Code, Bedingungen als Platzhalter) | **fertig, geprüft**, Bedingungen als Platzhalter | academy-seiten | `stackr-bonus.html`, `vercel.json` | fefbffa |
| WP7 | Verifikation, Gesamtbericht | **geprüft 2026-12-03, Befunde offen** (s. „WP7 Ergebnis“) | Koordination | dieser Bauplan | – |
| ADR KI | Schnittstelle für KI-Automatisierung | **erledigt** als ADR-0002 (proposed) | – | `docs/decisions/0002-*.md` | e8d15c9 |

Dateibesitz: `vercel.json` nur academy-seiten. Importcode (`js/import-*.js`, `js/app.js`-Importblock) nur import-rest.

## WP7 Ergebnis (2026-12-03, gegen origin/master 1b97f4e)

**In Ordnung:** Preise 49/149/299 € und „36 Monate ab Kauf, Einmalkauf ohne Abo“ (einzige Fundstelle
`reseller-academy.html:113/123/133/146`); alle drei Seiten `noindex`, nicht in `sitemap.xml`, von keiner anderen
Seite verlinkt, keine Checkout-Links; CSP je Route in `vercel.json` (plus Meta), `/vorlagen/*.csv` als Download mit
noindex; Vorlage byte-gleich zum Code (`test-vorlage-statisch`); Tests 187/187 grün (Export von origin/master);
Desktop und 375 px (iframe) ohne Überlauf und ohne tote Anker.

Laut paralleler WP7-Prüfung (andere Session, hier nicht nachgeprüft): die drei Seiten auf getstackr.de sind
inhaltlich identisch mit origin/master 1b97f4e; `docs/IMPORT-FORMATE.md`, dieser Bauplan und
`docs/decisions/0003-*.md` liefern live 404.

**Befunde (offen, nichts geändert):**
1. `import-formate.html:63` Spaltenliste ohne `USt-Satz`, obwohl Vorlage, `js/import-lager.js:335-339` und
   `docs/IMPORT-FORMATE.md` sie haben. Die Regel dazu (leer = unklar, keine Vorsteuer) fehlt auf der Seite.
2. `import-formate.html:94` Einkaufs-CSV ebenfalls ohne `USt-Satz` (`js/buchungen.js:1747`).
3. `reseller-academy.html:136` bewirbt Einzelmodule: kein Produkt, kein Preis; „Mehr in den Fragen“ führt zu
   keiner Antwort.
4. `reseller-academy.html:103` „Du kannst später upgraden“: Upgrade-Weg ungetestet (Kursprojekt, `kurs/recht/`).
5. `stackr-bonus.html:42-72` fehlt der Weg für bestehende Pro-Abonnenten (AGB §12: kein Code, Meldung per E-Mail,
   Gutschrift, danach kostenpflichtig). Ebenso die Einlösefrist 31.12.2027.
6. `stackr-bonus.html:69,82-84`, `reseller-academy.html:143`: Platzhalter „Bonus-Bedingungen“ überholt, AGB §12
   (`agb.html#academy-bonus`, 01edba0) steht. Anwaltliche Prüfung von §12 nicht belegt.
7. `reseller-academy.html:149` „Es gelten die AGB“: `agb.html` sind die Stackr-AGB, Kursbedingungen gibt es nicht;
   Footer „Widerruf“ (`:169`) zeigt auf die Stackr-Seite. `:147` nennt den Kursanbieter nicht.
8. Für den Livegang: `reseller-academy.html:81` „deine Daten liegen in deinem Browser“ wird mit R9 falsch.

9. Kosmetisch, offen (parallele Prüfung, chrome-devtools-Emulation vom Live-Stand, hier nicht nachgeprüft):
   `reseller-academy.html`, Kopfnavigation bei 390 px: „Fragen“ rutscht allein in eine zweite Zeile
   (`css/reseller-academy.css:19`).

**Nachtrag 2026-12-03 (User-Freigabe):** Befunde 1, 2, 5, 6 behoben (`import-formate.html`, `stackr-bonus.html`,
`reseller-academy.html`, `css/reseller-academy.css`), committet in eab8c8e (Branch `fix/academy-wp7`). Offen: 3, 4, 7, 8, 9. Von den Platzhaltern unten
sind die fünf Bonus-Bedingungen ersetzt (Verweis AGB §12); es bleiben 3: Upgrade, Widerruf, Checkout-Link. Die
Zeilennummern unten gelten für den Stand vor dem Fix.

**Platzhalter `class="todo"` (8):**

_Historisch (Stand 12-03). Bonus-Zeilen überholt durch 23c11d8; kein Bonus-Plan, kein Checkout-Link über einen solchen Plan._

| Stelle | Inhalt | Liefert |
|---|---|---|
| `reseller-academy.html:103` | Upgrade-Anrechnung | User (Entscheidung, Whop), Rechtsberatung |
| `reseller-academy.html:143` | Bonus-Bedingungen | Text liegt in AGB §12; User gibt Verweis frei |
| `reseller-academy.html:148` | Widerruf/Rückgabe | Rechtsberatung, dann User |
| `stackr-bonus.html:65` | Checkout-Link Bonus | User (Whop-Bonus-Plan) |
| `stackr-bonus.html:69` | Bonus-Bedingungen | wie `:143` |
| `stackr-bonus.html:82` | Dauer und Ablauf | wie `:143` |
| `stackr-bonus.html:83` | Danach, Kündigung, Abbuchung | wie `:143` |
| `stackr-bonus.html:84` | Weitere Bedingungen | wie `:143` |

Nicht geprüft: Whop (Produkte, Zugangsdauer, Bonus-Plan), Live-Header auf getstackr.de, Excel-Import in der App
hinter dem Gate, Aussagen zu den Kurs-Prompts.

**Stand 2026-12-05 (gegen origin/master 9c032f4):** Nichts an Seiten oder Whop geändert. Tests 188/188 grün
(Worktree, `NODE_PATH` auf `node_modules` des Hauptordners). Desktop (live) und 390er-iframe (lokale Kopie, 375 px
nutzbar) ohne Überlauf und ohne tote Anker; angesehen nur der Seitenanfang. Platzhalter: `upgrade`, `widerruf`,
`bonus-checkout`.

Offene Entscheidungen (User): Einzelmodule anbieten oder Satz streichen (3); Anrechnungsregel oder Zusage
streichen (4); Bonus-Checkout-Link; Verkaufspause im privaten Fenster testen.

**Befund 4, Entscheidung 2026-12-05 (User):** Upgrade per Rabattcode, gezahlt wird nur die Differenz. Satz in
`reseller-academy.html` eingetragen (live seit PR 96, geprüft 2026-12-05; Platzhalter `upgrade` ersetzt); Code in Whop weder angelegt noch
getestet. Satz ergänzt: Code auf Anfrage per E-Mail, neue 36 Monate ab Upgrade. Neues Anwaltsbriefing mit Audit: lokal `output/academy/anwalt-briefing-2026-12-05.md`.

**Befund 3, Entscheidung 2026-12-05 (User):** keine Einzelmodule. Absatz unter den Preisen und FAQ-Satz in
`reseller-academy.html` gestrichen (live seit PR 96).

**Befund 7, von der Rechtsberatung zu liefern** (Entwürfe in `kurs/recht/`, nicht rechtsgeprüft):
1. Kursbedingungen (Basis `nutzungsbedingungen-2026-11-29.md`, offene `[ZU PRÜFEN]`), inkl. Upgrade-Vertrag.
2. Widerrufsbelehrung, Muster-Widerrufsformular, Einordnung § 356 Abs. 5 oder 6 BGB.
3. Wortlaut und Weg für Zustimmung zum sofortigen Beginn im Whop-Checkout, Bestätigung nach § 312f, Bestellbutton.
4. Ob und wie die Widerrufsfunktion nach § 356a BGB bereitzustellen ist (Footer-Link „Widerruf“).
5. Anbieterangabe und Impressum für Verkaufsseite, Checkout, Quittung.
6. Kurs-Datenschutzerklärung und Lizenz (EULA).
7. Prüfung AGB §12 (Bonus).

Vor dem Versand (User): `anwalt-briefing.md` ist überholt (12 Monate, Video, alter AGB-Entwurf), siehe
`abgleich-2026-11-28.md`.

**Whop, Stand 2026-12-05 abends (ersetzt die aelteren Angaben zu Bestand und Test-Code):** Die drei Stufen standen
auf Bestand "Unbegrenzt" und wurden nach Ja des Users auf 0 gesetzt (nach Neuladen "0 auf Lager"). Pilot: Bestand 10,
kostenlos, 3 Monate. `TEST_BONUS_PRUEFUNG` im Kurs-Business ist **aktiv** (0/1 genutzt). Bonus-Plan auf Stackr Pro:
nicht zu sehen. Affiliate bei Beginner aus (Professional, Scaling nicht neu gelesen). Kursdoku zu den Importfunktionen
ist nachgezogen (Stichwortabgleich).

`TEST_BONUS_PRUEFUNG` am 2026-12-05 nach Ja des Users beendet; nach Neuladen kein aktiver Code im Kurs-Business.

## Entscheidungen (2026-11-26, Plan-Freigabe mit Voreinstellungen)

- WP3-Rest (Zustand, Nebenkosten) zurückgestellt.
- Excel-Vorlage-Import wird an die CSV-Importe angeglichen (gesperrte Periode → Zeile übersprungen, Bericht).
- Arbeit in eigenen Worktrees statt Branch-Wechsel im geteilten Working Tree; Merge nach master nur mit User-Freigabe.
- Roter Test `test-csp-meta-header.js` stammt von fremder, ungetrackter `stackr-zahlen-im-blick.html`; in Worktrees nicht vorhanden.
- **ÜBERHOLT (23c11d8):** Bonus: Einmal-Plan mit 6-Monats-Ablauf + fester Code daran gebunden (User, 2026-11-27; kurz davor Promo-Code 6 Monate genannt, dann korrigiert).
- Kein `Disallow` in robots.txt für die noindex-Seiten (sonst sieht Google das noindex nicht).

- 2026-11-28 (User): Affiliate-Provision 30 % für die drei Kursprodukte einschalten (**noch nicht umgesetzt**, Whop-Dashboard lud nicht). Kursinhalte zunächst als Textlektionen, Videos später (Session vorgeschlagen). Excel-Vorlage-Import testet der User selbst in einer Testfirma (Testdatei: `output/academy/`, lokal).
- 2026-11-28: Kursdoku `kurs/stackr-integration.md` und `prompts/99-stackr-bruecke.md` auf Stackr origin/master gebracht (Kursprojekt, nicht committet). Rechts-Session erstellt Anwalt-Paket in `kurs/recht/` (teilweise fertig).

## Fragen an den User (offen)

0. ~~Branches mergen~~ erledigt 2026-11-27 (474fa0b, eb022d9, 38c347e); von einer anderen Session mit gepusht, live mit noindex seit 2026-11-27 (geprüft 2026-11-28: CSP, noindex, nicht in sitemap). Test-Code TEST_BONUS_PRUEFUNG: kein aktiver Code mehr im Kurs-Business (geprüft 2026-11-28).

1. **ÜBERHOLT (23c11d8, 2026-12-10: vier Codes je Stufe statt Bonus-Plan)** ~~Bonus-Mechanik~~ entschieden 2026-11-27: Einmal-Plan mit „Zugang automatisch ablaufen lassen → Nach sechs Monaten“**, fester Code (Variante A) an diesen Plan gebunden (A + C aus ADR-0003). Kein Abo, keine automatische Abbuchung nach 6 Monaten. Einrichtung im Stackr-Business macht der User in Whop; Rechtsfolge [ZU PRÜFEN durch Rechtsberatung].
2. Test-Promo-Code `TEST_BONUS_PRUEFUNG` im Kurs-Business laut Selbstbericht noch aktiv → von Hand beenden.
3. Zugangsdauer entschieden 2026-11-28: 36 Monate ab Kauf (Einmalkauf, kein Abo). „Unbegrenzt“ verworfen: Whop Seller Terms Abschnitt 3 verbieten lifetime/indefinite-access Products (gelesen 2026-11-28). Preise entschieden 2026-11-28: Beginner 49 €, Professional 149 €, Scaling 299 €, Endpreise ohne USt (Kleinunternehmer). Offen: Widerruf, Bonus-Bedingungen, Rechtstexte: offen (Platzhalter).

## Whop-Produkte (Kurs-Business biz_7fJ0acmh2RIpdP, angelegt 2026-11-28)

| Stufe | Produkt-ID | Preis | Zugang | Link |
|---|---|---|---|---|
| Beginner | prod_ZIhXfpzqsfWAn | 49 € einmalig | 1096 Tage (36 Monate), läuft automatisch ab | whop.com/getstackr/stackr-reseller-academy-beginner |
| Professional | prod_RDp2cJEkFi6o6 | 149 € einmalig | 1096 Tage | whop.com/getstackr/stackr-reseller-academy-professional |
| Scaling | prod_VHc3B89Erxw8F | 299 € einmalig | 1096 Tage | whop.com/getstackr/stackr-reseller-academy-scaling |

Alle: versteckt (nicht im Store), Affiliate-Provision aus (Whop-Standard 30 % abgeschaltet), durchgestrichener „Spare 20 %“-Preis (Whop-Standard) abgeschaltet, noch **keine Kurs-Apps/Inhalte**, keine Beschreibung. Über den Link aber kaufbar. Checkout-Links waren am 2026-11-28 kurz auf der Kursseite und sind wieder entfernt (User, nach Hinweis der Rechts-Session: vor Bereitstellung der Inhalte erlischt das Widerrufsrecht nicht). Produkte sind über die Direkt-URL weiter kaufbar.

**Befund 9 behoben 2026-12-04** (`css/reseller-academy.css`, per iframe bei 375/390/405 px eine Zeile; kein echtes
Handy). Offen: 3, 4, 7, 8.

**Verkauf pausiert 2026-12-04 (User-Freigabe):** Bestand aller drei Preisoptionen in Whop auf 0 gesetzt, nach
Neuladen „0 auf Lager“. Damit überholt: „über die Direkt-URL weiter kaufbar“. Nicht geprüft: Ansicht eines
fremden Käufers (privates Fenster). Zurück: Bestand auf ∞, erst wenn Inhalte und Widerruf geklärt sind.

## Für den Live-Gang vormerken (nicht jetzt)

- `noindex` entfernen, Eintrag in `sitemap.xml`, Link in Navigation/Footer, ggf. `Allow` in `robots.txt`.

## Phase 2 und 3 (nicht bauen)

- Rechtsseiten (Kurs-AGB, Widerruf, Bonus-Bedingungen)
- Checkout-Weg Kurs → Stackr
- Partner-/Affiliate-Seite
- Webhook-Umsetzung Variante B (nach ADR-0003)
- Hinweis in der App vor Bonusende

## Auswirkung auf den Kurs (Kursprojekt nicht ändern, nur melden)

`kurs/stackr-integration.md` und `prompts/99-stackr-bruecke.md` stehen auf Stackr-Commit a193591. Seitdem neu und dort nachzuziehen:
- Einzeilen-Format Artikel+Verkauf, CSV-Vorlage `stackr-lager-vorlage.csv`, Lager-Export im Importformat (Rundlauf)
- Dublettenvorschau mit Auswahl; Bericht mit Zeilennummer/Grund; Fehlerdatei `import-fehler.csv`
- Gesperrte Perioden: Zeilen werden übersprungen
- Neue Felder im Lager-Import: Lagerort, Warenkategorie, Tags, Notizen; Gebühr wahlweise in EUR
- Neu: Ausgaben-CSV, Eigenbeleg-CSV (als unbestätigte Belege), Einkaufs-CSV im Buchungen-Dialog mit Tausendertrennern
- Formatquelle für Kurs und KI-Prompts: `docs/IMPORT-FORMATE.md` (öffentlich bald als `import-formate.html`)
- Nicht vorhanden: Zustand, Einkaufsnebenkosten (Kurs darf sie nicht versprechen)

- Excel-Vorlage-Import (Backup & Daten): jetzt mit Vorschau, Dubletten, Periodensperre, Bericht und Fehlerdatei; leeres Datum = heute, ungültiges Datum = Fehler; Dublettenschalter „Alle an/aus“.

**Nachtrag 2026-12-05:** AGB-Satz in `reseller-academy.html` durch „Die Kursbedingungen folgen vor Verkaufsstart.“ ersetzt
(noch nicht live). Upgrade-Code: Plan angenommen, in Whop noch nicht angelegt (Seite liess sich nicht bedienen).

**Nachtrag 2026-12-06:** Upgrade-Code getestet: `UPG-TEST-B2P` (100 EUR fest, nur Professional, Limit 1) senkt den
Checkout von 149,00 auf 49,00 EUR. Nicht gekauft; danach Bestand 0, Code beendet. Befund 4 ist damit technisch belegt,
rechtlich (Upgrade-Vertrag in den Kursbedingungen) weiter offen.

**Nachtrag 2026-12-10 (23c11d8):** Der 80-€-Bonus-Plan ist ersetzt durch Codes je Stufe (laut Commit „vier Codes“): Beginner 4,
Professional 6, Scaling 12 Monate Stackr Pro; Einlösen im Pro-Checkout, danach läuft das Abo kostenpflichtig weiter.
Geändert: AGB §12, `stackr-bonus.html`, `reseller-academy.html`. In Whop noch nicht geprüft.

## Startklar-Runde 2026-12-14

Koordination: Hauptsession, Worktree `wt-academy-main`, Branch `docs/academy-bauplan-1214`.

| Punkt | Inhalt | Status |
|---|---|---|
| 1 | Bauplan-Nachträge 06.–09.12. | erledigt |
| 2 | Whop (Session A) | umgesetzt 2026-12-14 nach Ja des Users; offen Produktbild und Gegenlesen |
| 3 | Kursinhalte (Session B) | geschrieben (Kursprojekt, uncommittet) und in Whop hochgeladen |
| 4 | Anwaltspaket (Session C) | Entwürfe fertig; Prüfung **wartet auf Anwalt**, Versand auf User |
| 5 | Seiten prüfen (Session D) | erledigt: `fix/academy-seiten-1214` 18e2070 (nicht gepusht) |
| 6 | Livegang-Branch (Session D) | vorbereitet: `feat/academy-livegang` e91b7b7, 199/199 Tests; Merge **wartet auf Anwalt** |

**Whop, gelesen 2026-12-14 (nichts geändert):** Bestand 0/0/0 (Pilot 10), Affiliate 30 % an (Zeilen oben mit „aus“ überholt),
kein aktiver Code im Kurs-Business, Apps mit Textlektionen. Stackr-Business: [Code, nicht im oeffentlichen Repo], [Code, nicht im oeffentlichen Repo],
[Code, nicht im oeffentlichen Repo], [Code, nicht im oeffentlichen Repo] (nur neue Nutzer, bis 31.12.2027). Offen: Pilot sieht die Codes (Lektion 0.1, 7.1);
alter 80-€-Plan existiert noch (Bestand unbegrenzt); Überschrift/Beschreibung/Bild der Produkte leer; Mitgliederzahl sichtbar.
Nicht geprüft: ob ein Code im Checkout greift, Ansicht eines fremden Käufers.

**Kurs, 2026-12-14:** 3.3 und 7.3 neu, Teilnehmer-Fassungen mit vollem Text. Offen: 56 Platzhalter/`[ZU PRÜFEN]`;
Bank-Import, Exporte, EÜR in 7.3 nicht in der App geprüft.

**Anwaltspaket, 2026-12-14:** `kurs/recht/` und `output/academy/anwalt-briefing-2026-12-05.md` (32 Fragen), ungeprüft, nicht versendet.

**Seiten, 2026-12-14:** Speicherort-Satz gestrichen, Gutschrift für frühere Pro-Abonnenten auf der Kursseite ergänzt.
Livegang-Branch: `reseller-academy.html` und `import-formate.html` ohne noindex, in Sitemap und Footer der Startseite;
`stackr-bonus.html` bleibt noindex und unverlinkt (Annahme: nur für Käufer). Geprüft bei 1440 und 390 px (Session D, headless).

**Vor dem Merge offen (wartet auf Anwalt/User):** Platzhalter „Widerruf und Rückgabe“; Seite verweist auf Stackr-AGB und
-Widerruf statt Kursbedingungen; Kursanbieter nicht genannt; Affiliate 30 % ohne Bedingungen; 7 Tage Testphase im
Checkout neben Bonus ungeprüft; kein Kauf-Button, Bestand 0.

**Whop umgesetzt 2026-12-14 (Selbstbericht Session A, nicht gegengeprüft):** je Stufe eigene App „Stackr-Bonus“, Code-Absätze
aus 0.1/7.1/9.1 entfernt; 80-€-Option Bestand 0; Produkttexte gesetzt, Mitgliederzahl aus; 34 Lektionen hochgeladen.
Nicht gegengelesen: Produktseiten Beginner/Scaling, Pilot ohne Bonus-App. Offen: Produktbild; Kursprojekt-Dateien
0.1, 7.1, 9.1 und 3.3 (Zeile 182) noch auf altem Stand, vor dem nächsten Upload nachziehen.

**Nachtrag Restarbeiten:** Produktseiten Beginner/Scaling gegengelesen, Pilot ohne Bonus-App (Session A). Kursdateien
angeglichen, Codes jetzt in `kurs/bonus-apps.md` (Kursprojekt, uncommittet). Offen: Produktbild.

**Rechtstexte, 2026-12-16 (Anwalt-Freigabe laut User):** fünf Seiten `academy-*.html` auf `feat/academy-rechtstexte` (fdea476,
nicht gepusht). Noch nicht verkaufsreif: 30 offene Stellen gelb markiert (Fakten, die die Entwürfe offen lassen) – **wartet auf User/Anwalt**.

**Rechtsseiten, Nachtrag (e700a2e):** sieben Festlegungen des Users eingesetzt. Offen: AGB 13, Widerruf 10, Datenschutz 19,
Lizenz 5 Stellen; davon dreimal „Datum Livegang“ – **wartet auf User/Anwalt**.

**Stand 7cee95d:** offen AGB 12, Widerruf 10, Datenschutz 15, Lizenz 2. Recherche Bestellmail/Abrechnung/Technik/Speicherdauer:
`kurs/recht/recherche-bestellmail-voraussetzungen-speicherdauer-2026-12-16.md` (ungeprüft); Testkauf zur Whop-Mail **wartet auf User**.

**Stand fdccedd:** Abrechnung, Technik, Speicherdauern eingesetzt (3 Jahre ungeprüft). Offen: AGB 13, Widerruf 10, Datenschutz 11,
Lizenz 2 – **wartet auf User/Anwalt**. Vor dem Verkauf testen: Kopieren, Whop-App, offline, Whop-Bestellmail.

**Anwalt-Nachfrage, 2026-12-16:** `output/academy/anwalt-nachfrage-2026-12-16.md` mit Anlage `entwuerfe-luecken-2026-12-16.md`
(Hauptordner, ungeprüft, nicht versendet) – **wartet auf User/Anwalt**.
