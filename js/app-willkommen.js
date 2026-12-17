// Willkommensfenster nach dem ersten Login: AGB-Zustimmung und Art.-13-Hinweis in einem Dialog.
// Genutzt von js/app.js und rechnungen/js/app.js (root = Pfad zum Hauptverzeichnis).
const Willkommen = {
    datenschutzText: `
                <h3>Wer ist verantwortlich?</h3>
                <p>Diese Software wird von Ihnen lokal betrieben. Verantwortlich für die Datenverarbeitung sind <strong>Sie als Nutzer</strong>. Ihre Buchhaltungsdaten werden standardmäßig ausschließlich lokal gespeichert und nicht übertragen — außer Sie aktivieren ausdrücklich den optionalen, Ende-zu-Ende-verschlüsselten Cloud-Sync (siehe Datenschutzerklärung, Ziffer 4). Für Login/Zahlung wird der Drittanbieter Whop genutzt.</p>

                <h3>Welche Daten werden gespeichert?</h3>
                <ul>
                    <li><strong>Buchhaltungsdaten</strong>: Einkäufe, Verkäufe, Ausgaben, Rechnungen, Fahrtenbuch, Kassenbuch</li>
                    <li><strong>Stammdaten</strong>: Kundendaten (Name, Adresse, E-Mail), Einstellungen</li>
                    <li><strong>Protokolldaten</strong>: Änderungsprotokoll (Audit-Log) gemäß GoBD</li>
                    <li><strong>App-Daten</strong>: Theme-Einstellungen, Backup-Zeitstempel, Onboarding-Status</li>
                </ul>

                <h3>Wo werden die Daten gespeichert?</h3>
                <p>Alle Daten werden <strong>standardmäßig ausschließlich lokal auf Ihrem Gerät</strong> gespeichert – in <code>IndexedDB</code> und <code>localStorage</code> Ihres Browsers. Es findet keine Übertragung an externe Server statt, <strong>es sei denn</strong>, Sie aktivieren den optionalen Cloud-Sync (Ende-zu-Ende-verschlüsselt, EU-Server) — Details in der Datenschutzerklärung.</p>

                <h3>Wie lange werden Daten gespeichert?</h3>
                <p>Daten bleiben bis zur aktiven Löschung durch Sie erhalten. Steuerrelevante Unterlagen müssen nach <strong>§ 147 AO</strong> aufbewahrt werden — Rechnungen/Buchungsbelege 8 Jahre, Bücher und Aufzeichnungen (dazu zählt das Audit-Log) 10 Jahre; das Audit-Log ist daher aus rechtlichen Gründen nicht löschbar.</p>

                <h3>Ihre Rechte (DSGVO Art. 15–22)</h3>
                <ul>
                    <li><strong>Auskunft</strong> (Art. 15): Alle Daten sind über „Backup & Daten → Backup herunterladen" einsehbar</li>
                    <li><strong>Berichtigung</strong> (Art. 16): Daten können direkt in der App bearbeitet werden</li>
                    <li><strong>Löschung</strong> (Art. 17): Über „Backup & Daten → Geschäftsdaten löschen" möglich (außer GoBD-Protokoll); löscht bei aktivem Cloud-Sync auch den verschlüsselten Cloud-Stand</li>
                    <li><strong>Datenportabilität</strong> (Art. 20): Export als JSON oder CSV jederzeit verfügbar</li>
                </ul>

                <h3>Kundendaten in Rechnungen</h3>
                <p>Wenn Sie Kundendaten (Name, Adresse) erfassen, verarbeiten Sie personenbezogene Daten im Sinne der DSGVO. <strong>Als Verantwortlicher müssen Sie Ihre Kunden bei der ersten Kontaktaufnahme über die Verarbeitung informieren</strong> (Art. 13 DSGVO – z.B. durch Datenschutzhinweis auf Rechnungen oder Website).</p>

                <h3>Drittanbieter</h3>
                <p>Diese Software lädt <strong>keine externen Ressourcen</strong> (keine CDNs, keine Analytics, keine Tracker). Google Fonts sind in der Einstellungs-Oberfläche verlinkt – bei Bedarf durch lokale Schriften ersetzbar.</p>
    `,

    show({ root = '', onAccept, onDecline }) {
        const overlay = document.getElementById('modalOverlay');
        const modal = document.getElementById('modal');
        modal.innerHTML = `
            <div class="agb-modal-header">
                <span class="willkommen-marke" aria-hidden="true"><svg viewBox="0 0 64 64" width="24" height="24"><path d="M32 6 46 29H18Z" fill="#007782"/><path d="M18 35h28L32 58Z" fill="#fff"/></svg></span>
                <h2>Willkommen bei Stackr</h2>
                <p>Wichtige Hinweise zur Nutzung · Kurzfassung, es gelten die vollständigen AGB</p>
            </div>
            <div class="agb-scroll-box">
                <p style="margin-top:0;">Es gelten die <strong><a href="${root}agb.html" target="_blank" rel="noopener">Allgemeinen Geschäftsbedingungen</a></strong>
                und die <a href="${root}datenschutz.html" target="_blank" rel="noopener">Datenschutzerklärung</a>. Dort stehen
                unter anderem Widerrufsrecht, Zahlungsbedingungen und Kündigung. Diese Übersicht ersetzt sie nicht,
                sondern hebt drei Punkte hervor, die im Alltag am häufigsten zu Missverständnissen führen:</p>

                <h3><i class="ti ti-scale" aria-hidden="true"></i> Kein steuerlicher oder rechtlicher Rat</h3>
                <p>Stackr ersetzt <strong>keinen Steuerberater</strong>. Alle Auswertungen — EÜR, Umsatzsteuer,
                Gewinn, Margen — sind <strong>unverbindliche Hilfsmittel</strong> und vor der Abgabe an das Finanzamt
                fachlich zu prüfen. Die GoBD-Funktionen (Protokoll, Storno, Prüfsummen) unterstützen dabei,
                garantieren die steuerrechtliche Vollständigkeit aber nicht.</p>

                <h3><i class="ti ti-alert-triangle" aria-hidden="true"></i> Nutzung auf eigenes Risiko</h3>
                <p>Die Software wird ohne Gewährleistung für Fehlerfreiheit bereitgestellt. Der Umfang der Haftung
                ergibt sich aus den AGB; die gesetzlich zwingende Haftung (Vorsatz, grobe Fahrlässigkeit, Körper-
                und Gesundheitsschäden) bleibt davon unberührt.</p>

                <h3><i class="ti ti-device-floppy" aria-hidden="true"></i> Die Sicherung deiner Daten liegt bei dir</h3>
                <p>Die Buchhaltungsdaten liegen <strong>lokal in deinem Browser</strong> (IndexedDB /
                localStorage). Wird der Browser-Speicher gelöscht, sind sie weg. Lege regelmäßig ein
                verschlüsseltes Backup an oder aktiviere Cloud-Sync — beides unter „Backup &amp; Daten".</p>
                <details class="willkommen-datenschutz">
                    <summary><i class="ti ti-lock" aria-hidden="true"></i> Datenschutzhinweis (Art. 13 DSGVO)</summary>
                    ${this.datenschutzText}
                </details>
            </div>
            <div class="agb-modal-footer">
                <label class="agb-checkbox-label">
                    <input type="checkbox" id="agbCheckbox">
                    <span>Ich habe die <a href="${root}agb.html" target="_blank" rel="noopener">AGB</a> und die
                    <a href="${root}datenschutz.html" target="_blank" rel="noopener">Datenschutzerklärung</a> gelesen und akzeptiere sie.</span>
                </label>
                <button class="btn willkommen-start" id="agbAcceptBtn" disabled>Akzeptieren &amp; Starten</button>
                <button class="willkommen-ablehnen" id="agbDeclineBtn">Ablehnen</button>
            </div>
        `;
        overlay.classList.add('active');

        const accept = document.getElementById('agbAcceptBtn');
        document.getElementById('agbCheckbox').addEventListener('change', e => { accept.disabled = !e.target.checked; });
        accept.addEventListener('click', () => {
            Utils.setAgbAccepted();
            localStorage.setItem('dsgvo_notice_shown', new Date().toISOString());
            overlay.classList.remove('active');
            onAccept();
        });
        document.getElementById('agbDeclineBtn').addEventListener('click', () => {
            overlay.classList.remove('active');
            onDecline();
        });
    }
};
