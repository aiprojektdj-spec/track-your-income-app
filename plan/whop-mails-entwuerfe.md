# Zwei Whop-Mails — fertige Entwürfe (N4)

**Stand: 2026-08-16, gegen den Code nachgezogen 2026-10-14** (Preis inkl. USt seit Whop-Umstellung 2026-10-16, Backup-Knopf,
Cloud-Sync, §147 AO 8/10 Jahre). Aufgabe 2.2 aus [`01-AUFGABEN.md`](01-AUFGABEN.md). Reine
Whop-Backend-Konfiguration, kein Code in diesem Repo. Einfügen musst du sie selbst — Claude
meldet sich nicht bei Whop an.

**Anlegen in Whop:** Dashboard → deine Company → *Marketing* bzw. *Automations* → neue
E-Mail-Automation. Auslöser sind die Membership-Ereignisse, nicht ein Datum.

> **Rechtliches, bevor du sendest:** Beide Mails sind **Bestandskunden-Service zum laufenden
> Vertrag**, keine Werbung — sie brauchen deshalb keine gesonderte Einwilligung. Die Kündigungsmail
> kippt in Werbung, sobald sie einen Rabatt oder ein Angebot enthält. **Deshalb steht in Entwurf 2
> bewusst kein Rabatt.** Willst du einen, brauchst du §7 Abs. 3 UWG (eigene Ware, Hinweis auf
> Widerspruchsrecht bei jeder Nutzung) oder eine Einwilligung.

---

## 1. Vorwarnung — 3 Tage vor der Jahresverlängerung

**Auslöser:** Membership mit Jahresplan, 3 Tage vor `renewal_date`.
**Warum:** 135 € ohne Vorankündigung ist die Buchung, die zu Rückfragen und Rückbuchungen führt.
Eine Rückbuchung kostet dich Gebühr **und** Konto-Reputation — die Mail ist billiger.

> **Betreff:** Deine Stackr-Verlängerung steht am {{renewal_date}} an
>
> Hallo {{first_name}},
>
> kurze Vorwarnung, damit auf deinem Kontoauszug keine Überraschung steht: Dein Stackr-Jahresabo
> verlängert sich am **{{renewal_date}}** automatisch um zwölf Monate. Abgebucht werden
> **135 € (inkl. 19 % USt)** über die bei Whop hinterlegte Zahlungsart.
>
> Du musst nichts tun — alles läuft weiter wie bisher, deine Daten und Einstellungen bleiben
> unverändert.
>
> **Wenn du nicht verlängern willst,** kündigst du bis zum {{renewal_date}} hier:
> {{manage_membership_url}}
>
> Auch danach bleiben deine Buchhaltungsdaten erhalten — sie liegen in deinem Browser. Nach dem
> Ende des Abos kommst du aber nicht mehr in die App: Zieh dir deshalb **vor** dem
> {{renewal_date}} ein Backup über *Backup & Daten → Backup herunterladen*.
>
> Fragen zur Rechnung? Antworte einfach auf diese Mail.
>
> Viele Grüße
> {{dein_name}} — Stackr

**Platzhalter prüfen:** Die Namen der Merge-Tags musst du gegen die Liste in Whop abgleichen,
sie unterscheiden sich je nach Automations-Typ. `{{renewal_date}}` muss auf **deutsches
Datumsformat** stehen.

---

## 2. Kündigungsbestätigung — sofort bei Eingang der Kündigung

