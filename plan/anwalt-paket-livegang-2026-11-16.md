# Anwaltspaket: Rechtstexte für den Supabase-Livegang (R8) — 2026-11-16

**Zweck:** Vorlage für die Anwalt-Freigabe. Die Freigabe holt der User ein. Nichts davon ist live; die
Texte gelten erst am Tag des Livegangs (im selben Deploy wie das Umschalten auf „Server führt“).
**Keine Rechtsberatung** — die ⚖️-Fragen unten sind genau das, was der Anwalt entscheiden soll.

Branch: `claude/r8-rechtstexte-da3c31` (aus `claude/rechtstexte-livegang`, `master` am 2026-11-16
hereingeholt). Grundlage: `plan/analyse-compliance-server-2026-10-26.md` (P1–P15, liegt nur im
Haupt-Checkout), `plan/server-umbau-2026-10-22.md` §4/§5, Code-Stand `master` 2026-11-16.

## 1. Was dem Anwalt vorgelegt wird

| # | Datei | Öffentlich? | Inhalt / Änderung |
|---|---|---|---|
| D1 | `agb.html` §2, §7, §8, §9 | ja (ab Livegang) | §2 Serverspeicherung als Leistung + § 203-Ausschluss; §7 Speicherung, Export, 30 Tage, Aufbewahrung beim Nutzer; §8 Datenverlust bis 1 Tag, Belege nicht gesichert; §9 Kündigungsrecht bei Widerspruch, Kernänderungen nur mit Zustimmung |
| D2 | `agb.html` Anlage „Vertrag zur Auftragsverarbeitung“ | ja | Art. 28 Abs. 3 vollständig: Weisungen inkl. Hinweispflicht, Vertraulichkeit, TOMs, **Unterauftragsverarbeiter-Tabelle** (Ziffer 7, Anker `#avv-unterauftrag`) mit Änderungsmechanismus, Ort, Löschung/Rückgabe + Bestätigung, Unterstützung (48 h), Kontrolle, Haftung |
| D3 | `datenschutz.html` | ja | Kurzfassung; 2.3 Klartext, Auftragsverarbeitung; 3 Offline-Kopie; 4.1 Speicherort, Zugriff, Sicherung (ohne Belege), Altbestand 30 Tage/Stichtag; 4.3 StB; 4.5 Shopify; 5 **neu: Kundenverwaltung (Admin-Panel)**; 6 Rechte der Kunden der Nutzer; 6.1 Prüfliste; 7 AV-Liste; 8 Speicherdauer |
| D4 | `cookies.html` | ja | Offline-Kopie/Warteschlange (IndexedDB), neue `stackr_server_*`-Schlüssel, Cloud-Sync-Zeile bis Stichtag |
| D5 | `verfahrensdokumentation.html` | ja | 1 serverführend; 4 Hash-Kette und Sperre in der Datenbank, Grenze Admin-Rechte; 5 Zugriff, Sicherung ohne PITR/Belege; 6 Aufbewahrung 30 Tage; 7 Voll-Export |
| D6 | `compliance/transfer-impact-assessment-supabase.md` | **nein** (gitignored) | neue TIA für Klartext; Ergebnis „vertretbar“, Feldverschlüsselung als offene Zusatzmaßnahme |
| D7 | `compliance/dsfa-schwellwert.md` | nein | Schwellwertprüfung (DSK-Muss-Liste, WP 248) → keine Pflicht-DSFA, freiwillige Kurz-DSFA mit Risiken R1–R9 |
| D8 | `compliance/verzeichnis-verarbeitungstaetigkeiten.md` | nein | Teil A eigene Tätigkeiten (neu VT-13 Löschung, VT-14 Kundenverwaltung), **Teil B Verzeichnis als Auftragsverarbeiter (Art. 30 Abs. 2)**, TOMs |
| D9 | `compliance/gobd-verfahrensdokumentation.md` | nein | interne Fassung zu D5 mit Betreiberangaben |

D6–D9 liegen im Worktree unter `compliance/` (gitignored, das Repo ist öffentlich) und müssen von Hand in
den `compliance/`-Ordner des Haupt-Checkouts kopiert werden; die bisherigen Fassungen liegen dort als
`*-vor-livegang.md`. Bisher geltende Texte: `master` bzw. getstackr.de.

## 2. Fragen an den Anwalt ⚖️

**AVV und Rollen**
1. **AVV als AGB-Anlage** (D2) insgesamt: genügt der Abschluss mit den AGB (Textform, Art. 28 Abs. 9)?
   Ist der Inhalt nach Art. 28 Abs. 3 vollständig?
