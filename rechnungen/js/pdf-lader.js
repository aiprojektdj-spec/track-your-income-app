// Lädt pdf-lib, fontkit und die Inter-Schriften erst bei Bedarf (CSP: script-src 'self').
// Pfade relativ zu /rechnungen/ (Seite: rechnungen/index.html). Lädt nur einmal.
const RechPdfLader = {
    _promise: null,

    _skript(src) {
        return new Promise((ok, fehler) => {
            const s = document.createElement('script');
            s.src = src;
            s.onload = () => ok();
            s.onerror = () => fehler(new Error('Skript nicht ladbar: ' + src));
            document.head.appendChild(s);
        });
    },

    async _schrift(url) {
        const r = await fetch(url);
        if (!r.ok) throw new Error('Schrift nicht ladbar: ' + url);
        return r.arrayBuffer();
    },

    laden() {
        if (!this._promise) {
            this._promise = (async () => {
                await this._skript('../js/vendor/pdf-lib.min.js');
                await this._skript('../js/vendor/fontkit.umd.min.js');
                const [regular, semibold] = await Promise.all([
                    this._schrift('../js/vendor/fonts/Inter-Regular.ttf'),
                    this._schrift('../js/vendor/fonts/Inter-SemiBold.ttf')
                ]);
                return { PDFLib: window.PDFLib, fontkit: window.fontkit, fonts: { regular, semibold } };
            })().catch(e => { this._promise = null; throw e; });
        }
        return this._promise;
    },

    // sRGB-Profil fuer den PDF/A-OutputIntent (nur ZUGFeRD). Genau eine Stelle bestimmt die Datei;
    // Ausweichkandidat bei veraPDF-Ablehnung: sRGB-v2-magic.icc (s. js/vendor/VERSIONS.md).
    FARBPROFIL: '../js/vendor/sRGB-v2-micro.icc',
    _profil: null,

    farbprofil() {
        if (!this._profil) {
            this._profil = this._schrift(this.FARBPROFIL).catch(e => { this._profil = null; throw e; });
        }
        return this._profil;
    }
};
