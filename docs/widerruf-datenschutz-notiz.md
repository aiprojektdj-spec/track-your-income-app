# Widerrufsfunktion: Datenschutz-Notiz (Recherche 2026-12-18)

Keine Rechtsberatung. Grundlage fuer `academy-datenschutz.html` (Zeile 11, Abschnitt 7). Vom Anwalt bestaetigen lassen.

## Supabase-Standort und Drittland
- Region Frankfurt (eu-central-1), Projekt `usrhhjwvoefjdgrwovkg`: `plan/supabase-umzug-2026-10-06.md` (E5, Schritt 0), `plan/tia-supabase-2026-10-07.md` (Abschnitt 1), `datenschutz.html` (Ziffer 5: "Region Frankfurt am Main (EU)").
- Nicht unter dem EU-US Data Privacy Framework (Suche 2026-10-07 ohne Treffer, `plan/tia-supabase-2026-10-07.md`); Websuche 2026-12-18 fand ebenfalls keinen Hinweis. Transfergrundlage = EU-Standardvertragsklauseln im Supabase-DPA (Art. 46 Abs. 2 lit. c DSGVO), so auch in `datenschutz.html` (Ziffer Empfaenger). Quellen: [Supabase DPA](https://supabase.com/legal/customer-resources/data-processing-addendum), [Data Residency and Transfers FAQ](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq).
- **Zu pruefen:** Eine Drittquelle nennt als Datenimporteur der SCC die Supabase Pte. Ltd. (Singapur), nicht Supabase, Inc. (USA). Im DPA-PDF pruefen, welche Gesellschaft dort steht, und die Seite ggf. anpassen. Auf der Seite steht bewusst nur "Supabase, Inc." wie in `datenschutz.html`.

## Rechtsgrundlage der Widerrufsdaten
- § 356a BGB (elektronische Widerrufsfunktion, neu): Unternehmer muss den Eingang unverzueglich auf einem dauerhaften Datentraeger bestaetigen, mit Inhalt der Erklaerung sowie Datum und Uhrzeit des Eingangs. Quellen: [gesetze-im-internet.de](https://www.gesetze-im-internet.de/bgb/__356a.html), [IHK Hanau](https://www.ihk.de/hanau/recht/rechtsgebiete/internetrecht/widerrufsbutton-kommt-ab-juni-2026-6981980). Wortlaut und Inkrafttreten wurden nur aus Suchtreffern bestaetigt, nicht aus dem Volltext.
- Daraus: Entgegennahme und Bestaetigung = rechtliche Verpflichtung (Art. 6 Abs. 1 lit. c DSGVO); die Abwicklung des Widerrufs/der Erstattung = Vertrag bzw. dessen Rueckabwicklung (lit. b); der Nachweis ueber 3 Jahre (Verjaehrung §§ 195, 199 BGB) = berechtigtes Interesse (lit. f). Die Seite nennt lit. c, b, f. **Annahme bleibt Annahme:** Dass lit. c auch die Speicherung ueber die Bestaetigung hinaus traegt, ist nicht belegt; die Dauer stuetzt sich auf lit. f. Die Recherche widerlegt die Seite nicht, daher keine Textaenderung.

## Make.com / Gmail als Empfaenger
- Make.com (Celonis SE, Muenchen), Region EU, DPA vorhanden: bereits belegt in `datenschutz.html` (Ziffer Empfaenger: "Make.com (Celonis SE, Muenchen) ... Region EU", "Mit allen vier Anbietern besteht ein Auftragsverarbeitungsvertrag"). Make bekommt aus der Widerrufsfunktion Name, E-Mail, Stufe, Bestellnummer und den Mailtext (`api/widerruf.js`, `_melden`).
- Google (Gmail) ist auf der Academy-Seite bereits als Empfaenger fuer das Postfach genannt (Zeilen 5, 10). Ob die Make-Mail ueber ein Gmail-Konto laeuft, haengt vom Mail-Modul im Szenario ab (nicht im Repo belegt); `docs/widerruf-make-anleitung.md` sagt "gleiches Mail-Modul wie bei der Kuendigung".