2. **Änderungsmechanismus Unterauftragsverarbeiter** (D2 Ziffer 7): Ankündigung ⟦30⟧ Tage, Widerspruch
   ⟦14⟧ Tage, sonst Sonderkündigung mit anteiliger Erstattung — angemessen? Eilfall (Ausfall/Sicherheit)
   mit kürzerer Frist zulassen? Supabase selbst gewährt Stackr nur **5 Tage** Widerspruch.
3. **Prüfrecht** (D2 Ziffer 11): ⟦14 Tage Voranmeldung, einmal jährlich⟧ und Verweis auf Prüfberichte der
   Unterauftragsverarbeiter — obwohl Supabase im Pro-Plan **keinen** SOC-2-Bericht bereitstellt.
4. **Haftung im AVV** (D2 Ziffer 12): reicht „Art. 82, im Übrigen §8 AGB“, oder gesonderte Begrenzung?
5. **Make.com/Celonis als Unterauftragsverarbeiter** nur wegen möglicher Bruchstücke in Fehlermeldungen —
   aufnehmen (wie jetzt) oder durch Bereinigung der Meldungen vermeiden?
6. **Steuerberater** als eigener Verantwortlicher und Empfänger auf Weisung des Nutzers (DSE 4.3, AVV 7) —
   zutreffend?
7. **GoBD-Prüfliste nach Löschung** (DSE 6.1, AVV 9, VVT VT-6): eigene Tätigkeit des Anbieters (Art. 6
   Abs. 1 lit. c) oder Verarbeitung im Auftrag des Nutzers? Trägt Art. 17 Abs. 3 lit. b für den Anbieter,
   obwohl die Aufbewahrungspflicht den Nutzer trifft?

**AGB**
8. **Livegang als Vertragsänderung** (§2, §9): Die Zustimmungsfiktion in §9 trägt eine wesentliche
   Leistungsänderung wohl nicht (BGH XI ZR 26/20). Geplant ist zusätzlich die **aktive Bestätigung im
   Umzugsdialog** (Information + Zustimmung zur Vertragsänderung, keine Einwilligung nach Art. 6 Abs. 1
   lit. a; Wortlaut `plan/entwurf-livegang-rechtstexte-2026-10-27.md` Abschn. 3). Reicht das? Was gilt
   für Kunden, die nie umziehen (Stichtag 6 Monate, danach nur Export)?
9. **§9 neu** (D1): Kündigungsrecht bei Widerspruch + „Kernänderungen nur mit ausdrücklicher Zustimmung“
   — wirksam (§ 307, § 308 Nr. 4/5 BGB)?
10. **§7 Abs. 3/4 und AVV 9**: Löschung 30 Tage nach Vertragsende mit Vorwarnung; Aufbewahrungspflicht
    ausdrücklich beim Nutzer. Ausreichend gegenüber Verbrauchern/Unternehmern, oder Hinweispflicht stärker?
11. **§8 Haftung** (§ 309 Nr. 7 BGB): Datenverlust bis 1 Tag (kein PITR) und **Belege nicht gesichert** —
    trägt die Formulierung, oder muss der Anbieter die Belege sichern?
12. **§ 203 StGB**: Variante A (Ausschluss in §2, eingebaut) oder B (Verpflichtung in AVV als Ziffer 13)?
    Wird die Zielgruppe Berufsgeheimnisträger beworben (Landing prüft die andere Session)?
13. **Jahresabo** (`agb.html` §4, Kommentar § 309 Nr. 9 lit. b BGB, von `master`): Verlängerung um ein Jahr
    gegenüber Verbrauchern — nicht Teil von R8, aber im selben Text offen.
14. **Whop-Rolle in den AGB:** `master` sagt seit `cc11999` „Vertragspartner ist der Anbieter, Whop wickelt
    die Zahlung ab“ (kein Merchant of Record mehr), VVT/TIA Whop sagen noch „Merchant of Record“. Welche
    Rolle gilt? (Entscheidet auch DSE Ziffer 5 „eigenständig Verantwortlicher“.)

**Datenschutzerklärung**
15. **DSE 2.3/4.1** Transparenz zu „wir können sie technisch einsehen“ und Zugriffsregel — ausreichend?
16. **DSE 5 „Kundenverwaltung“** (neu): Das Admin-Panel speichert seit 11/2026 E-Mail, Name, Zahlungs-
    beträge, Kartenmarke und letzte 4 Ziffern von Whop. Die **heute live** stehende DSE sagt „Wir haben
    keinen Zugriff auf deine Zahlungsdaten“ — Korrektur schon vor dem Livegang nötig? Rechtsgrundlage
    lit. b/f, Löschfrist ⟦offen⟧ (Zahlungsangaben 10 Jahre nach § 147 AO?).
17. **DSE 4.1 Altbestand**: 30 Tage nach Umzug bzw. Stichtag mit Vorwarnung — ausreichend informiert?

