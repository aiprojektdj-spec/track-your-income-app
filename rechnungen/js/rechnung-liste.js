// ============================================
// RechListe — Rechnungsliste (Seite 'dokumente'): Filter mit Summen, Suche, Zeilen/Karten.
// filtern() ist rein (testbar); die Aktionen selbst liegen weiter in Dokumente (dokumente.js).
// Keine Inline-Styles/onclick (CSP), Layout in css/rechnung-liste.css.
// ============================================
var RechListe = (function () {
    var OFFEN = ['offen', 'versendet', 'ueberfaellig'];
    var FILTER = [['alle', 'Alle'], ['entwuerfe', 'Entwürfe'], ['offen', 'Offen'], ['ueberfaellig', 'Überfällig'], ['bezahlt', 'Bezahlt']];
    var TYPEN = { rechnung: 'Rechnung', angebot: 'Angebot', gutschrift: 'Gutschrift', stornorechnung: 'Stornorechnung' };

    // Bleibt ueber das Neuzeichnen nach einer Aktion erhalten
    function leererStand() { return { filter: 'alle', suche: '', typ: '', status: '', von: '', bis: '', kundeId: '' }; }
    var stand = leererStand();
    function zuruecksetzen() { stand = leererStand(); }

    function esc(v) { return Utils.escapeHtml(v === undefined || v === null ? '' : String(v)); }

    function offen(inv) { return inv.typ === 'rechnung' && OFFEN.indexOf(inv.status) !== -1; }
    function ueberfaellig(inv, heute) {
        // Nach Datum; der gespeicherte Status zaehlt nur ohne Faelligkeit
        return offen(inv) && (inv.faelligkeit ? inv.faelligkeit < heute : inv.status === 'ueberfaellig');
    }
    // Angezeigter Status: gemeinsam fuer Badge, Status-Filter und Dashboard
    function statusVon(inv, heute) {
        if (ueberfaellig(inv, heute)) return 'ueberfaellig';
        return inv.status === 'ueberfaellig' ? 'offen' : inv.status;
    }
    function brutto(inv, settings) { return RechnungSummen.fuerRechnung(inv, settings).brutto; }
    function gezahlt(inv) {
        return (inv.teilzahlungen || []).reduce(function (s, t) { return s + (t.betrag || 0); }, 0);
    }

    function betragTexte(b) {
        var fest = (Number(b) || 0).toFixed(2);
        return [fest, fest.replace('.', ','), (Number(b) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })];
    }

    // opts: filter, suche, typ, status, von, bis, kundeId, kunden (id -> Name), settings, heute
    // Die Summen gelten immer fuer den ganzen Bestand, unabhaengig von Filter und Suche.
    function filtern(rechnungen, opts) {
        opts = opts || {};
        var filter = opts.filter || 'alle';
        var suche = String(opts.suche || '').trim().toLowerCase().replace(/\s*€$/, '');
        var heute = opts.heute || Utils.todayISO();
        var settings = opts.settings || Store.getSettings();
        var kunden = opts.kunden || {};
        var summeOffen = 0, summeUeberfaellig = 0;

        var zeilen = (rechnungen || []).filter(function (inv) {
            var istEntwurf = inv.status === 'entwurf';
            if (offen(inv)) {
                var rest = Math.max(0, brutto(inv, settings) - gezahlt(inv));
                summeOffen += rest;
                if (ueberfaellig(inv, heute)) summeUeberfaellig += rest;
            }
            if (filter === 'entwuerfe' && !istEntwurf) return false;
            if (filter === 'offen' && !offen(inv)) return false;
            if (filter === 'ueberfaellig' && !ueberfaellig(inv, heute)) return false;
            if (filter === 'bezahlt' && !(inv.status === 'bezahlt' && inv.typ !== 'stornorechnung')) return false;
            if (opts.typ && inv.typ !== opts.typ) return false;
            if (opts.status && statusVon(inv, heute) !== opts.status) return false;
            if (opts.kundeId && inv.kundeId !== opts.kundeId) return false;
            if (opts.von && (inv.datum || '') < opts.von) return false;
            if (opts.bis && (inv.datum || '') > opts.bis) return false;
            if (suche) {
                var heu = [inv.nummer || (istEntwurf ? 'entwurf' : ''), kunden[inv.kundeId] || '', inv.datum ? Utils.formatDate(inv.datum) : '']
                    .concat(betragTexte(brutto(inv, settings))).join(' ').toLowerCase();
                if (heu.indexOf(suche) === -1) return false;
            }
            return true;
        });

        // Entwuerfe oben, sonst neueste zuerst
        zeilen.sort(function (a, b) {
            var e = (b.status === 'entwurf') - (a.status === 'entwurf');
            return e || String(b.datum || '').localeCompare(String(a.datum || '')) || String(b.nummer || '').localeCompare(String(a.nummer || ''));
        });
        return { zeilen: zeilen, summeOffen: RechnungSummen.r2(summeOffen), summeUeberfaellig: RechnungSummen.r2(summeUeberfaellig) };
    }

    // ---- Darstellung ----
    function alleDokumente() {
        return Store.getRechInvoices().concat(Store.getRechEntwuerfe ? Store.getRechEntwuerfe() : []);
    }
    function kundenNamen() {
        var m = {};
        Store.getRechCustomers().forEach(function (c) { m[c.id] = c.firma || c.ansprechpartner || ''; });
        return m;
    }
    function nurLesen() { return !!(Store._isReadonlyCompany && Store._isReadonlyCompany()); }

    function knopf(aktion, id, text, klasse, label) {
        return '<button type="button" class="btn rl-knopf ' + (klasse || 'btn-outline') + '" data-rl="' + aktion + '" data-id="' + esc(id) + '"' +
            (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + text + '</button>';
    }
    function menue(id, ausloeser, klasse, label, eintraege) {
        return '<div class="rl-menue"><button type="button" class="btn rl-knopf ' + klasse + '" data-rl="menue" aria-expanded="false" aria-controls="' + id + '"' +
            (label ? ' aria-label="' + esc(label) + '"' : '') + '>' + ausloeser + ' <i class="ti ti-chevron-down" aria-hidden="true"></i></button>' +
            '<ul class="rl-liste-menue" id="' + id + '" hidden>' + eintraege.map(function (e) { return '<li>' + e + '</li>'; }).join('') + '</ul></div>';
    }
    function eintrag(aktion, id, text, klasse) {
        return '<button type="button" class="rl-eintrag ' + (klasse || '') + '" data-rl="' + aktion + '" data-id="' + esc(id) + '">' + text + '</button>';
    }

    // Alle bisherigen Zeilenaktionen, gleiche Bedingungen wie in der alten Dokumentenliste
    function mehrEintraege(inv) {
        var id = inv.id, e = [eintrag('vorschau', id, 'Vorschau / Drucken')];
        var gestellt = Store._isRechInvoiceLocked(inv);
        var zahlbar = OFFEN.indexOf(inv.status) !== -1;
        if (inv.typ !== 'stornorechnung' && !gestellt) e.push(eintrag('bearbeiten', id, 'Bearbeiten'));
        else if (inv.typ !== 'stornorechnung' && inv.status !== 'storniert') {
            e.push('<span class="rl-gesperrt"><i class="ti ti-lock" aria-hidden="true"></i> Gestellt: nur per Storno korrigierbar (§14 UStG)</span>');
        }
        if (zahlbar) e.push(eintrag('bezahlt', id, 'Als bezahlt markieren'));
        if (inv.status === 'bezahlt' && !inv.ausVerkaufIds && (inv.typ === 'rechnung' || inv.typ === 'gutschrift')) e.push(eintrag('bezahltZurueck', id, '„Bezahlt“ zurücknehmen'));
        if (inv.versendet && inv.status !== 'storniert') e.push(eintrag('versendetZurueck', id, '„Versendet“ zurücknehmen'));
        if (inv.typ === 'rechnung' && zahlbar) {
            e.push(eintrag('teilzahlung', id, 'Teilzahlung erfassen'));
            e.push(eintrag('mahnung', id, 'Mahnung erstellen'));
            e.push(eintrag('versenden', id, 'Versenden'));
        }
        if (inv.typ === 'angebot' && inv.status === 'offen' && !inv._convertedToInvoiceId) e.push(eintrag('umwandeln', id, 'In Rechnung umwandeln'));
        if (!inv.ausVerkaufIds && (inv.typ === 'rechnung' || inv.typ === 'angebot')) e.push(eintrag('duplizieren', id, 'Duplizieren'));
        if (inv.typ === 'rechnung' || inv.typ === 'gutschrift') e.push(eintrag('xrechnung', id, 'XRechnung (XML) exportieren'));
        if (inv.typ !== 'stornorechnung' && inv.status !== 'storniert') {
            e.push(eintrag('storno', id, inv.typ === 'angebot' ? 'Zurückziehen' : 'Stornieren', 'rl-gefahr'));
        }
        return e;
    }

    function statusBadge(inv, heute) {
        var s = statusVon(inv, heute);
        var b = { entwurf: ['badge-neutral', 'Entwurf'], bezahlt: ['badge-success', 'Bezahlt'], ueberfaellig: ['badge-danger is-alert', 'Überfällig'],
            storniert: ['badge-neutral', 'Storniert'], versendet: ['badge-warning', 'Versendet'] }[s] || ['badge-info', 'Offen'];
        return '<span class="badge ' + b[0] + '">' + b[1] + '</span>';
    }

    function zusatz(inv) {
        var h = [];
        if (inv.versendet && inv.versandDatum) h.push('<i class="ti ti-send" aria-hidden="true"></i> versendet ' + Utils.formatDate(inv.versandDatum));
        var lager = (inv.positionen || []).filter(function (p) { return p.lagerArtikelId; }).length;
        if (lager) h.push(lager + ' Lagerartikel');
        var eb = (inv.verknuepfteEigenbelege || []).length;
        if (eb) h.push(eb + ' Eigenbelege');
        if (inv.bezahltDurch === 'bank-auto' && inv.status === 'bezahlt') h.push('<span class="rl-auto">✓ automatisch</span>');
        if (inv.typ === 'angebot' && inv._convertedToInvoiceId) h.push('Rechnung erstellt');
        return h.length ? '<div class="rl-zusatz">' + h.join(' · ') + '</div>' : '';
    }

    function zeile(inv, kunden, settings, heute) {
        var entwurf = inv.status === 'entwurf';
        var summe = brutto(inv, settings);
        var teil = gezahlt(inv);
        var nr = entwurf ? 'Entwurf' : (inv.nummer || '-');
        var name = entwurf && !inv.nummer ? 'Entwurf' : nr;
        var h = '<li class="rl-zeile' + (inv.status === 'storniert' ? ' rl-storniert' : '') + '">';
        h += '<div class="rl-nr"><strong>' + esc(nr) + '</strong><span class="rl-zusatz">' + esc(TYPEN[inv.typ] || inv.typ) + ' · ' + Utils.formatDate(inv.datum) +
            (inv.faelligkeit && !entwurf ? ' · fällig ' + Utils.formatDate(inv.faelligkeit) : '') + '</span></div>';
        h += '<div class="rl-kunde">' + esc(kunden[inv.kundeId] || '-') + zusatz(inv) + '</div>';
        h += '<div class="rl-betrag">' + (entwurf && !(inv.positionen || []).length ? '-' : Utils.formatCurrency(summe));
        if (teil > 0 && inv.status !== 'bezahlt' && inv.status !== 'storniert') {
            h += '<div class="rl-zusatz">gezahlt ' + Utils.formatCurrency(teil) + ' · Rest ' + Utils.formatCurrency(Math.max(0, summe - teil)) + '</div>';
        }
        h += '</div><div class="rl-status">' + statusBadge(inv, heute) + '</div><div class="rl-aktionen">';
        if (entwurf) {
            h += knopf('weiter', inv.id, 'Weiter', 'btn-primary');
            h += knopf('entwurfLoeschen', inv.id, 'Löschen', '', 'Entwurf löschen');
        } else {
            if (ueberfaellig(inv, heute)) h += knopf('mahnung', inv.id, 'Mahnen', 'rl-mahnen', name + ' mahnen');
            h += knopf('pdf', inv.id, 'PDF', '', 'PDF ' + name + ' herunterladen');
            h += knopf('teilen', inv.id, 'Teilen', '', name + ' teilen');
            h += menue('rlMehr-' + esc(inv.id), 'Mehr', 'btn-outline', 'Weitere Aktionen zu ' + name, mehrEintraege(inv));
        }
        return h + '</div></li>';
    }

    function ergebnisHtml(erg, anzahl) {
        if (!erg.zeilen.length) {
            if (anzahl) return '<p class="rl-leer">Kein Beleg passt zu Filter und Suche.</p>';
            return '<div class="rl-leer"><p>Noch keine Rechnungen oder Angebote.</p>' + (nurLesen() ? '' :
                '<button type="button" class="btn rl-knopf rl-neu" data-action="rech-navigate" data-rech-page="rechnung-neu">Erste Rechnung schreiben</button>') + '</div>';
        }
        var kunden = kundenNamen(), settings = Store.getSettings(), heute = Utils.todayISO();
        return '<ul class="rl-zeilen">' + erg.zeilen.map(function (i) { return zeile(i, kunden, settings, heute); }).join('') + '</ul>';
    }

    function auswerten(docs) {
        return filtern(docs, Object.assign({ kunden: kundenNamen() }, stand));
    }

    function option(wert, text, gewaehlt) {
        return '<option value="' + esc(wert) + '"' + (wert === gewaehlt ? ' selected' : '') + '>' + esc(text) + '</option>';
    }
    function auswahl(feld, label, optionen) {
        return '<label class="rl-feld">' + label + '<select class="form-select" data-rl-feld="' + feld + '">' +
            optionen.map(function (o) { return option(o[0], o[1], stand[feld]); }).join('') + '</select></label>';
    }

    function render() {
        var nachgeholt = { neu: 0 };
        if (!nurLesen() && typeof RechAutoEntwurf !== 'undefined') {
            try { nachgeholt = RechAutoEntwurf.nachholen(); } catch (e) { console.error('Auto-Entwuerfe:', e); }
        }
        var docs = alleDokumente();
        var erg = auswerten(docs);
        var h = '<div class="rl" id="rechListe"><div class="page-header rl-kopf"><h2>Rechnungen</h2>';
        if (!nurLesen()) {
            h += '<div class="rl-kopf-knoepfe">' +
                '<button type="button" class="btn btn-outline rl-knopf rl-erechnung" data-action="rech-navigate" data-rech-page="erechnung-empfang">E-Rechnung öffnen</button>' +
                menue('rlNeu', 'Neu', 'rl-neu', '', [eintrag('neu-rechnung', '', 'Rechnung'), eintrag('neu-angebot', '', 'Angebot'), eintrag('neu-gutschrift', '', 'Gutschrift')]) +
                '</div>';
        }
        h += '</div>';

        if (nachgeholt.neu > 0) {
            h += '<p class="rl-hinweis" role="status">' + nachgeholt.neu + (nachgeholt.neu === 1 ? ' neuer Entwurf' : ' neue Entwürfe') + ' aus Verkäufen.</p>';
        }
        var ud = Store.getRechUnternehmen ? Store.getRechUnternehmen() : {};
        if (!ud.firmenname) {
            h += '<p class="rl-hinweis">Für Rechnungen fehlen noch Firmenname und Adresse. ' +
                '<button type="button" class="btn btn-outline rl-knopf" data-action="rech-navigate" data-rech-page="unternehmensdaten">Firmenangaben öffnen</button></p>';
        }

        h += '<div class="rl-filter" role="group" aria-label="Rechnungen filtern">';
        FILTER.forEach(function (f) {
            var summe = f[0] === 'offen' ? erg.summeOffen : f[0] === 'ueberfaellig' ? erg.summeUeberfaellig : null;
            h += '<button type="button" class="rl-chip" data-rl="filter" data-filter="' + f[0] + '" aria-pressed="' + (stand.filter === f[0]) + '">' +
                f[1] + (summe === null ? '' : ' <span class="rl-summe">' + Utils.formatCurrency(summe) + '</span>') + '</button>';
        });
        h += '</div>';

        h += '<input class="form-input rl-suche" type="search" data-rl-feld="suche" aria-label="Suche nach Nummer, Kunde oder Betrag" placeholder="Nummer, Kunde oder Betrag" autocomplete="off" value="' + esc(stand.suche) + '">';

        var kunden = Store.getRechCustomers().map(function (c) { return [c.id, c.firma || c.ansprechpartner || '']; });
        h += '<details class="rl-weitere"' + (stand.typ || stand.status || stand.von || stand.bis || stand.kundeId ? ' open' : '') + '><summary>Weitere Filter</summary><div class="rl-weitere-felder">';
        h += auswahl('typ', 'Dokumenttyp', [['', 'Alle']].concat(Object.keys(TYPEN).map(function (k) { return [k, TYPEN[k]]; })));
        h += auswahl('status', 'Status', [['', 'Alle'], ['entwurf', 'Entwurf'], ['offen', 'Offen'], ['versendet', 'Versendet'], ['bezahlt', 'Bezahlt'], ['ueberfaellig', 'Überfällig'], ['storniert', 'Storniert']]);
        h += '<label class="rl-feld">Von<input class="form-input" type="date" data-rl-feld="von" value="' + esc(stand.von) + '"></label>';
        h += '<label class="rl-feld">Bis<input class="form-input" type="date" data-rl-feld="bis" value="' + esc(stand.bis) + '"></label>';
        h += auswahl('kundeId', 'Kunde', [['', 'Alle']].concat(kunden));
        h += '<button type="button" class="btn btn-outline rl-knopf" data-rl="zuruecksetzen">Filter zurücksetzen</button>';
        h += '</div></details>';

        h += '<p class="rl-treffer" id="rlTreffer" role="status" aria-live="polite">' + trefferText(erg) + '</p>';
        h += '<div id="rlErgebnis">' + ergebnisHtml(erg, docs.length) + '</div></div>';
        return h;
    }

    function trefferText(erg) { return erg.zeilen.length === 1 ? '1 Beleg' : erg.zeilen.length + ' Belege'; }

    function neuZeichnen() {
        var box = document.getElementById('rlErgebnis');
        if (!box) return;
        var docs = alleDokumente();
        var erg = auswerten(docs);
        box.innerHTML = ergebnisHtml(erg, docs.length);
        document.getElementById('rlTreffer').textContent = trefferText(erg);
    }

    // ---- Ereignisse ----
    function schliesseMenues(ausser) {
        var offene = document.querySelectorAll('.rl-menue > [aria-expanded="true"]');
        Array.prototype.forEach.call(offene, function (b) {
            if (b === ausser) return;
            b.setAttribute('aria-expanded', 'false');
            document.getElementById(b.getAttribute('aria-controls')).hidden = true;
        });
    }

    function klick(e) {
        var el = e.target.closest('[data-rl]');
        if (!el) return;
        var was = el.getAttribute('data-rl'), id = el.getAttribute('data-id');
        if (was === 'menue') {
            var auf = el.getAttribute('aria-expanded') !== 'true';
            schliesseMenues(el);
            el.setAttribute('aria-expanded', String(auf));
            document.getElementById(el.getAttribute('aria-controls')).hidden = !auf;
            return;
        }
        // Fokus zurueck auf den Menue-Knopf, damit Dialoge dorthin zurueckkehren koennen
        var liste = el.closest('.rl-menue');
        schliesseMenues();
        if (liste) liste.firstElementChild.focus();

        if (was === 'filter') {
            stand.filter = el.getAttribute('data-filter');
            Array.prototype.forEach.call(document.querySelectorAll('.rl-chip'), function (c) {
                c.setAttribute('aria-pressed', String(c === el));
            });
            neuZeichnen();
        } else if (was === 'zuruecksetzen') {
            zuruecksetzen();
            RechApp.navigate('dokumente');
        } else if (was === 'neu-rechnung') {
            RechApp.navigate('rechnung-neu');
        } else if (was === 'neu-angebot') {
            RechApp.navigate('angebot-neu');
        } else if (was === 'neu-gutschrift') {
            RechApp.navigate('beleg-neu', { typ: 'gutschrift' });
        } else {
            Dokumente.aktion(was, id);
        }
    }

    function eingabe(e) {
        var feld = e.target.getAttribute('data-rl-feld');
        if (!feld) return;
        stand[feld] = e.target.value;
        neuZeichnen();
    }

    function taste(e) {
        if (e.key !== 'Escape') return;
        var menu = e.target.closest('.rl-menue');
        if (!menu) return;
        schliesseMenues();
        menu.firstElementChild.focus();
    }

    // Menue per Tab verlassen. Ohne relatedTarget nicht schliessen (Safari fokussiert Knoepfe beim Klick nicht).
    function fokusWeg(e) {
        var menu = e.target.closest('.rl-menue');
        if (menu && e.relatedTarget && !menu.contains(e.relatedTarget)) schliesseMenues();
    }

    // PDF-Bibliotheken und Schriften im Leerlauf vorladen: sonst verbraucht das Nachladen beim
    // "Teilen" die Nutzeraktion und navigator.share wird abgelehnt
    function ladeVor() {
        if (typeof RechPdfLader === 'undefined' || !Store.getRechInvoices().length) return;
        var laden = function () { RechPdfLader.laden().catch(function () { /* beim Klick erneut */ }); };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(laden, { timeout: 3000 }); else setTimeout(laden, 500);
    }

    var dokumentGebunden = false;
    function init() {
        var wurzel = document.getElementById('rechListe');
        if (!wurzel) return;
        ladeVor();
        wurzel.addEventListener('click', klick);
        wurzel.addEventListener('input', eingabe);
        wurzel.addEventListener('change', eingabe);
        wurzel.addEventListener('keydown', taste);
        wurzel.addEventListener('focusout', fokusWeg);
        if (!dokumentGebunden) {
            dokumentGebunden = true;
            document.addEventListener('click', function (e) { if (!e.target.closest('.rl-menue')) schliesseMenues(); });
        }
    }

    return { filtern: filtern, render: render, init: init, zuruecksetzen: zuruecksetzen, ueberfaellig: ueberfaellig, statusVon: statusVon };
})();
if (typeof window !== 'undefined') window.RechListe = RechListe;
