// ============================================
// RechFormularUi — neues Rechnungs-/Angebotsformular (PC: Formular + Live-Vorschau, Handy: 3 Schritte)
//
// Seite 'beleg-neu' (auch 'rechnung-neu'/'angebot-neu') in rechnungen/js/app.js. Speichert NUR ueber RechFormular
// (Entwurf ohne Nummer; Nummer erst beim Fertigstellen). Das alte Formular (rechnung.js) bleibt fuer das Bearbeiten
// bestehender Dokumente. Fachpruefungen: RechPruefung (rechnung-pruefung.js), Vorschau: RechLayout + RechPdf.
// Teil 1 (reine Funktionen, ohne DOM) ist in Node testbar: test/test-rechnung-formular-ui.js.
// Alle Nutzerdaten gehen ueber Utils.escapeHtml; keine Inline-Styles (css/rechnung-formular.css).
// ============================================
var RechFormularUi = (function () {
    var VORLAGEN = [['schlicht', 'Schlicht'], ['modern', 'Modern'], ['klassisch', 'Klassisch']];
    var VORLAGE_KEY = 'stackr_rech_vorlage';   // einziger Ort des localStorage-Schluessels
    var INTERVALLE = [['monatlich', 'Monatlich'], ['quartal', 'Quartalsweise'], ['halbjaehrlich', 'Halbjährlich'], ['jaehrlich', 'Jährlich'], ['woechentlich', 'Wöchentlich']];
    var EINHEITEN = ['Stück', 'Std.', 'pauschal'];
    var SCHRITTE = [{ nr: 1, titel: 'Wer?' }, { nr: 2, titel: 'Was?' }, { nr: 3, titel: 'Fertig?' }];

    function esc(v) { return Utils.escapeHtml(v === undefined || v === null ? '' : String(v)); }
    function zahl(v) { var n = parseFloat(String(v === undefined || v === null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : 0; }

    // ---------------------------------------------------------------- Teil 1: reine Funktionen

    function leerePosition(isKlein) {
        return { beschreibung: '', menge: 1, einheit: 'Stück', einzelpreis: '', mwstSatz: isKlein ? 0 : 19, lagerArtikelId: null };
    }

    function plusTage(iso, n) {
        var d = new Date(iso + 'T12:00:00');
        d.setDate(d.getDate() + n);
        return d.toLocaleDateString('sv-SE');
    }

    function neuerZustand(typ, heute, isKlein) {
        return {
            id: '', typ: typ || 'rechnung', kundeId: '',
            neuerKunde: { firma: '', ansprechpartner: '', strasse: '', plz: '', ort: '', email: '', land: 'DE', ustIdNr: '' },
            positionen: [leerePosition(isKlein)],
            datum: heute, datumsOption: 'faelligkeit', faelligkeit: plusTage(heute, 14),
            lieferdatum: '', lieferVon: '', lieferBis: '',
            zahlungsbedingungen: 'Zahlbar innerhalb von 14 Tagen nach Rechnungserhalt.', notizen: '', steuerbefreiung: '', leitwegId: '',
            wiederholen: false, intervall: 'monatlich',
            datumBestaetigt: ''
        };
    }

    function zustandAusEntwurf(dok, heute, isKlein) {
        var z = neuerZustand(dok.typ, heute, isKlein);
        ['id', 'typ', 'kundeId', 'datum', 'datumsOption', 'faelligkeit', 'lieferdatum', 'lieferVon', 'lieferBis',
            'zahlungsbedingungen', 'notizen', 'steuerbefreiung', 'leitwegId', 'verkaufsplattform', 'wiederholen', 'intervall'].forEach(function (k) {
            if (dok[k] !== undefined && dok[k] !== null) z[k] = dok[k];
        });
        if (Array.isArray(dok.positionen) && dok.positionen.length) {
            z.positionen = dok.positionen.map(function (p) { return Object.assign({}, p); });
        }
        if (!z.faelligkeit) z.faelligkeit = plusTage(z.datum || heute, 14);
        return z;
    }

    function positionLeer(p) {
        return !String(p.beschreibung || '').trim() && !(zahl(p.einzelpreis) > 0);
    }

    // Felder nur nach Einstellung (Paragraf 19 / Regelsteuer / 25a / EU-B2B)
    function felderFuer(o) {
        var klein = !!o.isKlein;
        var euB2B = !!o.euB2B;
        var dritt = !!o.drittland;
        return {
            mwstWahl: !klein && !euB2B,               // KU weist nie Steuer aus; Reverse Charge = immer 0 %
            reverseCharge: euB2B,
            igArt: euB2B || dritt,                    // Ware/Leistung (Kz. 41/21, Ausfuhr)
            diff25a: !klein && !!o.hat25a,            // Paragraf 25a nur, wenn im Lager ueberhaupt vorkommend
            leitweg: o.typ === 'rechnung' || o.typ === 'gutschrift',
            lieferfelder: o.typ !== 'angebot',
            wiederholen: o.typ === 'rechnung'
        };
    }

    // Befreiungsgrund nur zeigen, wenn eine 0-%-Position ohne bekannten Grund (KU/EU-B2B/Drittland/25a) vorkommt
    function zeigeBefreiung(positionen, o) {
        if (o.typ === 'angebot' || o.isKlein || o.euB2B || o.drittland) return false;
        return (positionen || []).some(function (p) { return !p.differenzbesteuert && Number(p.mwstSatz) === 0 && zahl(p.einzelpreis) > 0; });
    }

    // Formularzustand -> Dokument fuer RechFormular.speichereEntwurf
    function dokumentAusZustand(z, o) {
        var klein = !!o.isKlein, euB2B = !!o.euB2B;
        var positionen = z.positionen.filter(function (p) { return !positionLeer(p); }).map(function (p) {
            var diff = !!p.differenzbesteuert;
            return {
                beschreibung: String(p.beschreibung || '').trim(),
                menge: zahl(p.menge),
                einheit: p.einheit || 'Stück',
                einzelpreis: zahl(p.einzelpreis),
                mwstSatz: diff ? null : ((klein || euB2B) ? 0 : zahl(p.mwstSatz)),
                lagerArtikelId: p.lagerArtikelId || null,
                igArt: p.igArt || undefined,
                differenzbesteuert: diff || undefined,
                warenart: diff ? (p.warenart || 'gebraucht') : undefined,
                einkaufspreis: (diff && !p.lagerArtikelId) ? zahl(p.einkaufspreis) : undefined
            };
        });
        var dok = {
            typ: z.typ,
            kundeId: z.kundeId === '__new__' ? '' : z.kundeId,
            datum: z.datum,
            datumsOption: z.datumsOption || 'faelligkeit',
            faelligkeit: (z.datumsOption || 'faelligkeit') === 'faelligkeit' ? z.faelligkeit : '',
            lieferdatum: z.lieferdatum || '', lieferVon: z.lieferVon || '', lieferBis: z.lieferBis || '',
            positionen: positionen,
            zahlungsbedingungen: String(z.zahlungsbedingungen || '').trim(),
            notizen: String(z.notizen || '').trim(),
            steuerbefreiung: String(z.steuerbefreiung || '').trim() || undefined,
            leitwegId: String(z.leitwegId || '').trim(),
            verkaufsplattform: z.verkaufsplattform || '',
            wiederholen: z.typ === 'rechnung' && !!z.wiederholen,
            intervall: z.intervall || 'monatlich'
        };
        if (z.id) dok.id = z.id;
        return dok;
    }

    // Position aus einer Produktvorlage (wie im alten Formular, rechnung.js)
    function positionAusProdukt(prod, isKlein) {
        return {
            beschreibung: prod.name + (prod.beschreibung ? ' - ' + prod.beschreibung : ''),
            menge: 1, einheit: prod.einheit || 'Stück', einzelpreis: prod.preis,
            mwstSatz: isKlein ? 0 : (prod.mwstSatz !== undefined ? prod.mwstSatz : 19), lagerArtikelId: null
        };
    }

    // Handy-Schrittlogik: Weiter nur, wenn das Pflichtfeld des Schritts in Ordnung ist
    function schrittPruefung(nr, z) {
        if (nr === 1) {
            if (z.kundeId === '__new__') {
                var k = z.neuerKunde || {};
                if (!String(k.firma || '').trim() && !String(k.ansprechpartner || '').trim()) {
                    return { ok: false, text: 'Bitte Firma oder Ansprechpartner des neuen Kunden angeben.', feld: 'rfNkFirma' };
                }
                return { ok: true };
            }
            if (!z.kundeId) return { ok: false, text: 'Bitte einen Kunden wählen oder neu anlegen.', feld: 'rfKunde' };
            return { ok: true };
        }
        if (nr === 2) {
            var echte = (z.positionen || []).filter(function (p) { return !positionLeer(p); });
            if (!echte.length) return { ok: false, text: 'Bitte mindestens eine Position mit Beschreibung und Preis erfassen.', feld: 'rfPos1Beschreibung' };
            if (!echte.some(function (p) { return zahl(p.einzelpreis) > 0 && zahl(p.menge) > 0; })) {
                return { ok: false, text: 'Mindestens eine Position braucht einen Preis über 0 €.', feld: 'rfPos1Einzelpreis' };
            }
            return { ok: true };
        }
        return { ok: true };
    }

    // Beim Fertigstellen eines alten Entwurfs: Datum anbieten. null = keine Frage noetig.
    function datumsFrage(datum, heute, periodeGesperrt, bestaetigt) {
        if (!datum) return null;
        if (periodeGesperrt) return 'gesperrt';
        if (datum < heute && bestaetigt !== datum) return 'alt';
        return null;
    }

    // Zu welchem Schritt (Handy) gehoert ein Fehlerort
    function schrittFuerFeld(feld) {
        if (!feld) return 3;
        if (feld.art === 'kunde') return 1;
        if (feld.art === 'position') return 2;
        return 3;
    }

    function feldId(feld) {
        if (!feld) return '';
        if (feld.art === 'kunde') return 'rfKunde';
        if (feld.art === 'steuerbefreiung') return 'rfBefreiung';
        if (feld.art === 'position') {
            var sp = { beschreibung: 'Beschreibung', menge: 'Menge', einzelpreis: 'Einzelpreis', igart: 'IgArt', mwst: 'Mwst' }[feld.spalte] || 'Beschreibung';
            return 'rfPos' + (feld.zeile || 1) + sp;
        }
        return '';
    }

    // ---------------------------------------------------------------- Teil 2: Oberflaeche (braucht DOM)

    var z = null;              // Zustand des offenen Formulars
    var schritt = 1;
    var vorlage = 'schlicht';
    var beschaeftigt = false;
    var timer = null;

    function $(id) { return document.getElementById(id); }
    function heute() { return Utils.todayISO(); }
    function einst() { return Store.getSettings(); }
    function istKlein() { return z && z.festKlein !== undefined ? z.festKlein : einst().ustMode === 'klein'; }
    function kunden() { return Store.getRechCustomers().filter(function (c) { return !c.archiviert && !c.storniert; }); }
    function kundeVon(id) { return Store.getRechCustomers().find(function (c) { return c.id === id; }) || null; }
    function euListe() { return (typeof Vorsteuer !== 'undefined' && Vorsteuer.EU_LAENDER) ? Vorsteuer.EU_LAENDER : RechPruefung.EU_LAENDER; }

    function kontext() {
        var kd = z.kundeId && z.kundeId !== '__new__' ? kundeVon(z.kundeId) : null;
        var klein = istKlein();
        var hat25a = false;
        try { hat25a = Store.getPurchases(true).some(function (a) { return a.differenzbesteuert; }); } catch (e) { /* ohne Lager */ }
        return {
            isKlein: klein, kunde: kd, typ: z.typ, hat25a: hat25a,
            euB2B: RechPruefung.istEuB2B(kd, klein, euListe()),
            drittland: RechPruefung.istDrittland(kd, klein, euListe())
        };
    }

    // Gewaehlte Rechnungsvorlage ('schlicht'|'modern'|'klassisch'), Fallback 'schlicht'
    function gewaehlteVorlage() {
        try { var v = localStorage.getItem(VORLAGE_KEY); if (v && VORLAGEN.some(function (x) { return x[0] === v; })) return v; } catch (e) { /* egal */ }
        return 'schlicht';
    }

    function ladeVorlage() {
        vorlage = gewaehlteVorlage();
    }

    // ---- Aufbau ----
    function render(params) {
        params = params || {};
        ladeVorlage();
        var entwurf = params.entwurfId ? Store.getRechEntwuerfe().find(function (d) { return d.id === params.entwurfId; }) : null;
        // Entwurf aus einem Verkauf: Steuerbehandlung des Verkaufs statt der heutigen Einstellung
        var festKlein = entwurf && entwurf.ausVerkaufIds ? !!entwurf.isKlein : undefined;
        var klein = festKlein !== undefined ? festKlein : einst().ustMode === 'klein';
        z = entwurf ? zustandAusEntwurf(entwurf, heute(), klein) : neuerZustand(params.typ || 'rechnung', heute(), klein);
        // Neuer Beleg: erste Plattform vorbelegt, wie im alten Formular
        if (!entwurf) z.verkaufsplattform = (Store.getPlatforms ? Store.getPlatforms() : [])[0] || '';
        if (!entwurf && params.kundeId) z.kundeId = params.kundeId;
        if (!entwurf && Array.isArray(params.positionen) && params.positionen.length) z.positionen = params.positionen.map(function (p) { return Object.assign({}, p); });
        z.datumBestaetigt = '';
        z.festKlein = festKlein;
        schritt = 1;
        beschaeftigt = false;
        var o = kontext();
        var f = felderFuer(o);
        var titel = (entwurf ? 'Entwurf weiterbearbeiten' : (z.typ === 'angebot' ? 'Neues Angebot' : (z.typ === 'gutschrift' ? 'Neue Gutschrift' : 'Neue Rechnung')));
        var h = '<div class="rf" id="rfRoot" data-schritt="1">';
        h += '<div class="page-header"><h2>' + esc(titel) + '</h2></div>';
        h += '<nav class="rf-schritte" aria-label="Schritte">' + SCHRITTE.map(function (s) {
            return '<button type="button" class="rf-schrittkopf" data-rf="schritt" data-nr="' + s.nr + '"' + (s.nr === 1 ? ' aria-current="step"' : '') + '><span class="rf-schrittnr">' + s.nr + '</span> ' + esc(s.titel) + '</button>';
        }).join('') + '</nav>';
        h += '<div class="rf-fehler" id="rfFehler" role="alert" aria-live="assertive" hidden></div>';
        h += '<div class="rf-grid"><form class="rf-form" id="rfForm" novalidate autocomplete="off">';

        // Schritt 1: Wer?
        h += '<section class="rf-karte rf-schritt" data-schritt="1" aria-labelledby="rfT1"><h3 id="rfT1">Wer bekommt ' + (z.typ === 'angebot' ? 'das Angebot' : 'die ' + (z.typ === 'gutschrift' ? 'Gutschrift' : 'Rechnung')) + '?</h3>';
        h += '<div class="rf-feld"><label for="rfKundeSuche">Kunde suchen</label><input class="form-input" type="search" id="rfKundeSuche" placeholder="Name oder Kundennummer" autocomplete="off"></div>';
        h += '<div class="rf-feld"><label for="rfKunde">Kunde</label><select class="form-select" id="rfKunde" aria-describedby="rfRc">' + kundenOptionen('') + '</select></div>';
        h += '<div class="rf-hinweis" id="rfRc" hidden></div>';
        h += '<fieldset class="rf-neukunde" id="rfNeuKunde" hidden><legend>Neuer Kunde</legend>';
        [['Firma', 'Firma', 'rfNkFirma'], ['Ansprechpartner', 'Ansprechpartner', 'rfNkAnsprech'], ['Straße', 'Strasse', 'rfNkStrasse'], ['PLZ', 'Plz', 'rfNkPlz'], ['Ort', 'Ort', 'rfNkOrt'], ['E-Mail', 'Email', 'rfNkEmail'], ['Land (2 Buchstaben)', 'Land', 'rfNkLand'], ['USt-IdNr. (nur Ausland, B2B)', 'UstIdNr', 'rfNkUstIdNr']].forEach(function (c) {
            h += '<div class="rf-feld"><label for="' + c[2] + '">' + esc(c[0]) + '</label><input class="form-input" id="' + c[2] + '" maxlength="80"></div>';
        });
        h += '</fieldset></section>';

        // Schritt 2: Was?
        h += '<section class="rf-karte rf-schritt" data-schritt="2" aria-labelledby="rfT2"><h3 id="rfT2">Was wurde geliefert oder geleistet?</h3>';
        h += '<div id="rfPositionen"></div>';
        h += '<div class="rf-knopfreihe"><button type="button" class="btn btn-outline rf-knopf" data-rf="pos-neu"><i class="ti ti-plus" aria-hidden="true"></i> Freie Zeile</button>';
        // Eine Gutschrift verkauft keine Ware: kein Lagerzugriff
        if (z.typ !== 'gutschrift') h += '<button type="button" class="btn btn-outline rf-knopf" data-rf="lager"><i class="ti ti-package" aria-hidden="true"></i> Aus dem Lager</button>';
        h += '</div>';
        var produkte = Store.getRechProducts ? Store.getRechProducts() : [];
        if (produkte.length) {
            h += '<div class="rf-feld"><label for="rfProdukt">Aus Produktvorlage</label><select class="form-select" id="rfProdukt"><option value="">– Vorlage wählen –</option>'
                + produkte.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('') + '</select></div>';
        }
        h += '<div class="rf-summe" id="rfSumme" aria-live="polite"></div></section>';

        // Schritt 3: Fertig?
        h += '<section class="rf-karte rf-schritt" data-schritt="3" aria-labelledby="rfT3"><h3 id="rfT3">Fast fertig</h3>';
        h += '<details class="rf-mehr" id="rfMehr"><summary>Datum, Zahlungsziel, Texte</summary><div class="rf-mehr-inhalt">';
        h += '<div class="rf-feld"><label for="rfDatum">' + (z.typ === 'angebot' ? 'Angebotsdatum' : 'Rechnungsdatum') + '</label><input class="form-input" type="date" id="rfDatum"></div>';
        h += '<div class="rf-hinweis" id="rfDatumFrage" role="alert" hidden></div>';
        if (f.lieferfelder) {
            h += '<div class="rf-feld"><label for="rfDatumsOption">Weitere Datumsangabe</label><select class="form-select" id="rfDatumsOption">'
                + '<option value="nur_datum">Nur Rechnungsdatum</option><option value="faelligkeit">Fälligkeitsdatum</option><option value="lieferdatum">Lieferdatum</option><option value="lieferzeitraum">Lieferzeitraum</option></select></div>';
            h += '<div class="rf-feld" data-rf-opt="faelligkeit"><label for="rfFaelligkeit">Fällig am</label><input class="form-input" type="date" id="rfFaelligkeit"></div>';
            h += '<div class="rf-feld" data-rf-opt="lieferdatum"><label for="rfLieferdatum">Lieferdatum</label><input class="form-input" type="date" id="rfLieferdatum"></div>';
            h += '<div class="rf-feld" data-rf-opt="lieferzeitraum"><label for="rfLieferVon">Lieferzeitraum von</label><input class="form-input" type="date" id="rfLieferVon"></div>';
            h += '<div class="rf-feld" data-rf-opt="lieferzeitraum"><label for="rfLieferBis">bis</label><input class="form-input" type="date" id="rfLieferBis"></div>';
        }
        h += '<div class="rf-feld"><label for="rfZahlung">Zahlungsbedingungen</label><textarea class="form-textarea" id="rfZahlung" rows="2" maxlength="1000"></textarea></div>';
        h += '<div class="rf-feld" id="rfBefreiungWrap" hidden><label for="rfBefreiung">Grund für 0 % USt (nur Inland)</label><input class="form-input" id="rfBefreiung" maxlength="300" placeholder="z. B. Steuerfrei nach § 4 Nr. 14 UStG"></div>';
        h += '<div class="rf-feld"><label for="rfNotizen">Hinweise auf dem Beleg</label><textarea class="form-textarea" id="rfNotizen" rows="2" maxlength="1000"></textarea></div>';
        var plattformen = (Store.getPlatforms ? Store.getPlatforms() : []).slice();
        if (z.verkaufsplattform && plattformen.indexOf(z.verkaufsplattform) < 0) plattformen.push(z.verkaufsplattform);
        h += '<div class="rf-feld"><label for="rfPlattform">Verkaufsplattform</label><select class="form-select" id="rfPlattform"><option value="">–</option>'
            + plattformen.map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join('') + '</select></div>';
        if (f.leitweg) h += '<div class="rf-feld"><label for="rfLeitweg">Käuferreferenz / Leitweg-ID (für die XRechnung)</label><input class="form-input" id="rfLeitweg" maxlength="80"></div>';
        h += '</div></details>';
        if (f.wiederholen) {
            h += '<div class="rf-wiederholen"><label class="rf-schalter" for="rfWiederholen"><input type="checkbox" role="switch" id="rfWiederholen"> <span>Wiederholen</span></label>';
            h += '<div class="rf-feld" id="rfIntervallWrap" hidden><label for="rfIntervall">Wie oft?</label><select class="form-select" id="rfIntervall">'
                + INTERVALLE.map(function (i) { return '<option value="' + i[0] + '">' + esc(i[1]) + '</option>'; }).join('') + '</select>'
                + '<p class="rf-klein">Die Folgerechnungen entstehen automatisch beim nächsten App-Aufruf nach Fälligkeit des Termins.</p></div></div>';
        }
        h += '</section></form>';

        // Vorschau
        h += '<aside class="rf-rechts" aria-label="Vorschau"><fieldset class="rf-vorlagen"><legend>Vorlage</legend>';
        VORLAGEN.forEach(function (v) {
            h += '<label class="rf-vorlage" for="rfV-' + v[0] + '"><input type="radio" name="rfVorlage" id="rfV-' + v[0] + '" value="' + v[0] + '"' + (v[0] === vorlage ? ' checked' : '') + '><span>' + esc(v[1]) + '</span></label>';
        });
        h += '</fieldset><div class="rf-vorschau-box" id="rfVorschau" aria-label="Vorschau der Rechnung"></div></aside></div>';

        // Aktionsleiste
        h += '<div class="rf-leiste"><button type="button" class="btn btn-outline rf-knopf rf-nur-handy" data-rf="zurueck" id="rfZurueck" hidden>Zurück</button>'
            + '<button type="button" class="btn btn-primary rf-knopf rf-nur-handy" data-rf="weiter" id="rfWeiter">Weiter</button>'
            + '<button type="button" class="btn btn-outline rf-knopf rf-ende" data-rf="entwurf" id="rfEntwurf">Als Entwurf</button>'
            + '<button type="button" class="btn btn-primary rf-knopf rf-ende" data-rf="fertig" id="rfFertig">Fertigstellen</button></div>';
        h += '</div>';
        return h;
    }

    function kundenOptionen(filter) {
        var f = String(filter || '').toLowerCase();
        var h = '<option value="">– Kunde wählen –</option>';
        kunden().filter(function (c) {
            return !f || c.id === z.kundeId || (String(c.firma || '') + ' ' + String(c.ansprechpartner || '') + ' ' + String(c.kundennummer || '')).toLowerCase().indexOf(f) >= 0;
        }).forEach(function (c) {
            h += '<option value="' + esc(c.id) + '"' + (c.id === z.kundeId ? ' selected' : '') + '>' + esc(c.firma || c.ansprechpartner) + (c.kundennummer ? ' (' + esc(c.kundennummer) + ')' : '') + '</option>';
        });
        return h + '<option value="__new__"' + (z.kundeId === '__new__' ? ' selected' : '') + '>+ Neuen Kunden anlegen</option>';
    }

    function positionenHtml() {
        var o = kontext(), f = felderFuer(o);
        return z.positionen.map(function (p, i) {
            var n = i + 1, id = 'rfPos' + n;
            var h = '<div class="rf-pos" role="group" aria-label="Position ' + n + '" data-i="' + i + '">';
            var einheiten = !p.einheit || EINHEITEN.indexOf(p.einheit) >= 0 ? EINHEITEN : EINHEITEN.concat(p.einheit);
            h += '<div class="rf-feld rf-breit"><label for="' + id + 'Beschreibung">Beschreibung' + (p.lagerArtikelId ? ' (aus dem Lager)' : '') + '</label><input class="form-input" id="' + id + 'Beschreibung" maxlength="500" value="' + esc(p.beschreibung) + '" data-f="beschreibung"></div>';
            h += '<div class="rf-feld"><label for="' + id + 'Menge">Menge</label><input class="form-input" type="number" inputmode="decimal" step="any" min="0" max="999999" id="' + id + 'Menge" value="' + esc(p.menge) + '" data-f="menge"></div>';
            h += '<div class="rf-feld"><label for="' + id + 'Einheit">Einheit</label><select class="form-select" id="' + id + 'Einheit" data-f="einheit">'
                + einheiten.map(function (e) { return '<option' + (e === (p.einheit || 'Stück') ? ' selected' : '') + '>' + esc(e) + '</option>'; }).join('') + '</select></div>';
            h += '<div class="rf-feld"><label for="' + id + 'Einzelpreis">Einzelpreis (€)</label><input class="form-input" type="number" inputmode="decimal" step="any" min="0" max="99999999" id="' + id + 'Einzelpreis" value="' + esc(p.einzelpreis) + '" data-f="einzelpreis"></div>';
            if (p.differenzbesteuert) {
                h += '<div class="rf-feld"><span class="rf-marke" title="Differenzbesteuerung nach § 25a UStG, kein offener USt-Ausweis">Diff. § 25a</span></div>';
                if (!p.lagerArtikelId) {
                    h += '<div class="rf-feld"><label for="' + id + 'Ek">Einkaufspreis (€)</label><input class="form-input" type="number" inputmode="decimal" step="any" min="0" id="' + id + 'Ek" value="' + esc(p.einkaufspreis) + '" data-f="einkaufspreis"></div>';
                }
            } else if (f.mwstWahl) {
                h += '<div class="rf-feld"><label for="' + id + 'Mwst">MwSt</label><select class="form-select" id="' + id + 'Mwst" data-f="mwstSatz">'
                    + [19, 7, 0].map(function (s) { return '<option value="' + s + '"' + (Number(p.mwstSatz) === s ? ' selected' : '') + '>' + s + ' %</option>'; }).join('') + '</select></div>';
            }
            if (f.igArt && !p.differenzbesteuert) {
                h += '<div class="rf-feld"><label for="' + id + 'IgArt">Art des Umsatzes</label><select class="form-select" id="' + id + 'IgArt" data-f="igArt">'
                    + '<option value=""' + (p.igArt ? '' : ' selected') + ' disabled>– wählen –</option><option value="ware"' + (p.igArt === 'ware' ? ' selected' : '') + '>Ware</option><option value="leistung"' + (p.igArt === 'leistung' ? ' selected' : '') + '>Dienstleistung</option></select></div>';
            }
            if (f.diff25a && !p.lagerArtikelId) {
                h += '<div class="rf-feld"><label class="rf-haken" for="' + id + 'Diff"><input type="checkbox" id="' + id + 'Diff" data-f="differenzbesteuert"' + (p.differenzbesteuert ? ' checked' : '') + '> Differenzbesteuert (§ 25a)</label></div>';
            }
            h += '<button type="button" class="btn btn-outline rf-weg" data-rf="pos-weg" data-i="' + i + '" aria-label="Position ' + n + ' entfernen"><i class="ti ti-trash" aria-hidden="true"></i></button>';
            return h + '</div>';
        }).join('');
    }

    // ---- Zustand <-> Formular ----
    function liesPositionen() {
        var rows = document.querySelectorAll('#rfPositionen .rf-pos');
        Array.prototype.forEach.call(rows, function (row, i) {
            var p = z.positionen[i];
            if (!p) return;
            Array.prototype.forEach.call(row.querySelectorAll('[data-f]'), function (el) {
                var k = el.getAttribute('data-f');
                if (el.type === 'checkbox') p[k] = el.checked;
                else if (k === 'mwstSatz') p[k] = Number(el.value);
                else p[k] = el.value;
            });
            if (p.differenzbesteuert && !p.warenart) p.warenart = 'gebraucht';
        });
    }

    function liesFormular() {
        var v = function (id) { var el = $(id); return el ? el.value : undefined; };
        liesPositionen();
        z.kundeId = v('rfKunde') || '';
        var nk = z.neuerKunde;
        nk.firma = v('rfNkFirma') || ''; nk.ansprechpartner = v('rfNkAnsprech') || ''; nk.strasse = v('rfNkStrasse') || '';
        nk.plz = v('rfNkPlz') || ''; nk.ort = v('rfNkOrt') || ''; nk.email = v('rfNkEmail') || '';
        nk.land = (v('rfNkLand') || 'DE').trim().toUpperCase() || 'DE'; nk.ustIdNr = v('rfNkUstIdNr') || '';
        var neuDatum = v('rfDatum');
        if (neuDatum !== undefined && neuDatum !== z.datum) { z.datum = neuDatum; z.datumBestaetigt = neuDatum; } // selbst gewaehlt = bewusst
        if ($('rfDatumsOption')) {
            z.datumsOption = v('rfDatumsOption'); z.faelligkeit = v('rfFaelligkeit'); z.lieferdatum = v('rfLieferdatum');
            z.lieferVon = v('rfLieferVon'); z.lieferBis = v('rfLieferBis');
        }
        z.zahlungsbedingungen = v('rfZahlung') || ''; z.notizen = v('rfNotizen') || '';
        if ($('rfBefreiung')) z.steuerbefreiung = v('rfBefreiung') || '';
        if ($('rfLeitweg')) z.leitwegId = v('rfLeitweg') || '';
        if ($('rfPlattform')) z.verkaufsplattform = v('rfPlattform') || '';
        if ($('rfWiederholen')) { z.wiederholen = $('rfWiederholen').checked; z.intervall = v('rfIntervall') || 'monatlich'; }
    }

    function fuelleFormular() {
        var s = function (id, val) { var el = $(id); if (el) el.value = val === undefined || val === null ? '' : val; };
        s('rfDatum', z.datum); s('rfDatumsOption', z.datumsOption); s('rfFaelligkeit', z.faelligkeit); s('rfLieferdatum', z.lieferdatum);
        s('rfLieferVon', z.lieferVon); s('rfLieferBis', z.lieferBis); s('rfZahlung', z.zahlungsbedingungen); s('rfNotizen', z.notizen);
        s('rfBefreiung', z.steuerbefreiung); s('rfLeitweg', z.leitwegId); s('rfIntervall', z.intervall); s('rfPlattform', z.verkaufsplattform);
        if ($('rfWiederholen')) $('rfWiederholen').checked = !!z.wiederholen;
        var nk = z.neuerKunde;
        s('rfNkFirma', nk.firma); s('rfNkAnsprech', nk.ansprechpartner); s('rfNkStrasse', nk.strasse); s('rfNkPlz', nk.plz);
        s('rfNkOrt', nk.ort); s('rfNkEmail', nk.email); s('rfNkLand', nk.land); s('rfNkUstIdNr', nk.ustIdNr);
    }

    // ---- Anzeige aktualisieren ----
    function zeichnePositionen() {
        $('rfPositionen').innerHTML = positionenHtml();
        if (typeof Utils.linkOrphanLabels === 'function') Utils.linkOrphanLabels($('rfRoot'));
    }

    function aktualisiereBedingtes() {
        var o = kontext();
        var f = felderFuer(o);
        var rc = $('rfRc');
        if (rc) {
            rc.hidden = !f.reverseCharge;
            if (f.reverseCharge) rc.textContent = 'EU-Geschäftskunde mit USt-IdNr.: Reverse Charge (§ 13b UStG). Die Steuer geht auf den Empfänger über, alle Positionen laufen mit 0 %. Bitte bei jeder Position „Art des Umsatzes“ wählen.';
        }
        $('rfNeuKunde').hidden = z.kundeId !== '__new__';
        var dok = dokumentAusZustand(z, o);
        var bw = $('rfBefreiungWrap');
        if (bw) bw.hidden = !zeigeBefreiung(dok.positionen, { typ: z.typ, isKlein: o.isKlein, euB2B: o.euB2B, drittland: o.drittland });
        var opt = $('rfDatumsOption') ? $('rfDatumsOption').value : '';
        Array.prototype.forEach.call(document.querySelectorAll('[data-rf-opt]'), function (el) { el.hidden = el.getAttribute('data-rf-opt').split(' ').indexOf(opt) < 0; });
        var iw = $('rfIntervallWrap');
        if (iw) iw.hidden = !($('rfWiederholen') && $('rfWiederholen').checked);
    }

    function firmaDaten() {
        var base = Store.getSettings();
        var ud = Store.getRechUnternehmen ? Store.getRechUnternehmen() : {};
        var m = Object.assign({}, base);
        Object.keys(ud).forEach(function (k) { if (ud[k] !== '' && ud[k] !== null && ud[k] !== undefined) m[k] = ud[k]; });
        if (ud.inhaber) m.name = ud.inhaber;
        m.ustMode = base.ustMode;
        var gbr = (Store.get && Store.get('gbr_einstellungen')) || {};
        Object.keys(gbr).forEach(function (k) { if (m[k] === undefined || m[k] === '') m[k] = gbr[k]; });
        return m;
    }

    function aktualisiereVorschau() {
        var box = $('rfVorschau');
        if (!box) return;
        liesFormular();
        var o = kontext();
        var dok = dokumentAusZustand(z, o);
        dok.nummer = 'Entwurf';
        dok.isKlein = o.isKlein;
        var nk = z.neuerKunde;
        var kunde = o.kunde || (z.kundeId === '__new__' ? { firma: nk.firma, ansprechpartner: nk.ansprechpartner, strasse: nk.strasse, plz: nk.plz, ort: nk.ort, land: nk.land, ustIdNr: nk.ustIdNr } : null);
        var firma = firmaDaten();
        try {
            var layout = RechLayout.bauen(dok, firma, kunde, { vorlage: vorlage, farbe: '', logo: firma.logoBase64 || '' });
            box.innerHTML = RechPdf.vorschauHtml(layout, vorlage);
            box.style.setProperty('--rech-akzent', RechPdf.vorschauFarbe(layout));
            box.style.setProperty('--rech-akzent-text', RechPdf.vorschauTextFarbe(layout));
            var summe = $('rfSumme');
            if (summe) summe.textContent = layout.summen.gesamt > 0 ? 'Gesamt: ' + layout.summen.gesamtText : '';
        } catch (e) {
            box.textContent = 'Die Vorschau ist gerade nicht verfügbar.';
        }
    }

    function vorschauSpaeter() {
        clearTimeout(timer);
        timer = setTimeout(aktualisiereVorschau, 120);
    }

    // ---- Fehler ----
    function zeigeFehler(liste) {
        var box = $('rfFehler');
        if (!liste || !liste.length) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;
        box.innerHTML = '<ul>' + liste.map(function (e, i) {
            var ziel = feldId(e.feld);
            var knopf = (ziel || (e.feld && e.feld.art === 'unternehmen'))
                ? ' <button type="button" class="rf-fehler-link" data-rf="zum-feld" data-i="' + i + '">' + esc(e.ort || 'Zum Feld') + '</button>' : '';
            return '<li>' + esc(e.text) + knopf + '</li>';
        }).join('') + '</ul>';
        box._liste = liste;
        var ersterZiel = liste.map(function (e) { return e.feld; }).find(function (fd) { return fd && feldId(fd); });
        if (ersterZiel) springeZu(ersterZiel, false);
    }

    function springeZu(feld, fokus) {
        if (feld.art === 'unternehmen') { RechApp.navigate('unternehmensdaten'); return; }
        gehZuSchritt(schrittFuerFeld(feld));
        if (feld.art === 'steuerbefreiung' || feld.art === 'nummer') { var m = $('rfMehr'); if (m) m.open = true; }
        var el = $(feldId(feld));
        if (el) { el.setAttribute('aria-invalid', 'true'); if (fokus !== false) { el.scrollIntoView({ block: 'center' }); } el.focus(); }
    }

    function loescheFehlerMarken() {
        Array.prototype.forEach.call(document.querySelectorAll('#rfRoot [aria-invalid]'), function (el) { el.removeAttribute('aria-invalid'); });
    }

    // ---- Schritte (Handy) ----
    function gehZuSchritt(nr) {
        schritt = nr;
        var root = $('rfRoot');
        root.setAttribute('data-schritt', String(nr));
        Array.prototype.forEach.call(root.querySelectorAll('.rf-schrittkopf'), function (b) {
            if (Number(b.getAttribute('data-nr')) === nr) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
        });
        $('rfZurueck').hidden = nr === 1;
        $('rfWeiter').hidden = nr === 3;
        // Schrittwechsel auf dem Handy: nach oben, damit die neue Karte sichtbar ist
        if (window.matchMedia && window.matchMedia('(max-width: 719px)').matches) window.scrollTo(0, 0);
    }

    function weiter() {
        liesFormular();
        var r = schrittPruefung(schritt, z);
        if (!r.ok) {
            zeigeFehler([{ text: r.text, feld: null }]);
            var el = $(r.feld); if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
            return;
        }
        zeigeFehler(null);
        loescheFehlerMarken();
        gehZuSchritt(Math.min(3, schritt + 1));
    }

    // ---- Speichern / Fertigstellen ----
    function naechsteKundennummer() {
        var max = 0;
        Store.getRechCustomers(true).forEach(function (c) {
            var m = (c.kundennummer || '').match(/K-(\d+)/);
            if (m) { var n = parseInt(m[1], 10); if (n > max) max = n; }
        });
        return 'K-' + String(max + 1).padStart(3, '0');
    }

    function legeNeuenKundenAn() {
        var nk = z.neuerKunde;
        var kunde = Store.saveRechCustomer({
            id: Store.generateId(), firma: nk.firma.trim(), ansprechpartner: nk.ansprechpartner.trim(),
            strasse: nk.strasse.trim(), plz: nk.plz.trim(), ort: nk.ort.trim(), email: nk.email.trim(),
            land: nk.land || 'DE', ustIdNr: nk.ustIdNr.trim(), kundennummer: naechsteKundennummer(), createdAt: new Date().toISOString()
        });
        z.kundeId = kunde.id;
        z.neuerKunde = neuerZustand('rechnung', heute(), false).neuerKunde;
        $('rfKunde').innerHTML = kundenOptionen('');
        fuelleFormular();
        aktualisiereBedingtes();
    }

    function setzeBeschaeftigt(an) {
        beschaeftigt = an;
        ['rfEntwurf', 'rfFertig', 'rfWeiter'].forEach(function (id) { var b = $(id); if (b) b.disabled = an; });
    }

    function datumsFrageZeigen(art) {
        var box = $('rfDatumFrage');
        var m = $('rfMehr'); if (m) m.open = true;
        gehZuSchritt(3);
        var alt = z.datum.split('-').reverse().join('.'), neu = heute().split('-').reverse().join('.');
        box.hidden = false;
        box.innerHTML = '<p>' + (art === 'gesperrt'
            ? 'Der Zeitraum des Datums ' + esc(alt) + ' ist festgeschrieben. Die Rechnung kann nur mit einem neuen Datum fertiggestellt werden.'
            : 'Dieser Beleg hat das Datum ' + esc(alt) + '. Soll er dieses Datum behalten oder das heutige (' + esc(neu) + ') bekommen? Die Rechnungsnummer wird jetzt vergeben.') + '</p>'
            + '<div class="rf-knopfreihe"><button type="button" class="btn btn-primary rf-knopf" data-rf="datum-heute">Heutiges Datum nehmen</button>'
            + (art === 'gesperrt' ? '' : '<button type="button" class="btn btn-outline rf-knopf" data-rf="datum-behalten">Datum behalten</button>') + '</div>';
        var b = box.querySelector('button'); if (b) b.focus();
    }

    function lagerPruefung(positionen) {
        var fehler = [];
        positionen.forEach(function (p, i) {
            if (!p.lagerArtikelId) return;
            var art = Store.getPurchases(true).find(function (a) { return a.id === p.lagerArtikelId; });
            if (!art || art.storniert || art.status !== 'verfuegbar') {
                fehler.push({ text: 'Position ' + (i + 1) + ': Der Lagerartikel ist nicht mehr verfügbar (bereits verkauft oder gelöscht). Bitte die Position ändern.', feld: { art: 'position', zeile: i + 1, spalte: 'beschreibung' }, ort: 'Zu Position ' + (i + 1) });
            }
        });
        return fehler;
    }

    function speichern(fertig) {
        if (beschaeftigt) return;
        setzeBeschaeftigt(true);
        zeigeFehler(null);
        loescheFehlerMarken();
        liesFormular();
        $('rfDatumFrage').hidden = true;
        var s1 = schrittPruefung(1, z);
        if (!s1.ok && fertig) { setzeBeschaeftigt(false); zeigeFehler([{ text: s1.text, feld: { art: 'kunde' }, ort: 'Zum Kunden' }]); return; }
        if (!s1.ok) z.kundeId = '';   // Entwurf darf ohne Kunde gespeichert werden
        if (fertig) {
            var frage = datumsFrage(z.datum, heute(), !!(Store.isPeriodLocked && Store.isPeriodLocked(z.datum)), z.datumBestaetigt);
            if (frage) { setzeBeschaeftigt(false); datumsFrageZeigen(frage); return; }
        }
        if (z.kundeId === '__new__') legeNeuenKundenAn();
        var o = kontext();
        var dok = dokumentAusZustand(z, o);
        var r = RechFormular.speichereEntwurf(dok);
        if (!r.ok) { setzeBeschaeftigt(false); zeigeFehler([{ text: r.fehler, feld: null }]); return; }
        z.id = r.dokument.id;
        if (!fertig) {
            RechApp.markClean();
            Utils.showToast('Entwurf gespeichert', 'success');
            setzeBeschaeftigt(false);
            RechApp.navigate('dokumente');
            return;
        }
        var lagerFehler = lagerPruefung(dok.positionen);
        if (lagerFehler.length) { setzeBeschaeftigt(false); zeigeFehler(lagerFehler); return; }
        RechFormular.fertigstellen(z.id).then(function (res) {
            setzeBeschaeftigt(false);
            if (!res.ok) { zeigeFehler(res.fehlerDetails || [{ text: res.fehler, feld: null }]); return; }
            var d = res.dokument;
            var hinweise = [];
            if (!res.bereitsFertig && d.typ !== 'gutschrift') (d.positionen || []).forEach(function (p) {
                if (!markiereLagerVerkauft(p.lagerArtikelId)) hinweise.push({ text: 'Ein Artikel aus dem Lager ist nicht mehr verfügbar. Bitte Lager prüfen.', typ: 'warning' });
            });
            var wk = '';
            if (z.wiederholen && z.typ === 'rechnung' && !res.bereitsFertig && !d.ausVerkaufIds && typeof Wiederkehrend !== 'undefined' && Wiederkehrend.regelAnlegen) {
                try { Wiederkehrend.regelAnlegen(d, z.intervall); wk = ' Wiederholung eingerichtet.'; }
                catch (e) { hinweise.push({ text: 'Wiederholung konnte nicht eingerichtet werden.', typ: 'error' }); }
            }
            RechApp.markClean();
            Utils.showToast((z.typ === 'angebot' ? 'Angebot ' : z.typ === 'gutschrift' ? 'Gutschrift ' : 'Rechnung ') + d.nummer + ' erstellt.' + wk, 'success');
            hinweise.forEach(function (h) { Utils.showToast(h.text, h.typ); });
            RechApp.navigate('dokumente');
        }, function () {
            setzeBeschaeftigt(false);
            zeigeFehler([{ text: 'Fertigstellen ist fehlgeschlagen. Der Entwurf ist gespeichert, es wurde keine Nummer verbraucht.', feld: null }]);
        });
    }

    // Lager erst beim Fertigstellen als verkauft markieren, nie beim Entwurf (Entwurf ist kein Beleg).
    // Liefert false, wenn der Artikel nicht mehr verfuegbar ist (dann wird nichts markiert).
    function markiereLagerVerkauft(artId) {
        if (!artId) return true;
        var art = Store.getPurchases(true).find(function (a) { return a.id === artId; });
        if (!art || art.status !== 'verfuegbar') return false;
        Store.savePurchase(Object.assign({}, art, { status: 'verkauft', verkaufsdatum: art.verkaufsdatum || heute() }));
        return true;
    }

    // ---- Lager-Auswahl ----
    function zeigeLager() {
        liesPositionen();
        var benutzt = z.positionen.map(function (p) { return p.lagerArtikelId; }).filter(Boolean);
        var frei = Store.getPurchases(true).filter(function (a) { return !a.storniert && a.status === 'verfuegbar' && benutzt.indexOf(a.id) < 0; });
        var body = '<div class="rf-feld"><label for="rfLagerSuche">Artikel suchen</label><input class="form-input" type="search" id="rfLagerSuche" autocomplete="off"></div>'
            + '<p class="rf-klein">Der Artikel gilt erst als verkauft, wenn du die Rechnung fertigstellst.</p><div class="rf-lagerliste" id="rfLagerListe"></div>';
        RechApp.showModal('Artikel aus dem Lager', body, '<button type="button" class="btn" data-action="rech-close-modal">Fertig</button>');
        var liste = $('rfLagerListe');
        function zeichne() {
            var q = ($('rfLagerSuche').value || '').toLowerCase();
            var treffer = frei.filter(function (a) { return !q || [a.artikelNr, a.marke, a.artikeltyp, a.beschreibung, a.groesse].join(' ').toLowerCase().indexOf(q) >= 0; }).slice(0, 60);
            liste.innerHTML = treffer.length ? treffer.map(function (a) {
                var name = ((a.artikelNr ? '[' + a.artikelNr + '] ' : '') + (a.marke || '') + ' ' + (a.artikeltyp || '') + (a.groesse ? ' (Gr. ' + a.groesse + ')' : '')).trim();
                return '<div class="rf-lagerzeile"><span>' + esc(name || 'Artikel') + (a.beschreibung ? '<br><small>' + esc(a.beschreibung) + '</small>' : '') + '</span>'
                    + '<button type="button" class="btn btn-primary btn-small rf-knopf" data-rf-lager="' + esc(a.id) + '">Hinzufügen</button></div>';
            }).join('') : '<p class="rf-klein">Keine verfügbaren Lagerartikel gefunden.</p>';
        }
        zeichne();
        $('rfLagerSuche').addEventListener('input', zeichne);
        liste.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-rf-lager]') : null;
            if (!b) return;
            var art = frei.find(function (a) { return a.id === b.getAttribute('data-rf-lager'); });
            if (!art) return;
            fuegeLagerArtikelEin(art);
            frei = frei.filter(function (a) { return a.id !== art.id; });
            zeichne();
        });
    }

    function fuegeLagerArtikelEin(art) {
        var klein = istKlein();
        var beschreibung = ((art.artikelNr ? '[' + art.artikelNr + '] ' : '') + (art.marke || '') + ' ' + (art.artikeltyp || '') + (art.beschreibung ? ' – ' + art.beschreibung : '') + (art.groesse ? ' (Gr. ' + art.groesse + ')' : '')).trim();
        var p = { beschreibung: beschreibung, menge: 1, einheit: 'Stück', einzelpreis: '', lagerArtikelId: art.id, mwstSatz: klein ? 0 : 19 };
        if (art.differenzbesteuert && !klein) { p.differenzbesteuert = true; p.mwstSatz = null; p.warenart = art.warenart || 'gebraucht'; }
        // leere erste Zeile ersetzen statt eine leere stehen zu lassen
        if (z.positionen.length === 1 && positionLeer(z.positionen[0]) && !z.positionen[0].lagerArtikelId) z.positionen = [p]; else z.positionen.push(p);
        zeichnePositionen();
        aktualisiereBedingtes();
        vorschauSpaeter();
    }

    // ---- Einstieg ----
    function init() {
        var root = $('rfRoot');
        fuelleFormular();
        zeichnePositionen();
        aktualisiereBedingtes();
        aktualisiereVorschau();
        if (typeof Utils.linkOrphanLabels === 'function') Utils.linkOrphanLabels(root);

        var produktwahl = $('rfProdukt');
        if (produktwahl) produktwahl.addEventListener('change', function () {
            var id = this.value;
            var prod = Store.getRechProducts().find(function (p) { return p.id === id; });
            if (!prod) return;
            liesFormular();
            var p = positionAusProdukt(prod, istKlein());
            if (z.positionen.length === 1 && positionLeer(z.positionen[0]) && !z.positionen[0].lagerArtikelId) z.positionen = [p]; else z.positionen.push(p);
            this.value = '';
            zeichnePositionen(); aktualisiereBedingtes(); vorschauSpaeter();
        });

        root.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('[data-rf]') : null;
            if (!b || !root.contains(b)) return;
            var a = b.getAttribute('data-rf');
            if (a === 'pos-neu') {
                liesPositionen(); z.positionen.push(leerePosition(istKlein())); zeichnePositionen(); aktualisiereBedingtes();
                var neu = $('rfPos' + z.positionen.length + 'Beschreibung'); if (neu) neu.focus();
            } else if (a === 'pos-weg') {
                liesPositionen(); z.positionen.splice(Number(b.getAttribute('data-i')), 1);
                if (!z.positionen.length) z.positionen.push(leerePosition(istKlein()));
                zeichnePositionen(); aktualisiereBedingtes(); vorschauSpaeter();
            } else if (a === 'lager') { zeigeLager(); }
            else if (a === 'weiter') { weiter(); }
            else if (a === 'zurueck') { gehZuSchritt(Math.max(1, schritt - 1)); }
            else if (a === 'schritt') { var nr = Number(b.getAttribute('data-nr')); if (nr < schritt) gehZuSchritt(nr); }
            else if (a === 'entwurf') { speichern(false); }
            else if (a === 'fertig') { speichern(true); }
            else if (a === 'datum-heute') {
                liesFormular();
                var altOffset = z.faelligkeit && z.datum ? Math.round((new Date(z.faelligkeit) - new Date(z.datum)) / 86400000) : 14;
                z.datum = heute(); z.datumBestaetigt = z.datum;
                if (z.datumsOption === 'faelligkeit') z.faelligkeit = plusTage(z.datum, altOffset > 0 ? altOffset : 14);
                fuelleFormular(); speichern(true);
            } else if (a === 'datum-behalten') { liesFormular(); z.datumBestaetigt = z.datum; speichern(true); }
            else if (a === 'zum-feld') { var l = $('rfFehler')._liste || []; var er = l[Number(b.getAttribute('data-i'))]; if (er && er.feld) springeZu(er.feld, true); }
        });

        $('rfKundeSuche').addEventListener('input', function () { liesFormular(); $('rfKunde').innerHTML = kundenOptionen(this.value); });
        $('rfForm').addEventListener('change', function (e) {
            liesFormular();
            if (e.target.id === 'rfKunde' || e.target.id === 'rfDatumsOption' || e.target.id === 'rfWiederholen' || (e.target.getAttribute && e.target.getAttribute('data-f') === 'differenzbesteuert')) {
                if (e.target.id === 'rfKunde') { zeichnePositionen(); }
                if (e.target.getAttribute && e.target.getAttribute('data-f') === 'differenzbesteuert') { zeichnePositionen(); }
                aktualisiereBedingtes();
            }
            if (e.target.getAttribute && e.target.getAttribute('data-f') === 'mwstSatz') aktualisiereBedingtes();
            vorschauSpaeter();
        });
        $('rfForm').addEventListener('input', function (e) {
            if (e.target.getAttribute && e.target.getAttribute('aria-invalid')) e.target.removeAttribute('aria-invalid');
            if (e.target.id === 'rfKundeSuche') return;
            vorschauSpaeter();
            if (e.target.getAttribute && e.target.getAttribute('data-f') === 'einzelpreis') { liesPositionen(); aktualisiereBedingtes(); }
        });
        Array.prototype.forEach.call(root.querySelectorAll('input[name="rfVorlage"]'), function (r) {
            r.addEventListener('change', function () {
                vorlage = this.value;
                try { localStorage.setItem(VORLAGE_KEY, vorlage); } catch (e) { /* egal */ }
                aktualisiereVorschau();
            });
        });
    }

    return {
        render: render, init: init,
        // reine Funktionen (Tests)
        neuerZustand: neuerZustand, zustandAusEntwurf: zustandAusEntwurf, dokumentAusZustand: dokumentAusZustand,
        felderFuer: felderFuer, zeigeBefreiung: zeigeBefreiung, schrittPruefung: schrittPruefung,
        datumsFrage: datumsFrage, schrittFuerFeld: schrittFuerFeld, feldId: feldId, positionLeer: positionLeer,
        positionAusProdukt: positionAusProdukt,
        gewaehlteVorlage: gewaehlteVorlage,
        firmaDaten: firmaDaten
    };
})();
if (typeof window !== 'undefined') window.RechFormularUi = RechFormularUi;