**Drittland, Risiko**
18. **TIA Supabase** (D6): Ergebnis „vertretbar ohne technische Zusatzmaßnahme“ für Klartext-Finanzdaten
    bei SCC-only-Anbieter — tragfähig? Oder Feldverschlüsselung (IBAN, Steuernummer, Anschriften)
    vor Livegang?
19. **DSFA** (D7): keine Pflicht-DSFA, freiwillige Kurz-DSFA — einverstanden? Richtwert für Neubewertung?
20. **Whop-Transfer**: Antwort am 27.10.2026 per Mail (`support@support.whop.com`, Msg `1a17f08a76d7d786`;
    Auto-Eingangsbestätigung `legal+noreply@whop.com` `1a17f08116d24b76`, keine spätere Menschen-Antwort):
    `Whop Seller Data Sharing Addendum` (`whop.com/seller-data-sharing-addendum`) gilt per ToS ohne Unterschrift,
    Abschnitt 3 regelt **eigenständige Verantwortliche** („independent Controllers“), Anhang 1 **EU-SCCs Modul 1** + UK-Addendum
    (irisches Recht). **Keine** DPF-Zertifizierung, keine EU-Speicherregion zugesagt, keine öffentliche Subprozessorliste/Seller-DPA;
    OAuth-Login/Abo-Status sind im Addendum nicht namentlich genannt → Anwalt für TIA Whop & DSE 5 prüfen lassen.

## 3. Technische Voraussetzungen (vor Livegang, sonst ist ein Satz falsch)

Gegen den Code geprüft am 2026-11-16 — R7 läuft parallel, am Livegang erneut prüfen.

| # | Text verspricht | Code-Stand 2026-11-16 | Betrifft |
|---|---|---|---|
| T1 | Löschung **aller** Daten 30 Tage nach Vertragsende | `api/_loeschung.js` löscht nur Cloud-Sync-Daten, Anhänge, Freigaben — **nicht** `records`, `companies`, `audit_log`, `anhaenge` u. a.; scharf erst mit `SYNC_LOESCHUNG=aktiv` | AGB §7 Abs. 3, AVV 9, DSE 8 |
| T2 | 30 Tage **nur lesend** nach Vertragsende | `api/_auth.js` lässt ohne Pro keinen Datenzugriff zu → kein Lesezugang in der Frist | AGB §7 Abs. 3, AVV 9 |
| T3 | Zugriffe des Betreibers auf Inhalte protokolliert (bisher nur Kommentar) | kein Protokoll für Datenbank-Zugriffe (P9) | DSE 4.1, AVV 6 |
| T4 | Daten in Frankfurt | Hauptprojekt `fra1` ✓; **Admin-Panel** `admin/vercel.json` ohne `regions` | DSE 5 Kundenverwaltung, TIA |
| T5 | TLS beim Transport | Postgres-SSL-Erzwingung bei Supabase standardmäßig aus → einschalten | DSE 2.3, AVV 6 |
| T6 | Offline-Kopie bleibt nach Abmelden, Löschen über „Gerät zurücksetzen“ | so im Code (`js/whop-auth.js` `_logout`) — Text folgt dem Code; ändert R7 das, Text anpassen | DSE 3, Cookies |
| T7 | Upstash nur noch Altbestand | Sitzungen, Fehlerzähler, Sync nutzen Upstash noch (`api/_whop-sessions.js`, `api/_client-errors.js`) | DSE 5/7, AVV 7, VVT |
| T8 | Voll-Export unverschlüsselt vom Server | erledigt (`js/export-nachlauf.js`, `js/protokoll.js`, §7) | Verfahrensdoku 7 |
| T9 | Externer Anker der Hash-Kette | nicht gebaut — Text sagt das offen | Verfahrensdoku 4 |
| T10 | `AGB_STAND` in `js/utils.js` = Stand in `agb.html` | Stand bleibt bis Livegang „Oktober 2026“ (Test `test-agb-zustimmung.js`); am Livegang beide ändern → AGB werden allen erneut vorgelegt | AGB |

## 4. Vom User zu klären / einzutragen (⟦…⟧ in den Texten)

- Datum Livegang (DSE, Cookies, Verfahrensdoku, AGB-Stand) und Stichtag Altbestand (6 Monate danach).
- Löschfrist Kundenverwaltung (DSE 5/8, VVT VT-14).
- Produktentscheidung Belege sichern ja/nein (DSE 4.1, AGB §8, AVV 6).
- Supabase: DPA-Version, Abo Subprozessor-Änderungen, SSL-Erzwingung (T5), Support-Zugriff.
- Celonis/Make: Unterauftragsverarbeiter von Celonis (AVV-Tabelle).
- Nutzerzahl am Livegang (DSFA Kriterium 5, TIA).

