# Markengelb: Plan (2026-12-08), noch nicht gebaut

## Entschieden
- Ton A `#E8FF4A`, nur Akzente, sonst Schwarz/Weiß.
- Logo: geteilte Raute, oben Gelb, unten Weiß (hell: Schwarz), frei ohne Kachel. Schriftzug `stackr` mit gelbem Punkt.
- Alles Sichtbare zieht mit (App, Landing, Ratgeber, Favicon, Social-Bild). Rechnungen/PDFs bleiben.

## Tokens (css/redesign.css)
| Token | dunkel | hell |
|---|---|---|
| `--brand` (Fläche, Logo) | #E8FF4A | #E8FF4A |
| `--brand-hover` | #D9F02E | #D9F02E |
| `--on-brand` | #111111 | #111111 |
| `--brand-subtle` | rgb(232 255 74 / 12%) | rgb(232 255 74 / 35%) |
| `--focus` | #E8FF4A | #171717 (wie heute) |

Gelb ist nie Textfarbe im Hellmodus. `--warning` bleibt neutral; Warnungen haben Icon und Text, Markengelb nie für Status.

## Einsatz
Primärbutton/CTA, aktive Navigation (Balken), Fokus (dunkel), Logo, Einnahmenlinie (dunkel Gelb, hell Schwarz mit gelber Fläche), aktiver Filter in der Landing-Demo.
Nicht: Fließtext, Tabellen, Beträge, Fehler.

## Reihenfolge
1. Tokens in `css/redesign.css`; Primärbutton und Navigation darauf. Prüfen, ob `redesign-public.css` sie erbt.
2. Landing: `css/landing.css` (109 Hex-Werte; nur Akzentstellen auf Tokens, kein Umbau), Hell-Block am Ende.
3. Logo: neue geteilte Raute in `assets/`, dann Seitenköpfe/Footer (index, app, rechnungen, lager, eigenbelege, Rechts- und Ratgeberseiten, js/whop-auth.js, js/app.js, js/rechtsform.js; Mail-Köpfe in api/kontakt.js und api/kuendigung.js). Je Fundstelle prüfen, ob es das Logo ist.
4. Icons: `icon-stackr.svg`, `favicon.ico`, `apple-touch-icon.png`, `manifest.json`, Favicon-Data-URI in app.html (noch grün).
5. Social-Bild `assets/stackr-landing-social.png` (og-image.png prüfen).
6. Rest-Grün `#10b981` sichtbar in UI ersetzen. Ausnahme: Dokument-/Rechnungsfarben (`rechnungen/js/*`, `mahnung-dokument.css`, Nutzerwahl) bleiben.

## Nicht angefasst
`import-formate.html`, `reseller-academy.html`, `stackr-bonus.html` sind gerade in Arbeit einer anderen Session (git status). Logo dort erst nach Abstimmung. Alt-/Laborseiten (landing-v2, ui-lab) bleiben.

## Prüfen
Tests (`test/*.js`), frischer Port, Claude in Chrome: Landing und Ratgeber hell/dunkel, Tab-Fokus, Favicon. App hinter dem Gate prüft der User.
