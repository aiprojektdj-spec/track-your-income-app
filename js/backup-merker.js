// Backup-Merker je Firma. Der Export (Store.exportAll) umfasst nur die aktive Firma, also darf
// ein Export von Firma A die Erinnerung fuer Firma B nicht unterdruecken (Entscheidung 2026-12-02).
// Schluessel: <firmenId>__<name>. CompanyManager.delete() raeumt ihn mit dem Firmenpraefix weg;
// er wandert weder in Backups noch in den Sync.
const BackupMerker = {
    _firmen() {
        try {
            const liste = JSON.parse(localStorage.getItem('oyi_companies') || '[]');
            return Array.isArray(liste) ? liste.filter(f => f && f.id) : [];
        } catch (e) { return []; }
    },

    _id(firmenId) {
        return firmenId !== undefined ? firmenId : Store._companyId;
    },

    // Name der aktiven Firma fuer die Beschriftung (unescaped)
    firmaName() {
        const f = this._firmen().find(x => x.id === Store._companyId);
        return (f && f.name) || 'aktive Firma';
    },

    lesen(name, firmenId) {
        const id = this._id(firmenId);
        if (!id) return localStorage.getItem(name);
        const wert = localStorage.getItem(id + '__' + name);
        if (wert !== null) return wert;
        // Alter globaler Wert: nur bei genau einer Firma eindeutig zuzuordnen, dann uebernehmen.
        // Bei mehreren Firmen zaehlt er nicht, sonst gaelte eine nie exportierte Firma als gesichert.
        const firmen = this._firmen();
        const alt = localStorage.getItem(name);
        if (alt === null || firmen.length !== 1 || firmen[0].id !== id) return null;
        try {
            localStorage.setItem(id + '__' + name, alt);
            localStorage.removeItem(name);
        } catch (e) {}
        return alt;
    },

    setzen(name, wert, firmenId) {
        const id = this._id(firmenId);
        try { localStorage.setItem(id ? id + '__' + name : name, wert); } catch (e) {}
    },

    // Manueller Export der aktiven Firma
    exportiert() {
        this.setzen('last_backup_date', new Date().toISOString());
    },

    // Komplett-Backup: sichert alle Firmen
    alleExportiert() {
        const jetzt = new Date().toISOString();
        const firmen = this._firmen();
        if (!firmen.length) return this.setzen('last_backup_date', jetzt);
        firmen.forEach(f => this.setzen('last_backup_date', jetzt, f.id));
    }
};
if (typeof window !== 'undefined') window.BackupMerker = BackupMerker;