## 5. Abgleich mit der Compliance-Analyse (P1–P15)

| P | Thema | Stand im Branch |
|---|---|---|
| 1 | Rechtsgrundlage, Rolle | DSE 2.3, VVT Teil A/B; Umzugsdialog ⚖️ 8 |
| 2 | Vercel-Region | `fra1` live seit 27.10.; Admin-Panel offen (T4) |
| 3 | AVV Stackr ↔ Nutzer | D2, ⚖️ 1–5 |
| 4 | Subprozessorliste + Mechanismus | D2 Ziffer 7; Supabase-Abo offen (User) |
| 5 | Make.com | DPA über Make-Terms, Zone EU1 in DSE 7 und AVV; Celonis-Subprozessoren offen |
| 6 | Whop | Anfrage 27.10. gesendet, Antwort offen (⚖️ 20); Rollenfrage neu (⚖️ 14) |
| 7 | TIA Supabase | D6, ⚖️ 18 |
| 8 | DSFA | D7, ⚖️ 19 |
| 9 | `datenschutz.html` | D3, alle Zeilen der Analyse ersetzt; zusätzlich Kundenverwaltung |
| 10 | `agb.html` §2/§7/§9 | D1 |
| 11 | `cookies.html` | D4 |
| 12 | Verfahrensdoku | D5, D9 |
| 13 | Landing (§ 5 UWG) | **nicht hier** — andere Session. Achtung: Dieser Branch trägt aus `b2bf4d6` noch Änderungen an `index.html`/`landing-v2.html`; vor dem Merge mit der Landing-Session abstimmen |
| 14 | VVT inkl. Art. 30 Abs. 2 | D8 |
| 15 | Umzugsdialog, Bestandskunden-Mail | Code (R7) bzw. Mail; Wortlaut-Entwurf in `plan/entwurf-livegang-rechtstexte-2026-10-27.md` Abschn. 3 ⚖️ 8 |

## 6. Reihenfolge am Livegang-Tag

1. Anwalt-Freigabe D1–D9, ⟦…⟧ gefüllt, T1–T10 erledigt oder Text angepasst.
2. Prod-Migrationen (User), Smoke-Test, Umzugsdialog aktiv.
3. Ein Deploy: `agb.html` (+ `AGB_STAND`), `datenschutz.html`, `cookies.html`, `verfahrensdokumentation.html`,
   Landing (andere Session), Umzugsdialog-Texte.
4. Mail an Bestandskunden mit Änderung der AGB (§9) und Hinweis auf den Umzug.
5. `compliance/*` ablegen (D6–D9 ersetzen die `-vor-livegang`-Fassungen); Upstash-Löschung und
   Löschbestätigung nach dem Stichtag.

## 7. Nachtrag 2026-12-08 (auf `origin/master` gehoben in `feat/r8-rechtstexte-bereit`)

Technisch gegenüber dem Stand 2026-11-16 inzwischen umgesetzt (vor Livegang nur noch Prod-Migration + `AGB_STAND`):
- **T1 erledigt im Code:** Automatische 30-Tage-Löschung + Admin-Anonymisierung (`20261203000001_loeschung_server.sql`, `20261207000001_loeschung_nachbesserung.sql`, `api/_loeschung.js`, Scharfschaltung `SYNC_LOESCHUNG=aktiv`).
- **T2 erledigt im Code:** 30-Tage-Nachlauf-Leseexport im Kaufscreen (`js/export-nachlauf.js` + `api/data.js` `inFrist`).
- **T6 präzisiert:** `js/whop-auth.js` `_confirmDeviceReset` löscht jetzt auch `stackr_server_store`.
- **T8 geklärt:** Server-/Nachlaufexporte (`daten.json`, Z3-ZIP inkl. serverseitigem `audit_log`) sind unverschlüsselt (`js/export-nachlauf.js`, `js/protokoll.js`).
- **T7/Backend:** Upstash bleibt bis zum Cutover (`STORAGE_BACKEND`) für Fehlerprotokolle/Rate-Limits/Sitzungen im Text benannt; Altanhänge über `BLOB_BACKEND` (`vercel` oder Supabase Bucket `attachments`).
- **T4 erledigt auf Release-Branch (`fix/r9-restfixes-1208`):** `"regions": ["fra1"]` in `admin/vercel.json` ergänzt (mit R9 zusammen deployen).
- **Offen vor Merge/Livegang:** `⟦…⟧`-Platzhalter füllen, Anwalt-Freigabe einholen, `T5` (Supabase SSL-Enforcement im Dashboard), `T10` (`AGB_STAND` in `js/utils.js` + `agb.html` am Livegang gemeinsam hochziehen).

