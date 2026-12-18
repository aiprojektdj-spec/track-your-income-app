# Widerrufsfunktion: Make-Zweig und Livegang

Stand 2026-12-18, Branch `feat/widerrufsfunktion`. Code: `api/widerruf.js`, Seite `academy-widerruf-erklaeren.html`.

## 1. Make-Zweig fuer `event == 'widerruf'`

Der Endpunkt schickt dieselbe Art Webhook wie die Kuendigung an `ALERT_WEBHOOK_URL`. Make muss
daraus zwei Mails machen. Nichts davon ist bisher eingerichtet.

1. Make oeffnen, das Szenario mit dem Webhook `ALERT_WEBHOOK_URL` (das der Kuendigung) oeffnen.
2. Hinter dem Webhook-Modul einen **Router** einfuegen (falls noch keiner da ist). Der bestehende Weg bleibt als eigener Zweig.
3. Neuen Zweig anlegen, **Filter**: `event` *Equal to* `widerruf`.
4. Modul 1 im Zweig, **E-Mail an den Kaeufer** (Eingangsbestaetigung, dauerhafter Datentraeger):
   - An: `email`
   - Betreff: `mail_betreff`
   - Text (Nur-Text): `mail_text`
   - Gleiches Mail-Modul/Absender wie bei der Kuendigung nehmen.
5. Modul 2 im Zweig, **E-Mail an den Betreiber**:
   - An: das eigene Postfach (secondlife.vintage07@gmail.com)
   - Betreff: `betreiber_betreff`
   - Text: `betreiber_text`
6. Webhook-Daten einmal neu bestimmen lassen (Re-determine data structure), damit die neuen Felder sichtbar sind.
7. Szenario speichern und aktiv lassen.

### Felder im Payload

| Feld | Inhalt |
|---|---|
| `event` | immer `widerruf` (Filter) |
| `email` | E-Mail des Kaeufers (klein geschrieben) |
| `name` | Name des Kaeufers |
| `stufe` | `beginner`, `professional` oder `scaling` |
| `bestellnr` | optional, sonst leer |
| `widerruf` | Nummer, z. B. `W-12` |
| `mail_betreff`, `mail_text` | fertige Eingangsbestaetigung an den Kaeufer (Inhalt, Datum, Uhrzeit des Eingangs) |
| `betreiber_betreff`, `betreiber_text` | Hinweis an dich: Pruefung und Erstattung von Hand |
| `env`, `ts`, `text`, `source` | Umgebung, Zeitstempel, Kurztext |

Wichtig: Content-Type kommt als `application/json; charset=utf-8`, sonst werden Umlaute falsch dekodiert.

## 2. Livegang

1. **Migration auf Produktion anwenden** (nicht automatisch, von Hand): `supabase/migrations/20261218000001_widerrufe.sql`
   erst in stackr-preview, dann in stackr-prod. Die Datei ist wiederholbar.
2. **ENV**: nichts Neues. `ALERT_WEBHOOK_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `STORAGE_BACKEND` sind von der Kuendigung schon gesetzt. Keine Whop-Rechte noetig.
3. Make-Zweig (Abschnitt 1) einrichten und aktivieren.
4. Branch nach Freigabe (Anwalt) mergen und deployen.
5. **Test nach dem Deploy**:
   - `https://getstackr.de/academy-widerruf-erklaeren.html` oeffnen, mit eigener Test-Mail ausfuellen, absenden.
   - Bestaetigungsseite zeigt Nummer `W-…` und Zeit; Eingangsbestaetigung kommt in der Test-Mail an; Betreiber-Mail kommt an.
   - In Supabase Tabelle `widerrufe` pruefen: Zeile da. Test-Zeile danach loeschen.
   - Von Hand pruefen: Link auf `academy-widerruf.html` und Footer von `reseller-academy.html` fuehren zur Seite.
6. Offen vor/zum Livegang: `academy-datenschutz.html` um die Erklaerung (Name, E-Mail, Stufe, Bestellnummer, 3 Jahre) ergaenzen; Anwalt bestaetigt Inhalt der Eingangsbestaetigung.
