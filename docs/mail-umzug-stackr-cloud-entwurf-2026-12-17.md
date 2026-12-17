# Mail: Umzug in die Stackr-Cloud (Entwurf, nicht gesendet)

Stand 2026-12-17. Basis: Mail 4 aus `plan/whop-mails-entwuerfe.md` (Branch
`claude/r9-livegang-vorbereitung-d39aa4`), korrigiert: Der Satz, die App biete für nicht umgezogene
Firmen nur noch Export und Umzug an, ist gestrichen (nicht im Code). Die Erinnerung 4 Wochen vorher
verschickt der Code automatisch (`api/_loeschung.js`, Event `loeschung-vorwarnung`), Mail 5 entfällt.

Erst am Tag L senden, wenn die Prüfpunkte im Runbook grün sind. `[STICHTAG]` = Tag L + 6 Monate,
ausgeschrieben (z. B. „1. Juni 2027“). Pflichtinformation, keine Werbung: kein Angebot, kein Rabatt.

**Betreff:** Stackr: deine Buchhaltung zieht in die Stackr-Cloud – bitte einmal bestätigen

Hallo,

wir stellen Stackr um, und dafür brauchen wir einmal deine Bestätigung.

**Was sich ändert**
Bisher lagen deine Buchhaltungsdaten in deinem Browser; der optionale Cloud-Sync hat sie
Ende-zu-Ende-verschlüsselt gespeichert, sodass nur du sie lesen konntest. Ab jetzt liegen deine
Daten und Belege auf unseren Servern bei Supabase in **Frankfurt am Main (EU)**. Sie sind dort
bei der Übertragung und auf dem Datenträger verschlüsselt, aber **nicht mehr Ende-zu-Ende**:
Unser Server kann sie lesen und verarbeiten. Wir sichern sie täglich.

**Warum**
- Deine Buchhaltung ist auf allen Geräten gleich, ohne Wiederherstellungscode und ohne
  Zusammenführen.
- Integrationen (zum Beispiel Shopify) können Buchungen direkt anlegen; das geht nur, wenn der
  Server die Daten lesen kann.
- Dein Steuerberater bekommt mit deiner Freigabe einen eigenen Lesezugang.
- Deine Daten hängen nicht mehr an einem einzelnen Browser, der sie beim Aufräumen löschen kann.

**Was du tun musst**
1. Melde dich wie gewohnt unter https://getstackr.de an – am besten auf dem Gerät, auf dem du
   zuletzt gebucht hast.
2. Es erscheint das Fenster „Umzug in die Stackr-Cloud“. Lies die Erklärung und bestätige den
   Umzug. Ohne deine Bestätigung laden wir nichts hoch.
3. Hast du mehrere Firmen angelegt, wiederhole das für jede Firma (Firma oben wechseln).

Nach dem Umzug behält dein Gerät eine Kopie zum Lesen, auch ohne Internet. Bearbeiten geht nur
online.

**Bis wann**
Bitte zieh bis zum **[STICHTAG]** um. Bis dahin bleibt dein bisheriger verschlüsselter
Cloud-Sync zum Umziehen lesbar. Nach dem [STICHTAG] löschen wir die alte verschlüsselte
Cloud-Kopie. Die Daten in deinem Browser löschen wir nicht. Vier Wochen vorher erinnern wir dich
noch einmal.

**Wenn du kündigst**
Nach dem Ende deines Abos kannst du deine Daten noch 30 Tage lesen und exportieren; danach
löschen wir sie, soweit keine gesetzliche Aufbewahrungspflicht entgegensteht.

Die aktualisierte Datenschutzerklärung findest du unter https://getstackr.de/datenschutz.html,
die AGB unter https://getstackr.de/agb.html. Fragen? Antworte einfach auf diese Mail oder schreib
an secondlife.vintage07@gmail.com.

Viele Grüße
Jonathan von Stackr