**Auslöser:** Kündigung eingegangen (`cancel_at_period_end` bzw. das Whop-Ereignis „Membership
canceled", solange der Zugang noch läuft) — **nicht** erst nach Ablauf.
**Warum so früh:** Nach dem Ende des Abos sperrt das Whop-Gate die ganze App, auch *Backup &
Daten*. Ein Backup-Hinweis sieben Tage nach Ablauf (alte Fassung dieses Entwurfs) liefe ins
Leere. Entscheidung User 2026-10-14: Mail bei Kündigung statt Backup-Knopf im Sperrbildschirm.
Der Kernsatz bleibt die **Beruhigung**: die Daten sind nicht weg — plus die Frist fürs Backup.

> **Betreff:** Deine Kündigung — und was mit deinen Daten passiert
>
> Hallo {{first_name}},
>
> deine Kündigung ist angekommen. Dein Stackr-Zugang läuft noch bis zum **{{expiry_date}}**.
>
> **Deine Buchhaltungsdaten werden nicht gelöscht.** Sie liegen dort, wo sie immer lagen — in dem
> Browser, in dem du gearbeitet hast. Hattest du Cloud-Sync an, liegt zusätzlich eine
> verschlüsselte Kopie bei uns, die wir nicht lesen können. Kommst du zurück, ist alles da, wo du
> es verlassen hast.
>
> **Eine Sache solltest du bis zum {{expiry_date}} erledigen:** Zieh dir ein Backup über
> *Backup & Daten → Backup herunterladen*. Danach kommst du ohne Abo nicht mehr in die App.
> Löschst du irgendwann die Browserdaten oder wechselst das Gerät, sind die Daten ohne Backup
> wirklich weg — und deine Aufbewahrungspflicht nach §147 AO läuft bis zu zehn Jahre.
>
> Falls dir etwas gefehlt hat oder etwas im Weg war: Antworte auf diese Mail und schreib es mir in
> einem Satz. Ich lese jede Antwort selbst.
>
> Zurückkommen kannst du jederzeit: {{checkout_url}}
>
> Viele Grüße
> {{dein_name}} — Stackr

---

## Wenn du nur eine von beiden baust

**Nimm die Vorwarnung.** Sie verhindert Rückbuchungen bei bereits zahlenden Kunden, die Kündigungsmail
sichert den Gekündigten das Backup. Beide sind Service, keine Werbung — solange kein Rabatt drinsteht.

---

## 3. Einmalig: Neuer Speicherort für den Cloud-Sync (Stand 2026-10-24)

Aus `plan/rechtsaudit-2026-10-24.md` (A5, DSE Ziffer 9: „Bei wesentlichen Änderungen informieren
wir registrierte Nutzer per E-Mail“). **Keine Automation**, sondern eine einmalige Nachricht an
alle aktiven Mitglieder (Whop → Marketing → neue E-Mail bzw. Broadcast). Reine Pflicht-Information,
keine Werbung — deshalb ohne Angebot, ohne Rabatt, ohne Link auf Upgrades. Der gleiche Inhalt
erscheint in der App einmal als Fenster bei allen, die den Cloud-Sync aktiv haben.

**Betreff:** Stackr: neuer Speicherort für deinen Cloud-Sync

> Hallo,
>
> kurze Information zu deinem Stackr-Konto: Seit Oktober 2026 speichern wir die verschlüsselten
> Daten des Cloud-Sync zusätzlich bei **Supabase** (Supabase, Inc.) in Frankfurt am Main (EU). Wir
> ziehen den Speicher damit von Upstash zu Supabase um; nach Abschluss des Umzugs löschen wir die
> Daten bei Upstash.
>
> **An der Verschlüsselung ändert sich nichts.** Deine Daten werden weiterhin auf deinem Gerät
> verschlüsselt, den Schlüssel hast nur du. Auch Supabase sieht nur unlesbares Chiffrat.
>
> Nutzt du den Cloud-Sync nicht, betrifft dich die Änderung nur bei der Anmeldung: Deine
> Login-Sitzung liegt jetzt ebenfalls verschlüsselt bei Supabase in Frankfurt.
>
> Die aktualisierte Datenschutzerklärung (Ziffern 4, 5 und 7) findest du unter
> https://getstackr.de/datenschutz.html. Fragen? Antworte einfach auf diese Mail oder schreib an
> secondlife.vintage07@gmail.com.
>
> Viele Grüße
> Jonathan von Stackr

**Hinweis:** Der Satz zur Login-Sitzung gilt für alle Nutzer (`whop_sessions` wird unabhängig vom
Cloud-Sync gespiegelt), deshalb geht die Mail an alle aktiven Mitglieder, nicht nur an Sync-Nutzer.

> **Hinweis zu Mails 1 & 2 ab R9 (Server-Umzug):** Sobald R9 aktiv ist, liegen Daten umgezogener Firmen
> in Supabase und nicht mehr nur „in deinem Browser“, und gekündigte Konten behalten **30 Tage**
> einen Lese-/Exportzugang (`js/export-nachlauf.js`). In Mail 1 & 2 dann *„in dem Browser“* auf
> *„30 Tage nach Vertragsende zum Export bereit, danach Löschung nach Vorwarnung“* umstellen.

---

## 4. Einmalig am Livegangstag: Umzug in die Stackr-Cloud (Stand 2026-11-16, ergänzt 2026-12-08)

Ablauf und Termine: [`runbook-livegang-supabase.md`](runbook-livegang-supabase.md). **Einmalige
Nachricht an alle aktiven Mitglieder** (Whop → Marketing → Broadcast), erst senden, wenn die
Prüfpunkte am Tag L grün sind. Pflichtinformation zur wesentlichen Änderung der Datenverarbeitung
(DSE: „Bei wesentlichen Änderungen informieren wir registrierte Nutzer per E-Mail“), keine
Werbung: kein Angebot, kein Rabatt, kein Upgrade-Link. Platzhalter `19. Juni 2027` = Livegang + 6
Monate, ausgeschrieben (z. B. „1. Juni 2027“).

> **Stand 2026-12-08:** Sowohl **30 Tage Lesen & Export nach Kündigung** (`js/export-nachlauf.js`,
> `api/_loeschung.js`, `20261203000001`) als auch die **serverseitige StB-Rolle** (R7,
> `20261202000001`) sind gebaut — beide Absätze bleiben im Text, sobald die R9-Branches deployt
> und die Migrationen in Prod eingespielt sind.

**Betreff:** Stackr: deine Buchhaltung zieht in die Stackr-Cloud – bitte einmal bestätigen

> Hallo,
>
> wir stellen Stackr um, und dafür brauchen wir einmal deine Bestätigung.
>
> **Was sich ändert**
> Bisher lagen deine Buchhaltungsdaten in deinem Browser; der optionale Cloud-Sync hat sie
> Ende-zu-Ende-verschlüsselt gespeichert, sodass nur du sie lesen konntest. Ab jetzt liegen deine
> Daten und Belege auf unseren Servern bei Supabase in **Frankfurt am Main (EU)**. Sie sind dort
> bei der Übertragung und auf dem Datenträger verschlüsselt, aber **nicht mehr Ende-zu-Ende**:
> Unser Server kann sie lesen und verarbeiten. Wir sichern sie täglich.
>
> **Warum**
> - Deine Buchhaltung ist auf allen Geräten gleich, ohne Wiederherstellungscode und ohne
>   Zusammenführen.
> - Integrationen (zum Beispiel Shopify) können Buchungen direkt anlegen; das geht nur, wenn der
>   Server die Daten lesen kann.
> - Dein Steuerberater bekommt mit deiner Freigabe einen eigenen Lesezugang.
> - Deine Daten hängen nicht mehr an einem einzelnen Browser, der sie beim Aufräumen löschen kann.
>
> **Was du tun musst**
> 1. Melde dich wie gewohnt unter https://getstackr.de an – am besten auf dem Gerät, auf dem du
>    zuletzt gebucht hast.
> 2. Es erscheint das Fenster „Umzug in die Stackr-Cloud“. Lies die Erklärung und bestätige den
>    Umzug. Ohne deine Bestätigung laden wir nichts hoch.
> 3. Hast du mehrere Firmen angelegt, wiederhole das für jede Firma (Firma oben wechseln).
>
> Nach dem Umzug behält dein Gerät eine Kopie zum Lesen, auch ohne Internet. Bearbeiten geht nur
> online.
>
> **Bis wann**
> Bitte zieh bis zum **19. Juni 2027** um. Bis dahin bleibt dein bisheriger verschlüsselter
> Cloud-Sync zum Umziehen lesbar. Nach dem 19. Juni 2027 löschen wir die alte verschlüsselte
> Cloud-Kopie. Die Daten in deinem Browser bleiben, die App bietet dir für nicht umgezogene
> Firmen dann nur noch Export und Umzug an. Vier Wochen vorher erinnern wir dich noch einmal.
>
> **Wenn du kündigst**
> Nach dem Ende deines Abos kannst du deine Daten noch 30 Tage lesen und exportieren; danach
> löschen wir sie, soweit keine gesetzliche Aufbewahrungspflicht entgegensteht.
>
> Die aktualisierte Datenschutzerklärung findest du unter https://getstackr.de/datenschutz.html,
> die AGB unter https://getstackr.de/agb.html. Fragen? Antworte einfach auf diese Mail oder schreib
> an secondlife.vintage07@gmail.com.
>
> Viele Grüße
> Jonathan von Stackr

---

## 5. Einmalig 4 Wochen vor dem Stichtag: Erinnerung (Stand 2026-11-16, ergänzt 2026-12-08)

Versand am Tag V = Stichtag − 28 Tage (Runbook §5). **An alle aktiven Mitglieder**, weil Whop
nicht nach Umzugsstatus filtern kann und Kunden ohne Cloud-Sync serverseitig nicht erkennbar sind.
Pflichtinformation, keine Werbung.

**Betreff:** Erinnerung: Umzug deiner Stackr-Daten bis 19. Juni 2027

> Hallo,
>
> am **19. Juni 2027** endet die Übergangszeit für den Umzug in die Stackr-Cloud.
>
> **Bist du schon umgezogen, musst du nichts tun.** Du erkennst es daran, dass in der App kein
> Fenster „Umzug in die Stackr-Cloud“ mehr erscheint.
>
> **Wenn nicht:** Melde dich unter https://getstackr.de an, am besten auf dem Gerät, auf dem du
> zuletzt gebucht hast, und bestätige im Fenster „Umzug in die Stackr-Cloud“ den Umzug – für jede
> Firma einmal. Das dauert meist unter einer Minute. Deine Daten liegen danach bei Supabase in
> Frankfurt am Main (EU), verschlüsselt bei Übertragung und Speicherung, aber nicht
> Ende-zu-Ende-verschlüsselt.
>
> **Was am 19. Juni 2027 passiert**
> - Wir löschen die alte, Ende-zu-Ende-verschlüsselte Kopie deines Cloud-Sync. Wir können sie
>   nicht lesen und deshalb auch nicht für dich umziehen.
> - Die Daten in deinem Browser bleiben. Für nicht umgezogene Firmen bietet die App dann nur noch
>   Export und Umzug an, keine neuen Buchungen.
> - Nutzt du Stackr auf mehreren Geräten nur über den Cloud-Sync, sind die Daten nach dem
>   19. Juni 2027 nur noch auf dem Gerät, auf dem sie zuletzt lagen.
>
> **Tipp:** Lade vorher ein Backup herunter („Backup & Daten → Backup herunterladen“), auch wenn du umziehst.
> Deine Aufbewahrungspflichten als Unternehmer (8 bzw. 10 Jahre) gelten unabhängig von Stackr.
>
> Fragen? Antworte einfach auf diese Mail oder schreib an secondlife.vintage07@gmail.com.
>
> Viele Grüße
> Jonathan von Stackr

**Termine (festgelegt 2026-12-17):** Mail 4 am Samstag 19.12.2026 nach den Prüfpunkten, Mail 5 am 22.05.2027 (Stichtag minus 28 Tage). Am selben Tag verschickt `api/_loeschung.js` automatisch die Alt-Sync-Vorwarnung (`altSyncMailText`) an Nutzer mit nicht umgezogenem Alt-Stand: inhaltlich deckungsgleich, aber ohne Rückfrage-Kontext. Mail 5 darf trotzdem an alle gehen; die doppelte Mail ist bei diesen Nutzern gewollt. Beides ist Pflichtinformation, keine Werbung.

**Hinweis vor Versand:** Prüfen, ob für nicht umgezogene Firmen nach dem Stichtag weiterhin nur Export
+ Umzug angeboten wird (wie oben beschrieben) bzw. Wortlaut ggf. an den ausgelieferten Stand anpassen.
