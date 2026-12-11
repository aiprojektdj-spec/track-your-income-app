// ============================================
// RechNummer — aenderbares Rechnungs-Nummernformat
//
// Muster mit Platzhaltern: {TYP} (RE/AN/GU/SR), {JJJJ} (Jahr), {LFD:n} (laufende Nummer, n Stellen).
// Standard = heutige Nummern: RE-2026-001 (3 Stellen), SR-2026-0001 (4 Stellen).
// Gespeichert in Store.getRechUnternehmen().nummernformat = { muster, ab, vorher }:
//   ab = Stichtag (YYYY-MM-DD), vorher = Muster davor (null = Standard).
// Das Format darf EINMAL geaendert werden (Spec). Der Zaehler (Store.invoice_counter) bleibt
// unberuehrt und laeuft lueckenlos weiter; vergebene Nummern werden nie umgeschrieben.
// Server-Modus: nummer_ziehen/nummer_vergeben formatieren serverseitig (noch ohne Muster) — offen.
// ============================================
var RechNummer = (function () {
    var PRAEFIX = { rechnung: 'RE', angebot: 'AN', stornorechnung: 'SR' }; // sonst GU (wie Store)
    var STANDARD_STELLEN = { SR: 4 };

    function praefix(typ) { return PRAEFIX[typ] || 'GU'; }

    function standardMuster(typ) {
        return '{TYP}-{JJJJ}-{LFD:' + (STANDARD_STELLEN[praefix(typ)] || 3) + '}';
    }

    function heute() { return new Date().toLocaleDateString('sv-SE'); }

    function einstellungGespeichert() {
        var u = (typeof Store !== 'undefined' && Store.getRechUnternehmen) ? Store.getRechUnternehmen() : {};
        return (u && u.nummernformat) || null;
    }

    // -> { muster, ab }; muster null = Standard (je Typ)
    function einstellungFuer(datum) {
        var e = einstellungGespeichert();
        if (!e || !e.muster) return { muster: null, ab: null };
        // Gespeichertes (ggf. per Sync eingespieltes) Muster ist untrusted: ungueltig -> Standard
        var neu = pruefeMuster(e.muster) ? null : e.muster;
        var alt = (e.vorher && !pruefeMuster(e.vorher)) ? e.vorher : null;
        if (datum && e.ab && String(datum) < e.ab) return { muster: alt, ab: e.ab };
        return { muster: neu, ab: e.ab };
    }

    // Gueltig: {TYP} und {LFD:n} (n 1-9) je genau einmal, {JJJJ} hoechstens einmal, sonst nur
    // Buchstaben, Ziffern, Leerzeichen und - _ . (kein / \ < > & " ' usw.), max. 40 Zeichen.
    function pruefeMuster(muster) {
        if (typeof muster !== 'string' || !muster) return 'Muster fehlt';
        if (muster !== muster.trim()) return 'Muster beginnt/endet mit Leerzeichen';
        if (muster.length > 40) return 'Muster zu lang';
        var rest = muster.replace(/\{TYP\}/g, '').replace(/\{JJJJ\}/g, '').replace(/\{LFD:[1-9]\}/g, '');
        if (/[{}]/.test(rest)) return 'Unbekannter Platzhalter';
        if (!/^[A-Za-z0-9ÄÖÜäöüß _.\-]*$/.test(rest)) return 'Unzulaessige Zeichen';
        if ((muster.match(/\{LFD:[1-9]\}/g) || []).length !== 1) return '{LFD:n} muss genau einmal vorkommen';
        if ((muster.match(/\{TYP\}/g) || []).length !== 1) return '{TYP} muss genau einmal vorkommen';
        if ((muster.match(/\{JJJJ\}/g) || []).length !== 1) return '{JJJJ} muss genau einmal vorkommen (der Zaehler beginnt jedes Jahr neu)';
        if (/\{TYP\}\{LFD:[1-9]\}|\{LFD:[1-9]\}\{TYP\}/.test(muster)) return 'Zwischen {TYP} und {LFD:n} ist ein Trennzeichen noetig';
        return '';
    }

    // einstellung = { muster } (oder null = Standard)
    function format(typ, jahr, lfd, einstellung) {
        var muster = (einstellung && einstellung.muster) || standardMuster(typ);
        return muster
            .replace('{TYP}', praefix(typ))
            .replace('{JJJJ}', String(jahr))
            .replace(/\{LFD:([1-9])\}/, function (_, n) { return String(lfd).padStart(Number(n), '0'); });
    }

    var SERVER_FEHLER = 'Im Server-Modus vergibt der Server die Nummern; das Format kann dort noch nicht geaendert werden.';
    function serverVergibt() {
        return typeof ServerStore !== 'undefined' && typeof Store !== 'undefined' &&
            !!ServerStore.vergibtNummer && !!ServerStore.vergibtNummer(Store._companyId);
    }

    // Einmaliger Wechsel. -> { ok, fehler }
    function wechseln(muster, ab) {
        if (serverVergibt()) return { ok: false, fehler: SERVER_FEHLER };
        if (typeof muster === 'string') muster = muster.trim();
        var f = pruefeMuster(muster);
        if (f) return { ok: false, fehler: f };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ab || '')) return { ok: false, fehler: 'Stichtag ungueltig' };
        if (ab < heute()) return { ok: false, fehler: 'Stichtag liegt in der Vergangenheit' };
        var u = Store.getRechUnternehmen();
        if (u.nummernformat && u.nummernformat.muster) return { ok: false, fehler: 'Das Nummernformat wurde schon einmal geaendert' };
        u.nummernformat = { muster: muster, ab: ab, vorher: null };
        Store.saveRechUnternehmen(u);
        return { ok: true };
    }

    // Nummer fuer Typ/Jahr/lfd zum heutigen Datum (Store-Haken)
    // Im Server-Modus null: der Server formatiert selbst, die Store-Haken nehmen das Standardformat.
    function nummer(typ, jahr, lfd) {
        if (serverVergibt()) return null;
        return format(typ, jahr, lfd, einstellungFuer(heute()));
    }

    return { format: format, einstellungFuer: einstellungFuer, pruefeMuster: pruefeMuster, wechseln: wechseln, nummer: nummer, praefix: praefix };
})();
