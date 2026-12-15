// ============================================
// RechPdf — Layout-Objekt (RechLayout.bauen) -> PDF (pdf-lib + Inter) und HTML-Vorschau
//
// erzeuge(layout, vorlage[, libs]) -> Promise<Uint8Array>   libs = {PDFLib, fontkit, fonts:{regular,semibold}}
//     ohne libs wird RechPdfLader.laden() benutzt (Browser).
// dokument(layout, vorlage[, libs, {pdfa}]) -> Promise<PDFDocument> ungespeichert (ZUGFeRD: rech-zugferd.js)
// vorschauHtml(layout, vorlage)    -> String, nur CSS-Klassen (rech-vorschau-*), siehe css/rechnung-vorschau.css
// vorschauFarbe(layout)            -> Akzentfarbe als Hex (fuer element.style.setProperty('--rech-akzent', ..))
// _planen(layout, vorlage, ctx)    -> Seitenplan (Zeichenbefehle je Seite), ohne pdf-lib testbar
//
// Vorlagen: schlicht | modern | klassisch. Die Akzentfarbe (Standard #E8FF4A) wird nur als Linie
// oder Flaeche benutzt, Text ist immer dunkel.
// ============================================
var RechPdf = (function () {
    var W = 595.28, H = 841.89, M = 50, CW = W - 2 * M;
    var STANDARD_AKZENT = '#E8FF4A';
    var DUNKEL = '#111111', GRAU = '#555555', LINIE = '#CCCCCC';
    var VORLAGEN = { schlicht: 1, modern: 1, klassisch: 1 };

    function s(v) { return v === undefined || v === null ? '' : String(v); }

    function vorlagenName(v) { return VORLAGEN[v] ? v : 'schlicht'; }

    // #rgb -> #rrggbb, ungueltig -> Standard
    function hex(h) {
        h = s(h).trim();
        if (/^#[0-9a-fA-F]{3}$/.test(h)) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
        return /^#[0-9a-fA-F]{6}$/.test(h) ? h : STANDARD_AKZENT;
    }

    // Relative Luminanz (WCAG 2.x)
    function luminanz(h) {
        var n = parseInt(hex(h).slice(1), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) {
            v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        }).reduce(function (a, v, i) { return a + v * [0.2126, 0.7152, 0.0722][i]; }, 0);
    }
    function kontrast(a, b) {
        var l1 = luminanz(a), l2 = luminanz(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }
    // Textfarbe fuer Flaechen in der Akzentfarbe: #111 oder #FFF, je nach Kontrast
    function textAuf(akzent) {
        return kontrast(akzent, '#111111') >= kontrast(akzent, '#FFFFFF') ? '#111111' : '#FFFFFF';
    }

    function esc(v) {
        if (typeof Utils !== 'undefined' && Utils.escapeHtml) return Utils.escapeHtml(s(v));
        return s(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // ---------- Text bereinigen (Zeichen, die Inter nicht hat, ersetzen statt abbrechen) ----------
    function bereinige(text, erlaubt) {
        var out = '';
        var str = s(text).replace(/\r\n?/g, '\n').replace(/[   ]/g, ' ')
            .replace(/[‐‑‒]/g, '-').replace(/\t/g, ' ');
        for (var ch of str) { // Iteration nach Codepoints (Emoji = ein Zeichen)
            var cp = ch.codePointAt(0);
            if (ch === '\n') { out += ch; continue; }
            if (cp < 32 || cp === 127 || (cp >= 0x200B && cp <= 0x200F) || cp === 0xFEFF) continue;
            out += (!erlaubt || erlaubt.has(cp)) ? ch : '?';
        }
        return out;
    }

    // ---------- Textumbruch ueber widthOfTextAtSize ----------
    function umbrechen(text, breite, messen) {
        var zeilen = [];
        String(text).split('\n').forEach(function (absatz) {
            var cur = '';
            absatz.split(' ').forEach(function (wort) {
                if (wort === '') return;
                var probe = cur ? cur + ' ' + wort : wort;
                if (messen(probe) <= breite) { cur = probe; return; }
                if (cur) { zeilen.push(cur); cur = ''; }
                // Wort passt nicht auf eine Zeile: nach Zeichen brechen (Binaersuche statt Zeichen fuer Zeichen)
                while (messen(wort) > breite) {
                    var zs = Array.from(wort), lo = 1, hi = zs.length;
                    while (lo < hi) {
                        var mid = (lo + hi + 1) >> 1;
                        if (messen(zs.slice(0, mid).join('')) <= breite) lo = mid; else hi = mid - 1;
                    }
                    zeilen.push(zs.slice(0, lo).join(''));
                    wort = zs.slice(lo).join('');
                }
                cur = wort;
            });
            zeilen.push(cur);
        });
        return zeilen;
    }

    // ---------- Seitenplan ----------
    // ctx: { regular, semibold (haben widthOfTextAtSize), erlaubt: Set|null, logo: {w,h}|null }
    function planen(layout, vorlageName, ctx) {
        layout = layout || {};
        var vn = vorlagenName(vorlageName || (layout.kopf && layout.kopf.vorlage));
        var kopf = layout.kopf || {};
        var absender = layout.absender || {};
        var empf = layout.empfaenger || { name: '', zeilen: [] };
        var sum = layout.summen || { steuerzeilen: [] };
        var zahlung = layout.zahlung || {};
        var fuss = layout.fuss || { teile: [], rechtsform: [] };
        var akzent = hex(kopf.farbe);
        var zeigeSteuer = !!sum.zeigeSteuer;
        var nummer = '';
        (layout.meta || []).forEach(function (m) { if (m.label === 'Nummer') nummer = s(m.wert); });

        var pages = [], p = null, y = 0, inTabelle = false;

        function c(t) { return bereinige(t, ctx.erlaubt); }
        function mess(f, size) {
            var font = f === 'b' ? ctx.semibold : ctx.regular;
            var cache = font.__rechBreiten || (font.__rechBreiten = new Map()); // Messen ist teuer (fontkit)
            return function (t) {
                var k = size + '|' + t, v = cache.get(k);
                if (v === undefined) { v = font.widthOfTextAtSize(t, size); cache.set(k, v); }
                return v;
            };
        }
        function add(op) { p.ops.push(op); }
        // x: linker Rand, bei align 'r' rechter Rand, bei 'c' Mitte
        function fit(t, maxW, f, size) {
            var m = mess(f, size);
            if (m(t) <= maxW) return t;
            var arr = Array.from(t);
            while (arr.length > 1 && m(arr.join('') + '...') > maxW) arr.pop();
            return arr.join('') + '...';
        }
        function text(x, ty, t, size, f, farbe, align, maxW) {
            t = c(t).replace(/\n/g, ' ');
            if (t === '') return;
            if (maxW) t = fit(t, maxW, f, size);
            var wd = mess(f, size)(t);
            var px = align === 'r' ? x - wd : align === 'c' ? x - wd / 2 : x;
            add({ k: 'text', x: px, y: ty, s: t, size: size, f: f, farbe: farbe || DUNKEL });
        }
        function rect(x, ry, rw, rh, farbe) { add({ k: 'rect', x: x, y: ry, w: rw, h: rh, farbe: farbe }); }
        function linie(ry, farbe, dick, x0, x1) { add({ k: 'rect', x: x0 === undefined ? M : x0, y: ry, w: (x1 === undefined ? M + CW : x1) - (x0 === undefined ? M : x0), h: dick, farbe: farbe }); }
        function umbr(t, breite, f, size) { return umbrechen(c(t), breite, mess(f, size)); }
        function logoMasse(maxW, maxH) {
            if (!ctx.logo || !ctx.logo.w || !ctx.logo.h) return null;
            var f = Math.min(maxW / ctx.logo.w, maxH / ctx.logo.h, 1);
            return { w: ctx.logo.w * f, h: ctx.logo.h * f };
        }
        function bild(x, by, m) { add({ k: 'img', x: x, y: by, w: m.w, h: m.h }); }

        // Fusszeile: Zeilen vorab, damit die Hoehe fuer alle Seiten reserviert ist
        var FS = 7.5, FLH = 10;
        var fussZeilen = [];
        var f1 = (fuss.teile || []).map(s).filter(Boolean).join(' · ');
        var f2 = [absender.steuernummer ? 'St.-Nr. ' + absender.steuernummer : '', absender.ustId ? 'USt-IdNr. ' + absender.ustId : ''].filter(Boolean).join(' · ');
        var f3 = (fuss.rechtsform || []).map(s).filter(Boolean).join(' · ');
        [f1, f2, f3].forEach(function (t) { if (t) umbr(t, CW, 'r', FS).forEach(function (z) { fussZeilen.push(z); }); });
        var fussH = 8 + fussZeilen.length * FLH + FLH + 4; // + Zeile "Seite x von y"
        var unten = H - M - fussH - 12;

        // ---- Tabellenspalten ----
        var colPos = M, wPos = 24;
        var wMenge = 48, wEinheit = 40, wEp = 72, wSt = zeigeSteuer ? 48 : 0, wNetto = 72;
        var xNettoR = M + CW;
        var xStR = xNettoR - wNetto;
        var xEpR = xStR - wSt - 0;
        var xEinheit = xEpR - wEp - wEinheit;
        var xMengeR = xEinheit - 4;
        var tx = textAuf(akzent); // Text auf Akzentflaechen
        var xBesch = colPos + wPos;
        var wBesch = xMengeR - wMenge - xBesch - 6;
        var TS = 9.5, TLH = 12.5;

        function tabellenKopf() {
            var hh = 20, hf = vn === 'modern' ? tx : DUNKEL;
            if (vn === 'schlicht') rect(M, y, CW, hh, '#F0F0F0');
            else if (vn === 'modern') rect(M, y, CW, hh, akzent);
            else { linie(y, DUNKEL, 1); linie(y + hh, DUNKEL, 1); }
            var ty = y + 14;
            text(colPos + 4, ty, 'Pos.', 8.5, 'b', hf);
            text(xBesch, ty, 'Beschreibung', 8.5, 'b', hf);
            text(xMengeR, ty, 'Menge', 8.5, 'b', hf, 'r');
            text(xEinheit, ty, 'Einheit', 8.5, 'b', hf);
            text(xEpR - 4, ty, 'Einzelpreis', 8.5, 'b', hf, 'r');
            if (zeigeSteuer) text(xStR - 4, ty, 'USt', 8.5, 'b', hf, 'r');
            text(xNettoR - 4, ty, 'Netto', 8.5, 'b', hf, 'r');
            y += hh + 4;
        }

        function kopfErsteSeite() {
            var mb, titel = kopf.typLabel || 'RECHNUNG';
            if (vn === 'modern') {
                rect(0, 0, W, 64, akzent);
                text(M, 40, titel, 20, 'b', tx);
                mb = logoMasse(140, 44);
                var tw = mess('b', 20)(titel);
                if (mb) bild(W - M - mb.w, 10 + (44 - mb.h) / 2, mb);
                else text(W - M, 38, kopf.firmenname, 11, 'b', tx, 'r', CW - tw - 20);
                y = 64 + 30;
            } else if (vn === 'klassisch') {
                y = M;
                mb = logoMasse(160, 50);
                if (mb) { bild(W / 2 - mb.w / 2, y, mb); y += mb.h + 8; }
                text(W / 2, y + 14, kopf.firmenname, 14, 'b', DUNKEL, 'c', CW);
                y += 26;
                linie(y, DUNKEL, 1.5); linie(y + 3, akzent, 1.5);
                y += 24;
                text(W / 2, y, titel, 16, 'b', DUNKEL, 'c', CW);
                y += 22;
            } else {
                y = M;
                mb = logoMasse(140, 48);
                if (mb) bild(M, y, mb);
                text(W - M, y + 12, kopf.firmenname, 11, 'b', DUNKEL, 'r', CW - (mb ? mb.w + 16 : 0));
                y += Math.max(mb ? mb.h : 0, 20) + 8;
                rect(M, y, CW, 2.5, akzent);
                y += 26;
                text(M, y, titel, 20, 'b', DUNKEL, 'l', CW);
                y += 26;
            }
            // Absender-Einzeiler, Empfaenger links, Meta rechts (nie ueberlappend: links max. LB breit)
            var yy = y, xl = 330, LB = xl - M - 16;
            if (absender.einzeiler) {
                text(M, yy + 8, absender.einzeiler, 7.5, 'r', GRAU, 'l', LB);
                linie(yy + 12, LINIE, 0.5, M, M + LB);
            }
            var ly = yy + 28;
            if (empf.name) umbr(empf.name, LB, 'b', 10.5).forEach(function (z) { text(M, ly, z, 10.5, 'b', DUNKEL, 'l', LB); ly += 14; });
            (empf.zeilen || []).forEach(function (zl) {
                umbr(zl, LB, 'r', 10).forEach(function (z) { text(M, ly, z, 10, 'r', DUNKEL, 'l', LB); ly += 13; });
            });
            var ry = yy + 28, lw = 0;
            (layout.meta || []).forEach(function (m) { lw = Math.max(lw, mess('r', 9)(c(m.label))); });
            (layout.meta || []).forEach(function (m) {
                text(xl, ry, m.label, 9, 'r', GRAU);
                text(M + CW, ry, m.wert, 9.5, 'b', DUNKEL, 'r', M + CW - xl - lw - 10);
                ry += 14;
            });
            y = Math.max(ly, ry) + 22;
        }

        function kopfFolgeSeite() {
            y = M;
            var tt = (kopf.typLabel || 'RECHNUNG') + (nummer ? ' ' + nummer : '');
            text(M, y + 10, tt, 10, 'b', DUNKEL, 'l', CW * 0.6);
            var tw = Math.min(mess('b', 10)(c(tt)), CW * 0.6);
            text(W - M, y + 10, kopf.firmenname, 9, 'r', GRAU, 'r', CW - tw - 16);
            rect(M, y + 18, CW, 1.5, akzent);
            y += 38;
        }

        function neueSeite(erste) {
            p = { ops: [], fuss: true };
            pages.push(p);
            if (erste) kopfErsteSeite(); else kopfFolgeSeite();
            if (inTabelle) tabellenKopf();
        }
        function platz(hh) { if (y + hh > unten) neueSeite(false); }

        neueSeite(true);

        // ---- Positionen ----
        inTabelle = true;
        tabellenKopf();
        (layout.positionen || []).forEach(function (pos) {
            var lines = umbr(pos.beschreibung, wBesch, 'r', TS);
            if (!lines.length) lines = [''];
            // mindestens min(Zeilen, 3) Zeilen zusammenhalten
            platz(Math.min(lines.length, 3) * TLH + 6);
            lines.forEach(function (z, i) {
                if (y + TLH > unten) neueSeite(false);
                var ty = y + 9;
                if (i === 0) {
                    text(colPos + 4, ty, String(pos.nr), TS, 'r', GRAU, 'l', wPos - 4);
                    text(xMengeR, ty, pos.menge, TS, 'r', DUNKEL, 'r', wMenge - 2);
                    text(xEinheit, ty, pos.einheit, TS, 'r', DUNKEL, 'l', wEinheit - 4);
                    text(xEpR - 4, ty, pos.einzelpreisText, TS, 'r', DUNKEL, 'r', wEp - 6);
                    if (zeigeSteuer) text(xStR - 4, ty, pos.steuerText, TS - 1, 'r', GRAU, 'r', wSt - 6);
                    text(xNettoR - 4, ty, pos.nettoText, TS, 'r', DUNKEL, 'r', wNetto - 6);
                }
                text(xBesch, ty, z, TS, 'r', DUNKEL);
                y += TLH;
            });
            y += 4;
            linie(y - 1, '#E4E4E4', 0.5);
            y += 2;
        });
        inTabelle = false;
        y += 8;

        // ---- Summen ----
        var sx = M + CW - 220;
        var nz = (zeigeSteuer ? 1 + (sum.steuerzeilen || []).length : 0);
        platz(nz * 15 + 34);
        function sumZeile(label, wert, fett) {
            text(sx, y + 10, label, fett ? 10.5 : 9.5, fett ? 'b' : 'r', fett ? DUNKEL : GRAU);
            text(M + CW - 4, y + 10, wert, fett ? 10.5 : 9.5, fett ? 'b' : 'r', DUNKEL, 'r');
            y += 15;
        }
        if (zeigeSteuer) {
            sumZeile('Nettobetrag', sum.nettoText, false);
            (sum.steuerzeilen || []).forEach(function (z) { sumZeile(z.label, z.betragText, false); });
        }
        y += 3;
        if (vn === 'modern') rect(sx - 6, y, 226, 22, akzent);
        else if (vn === 'klassisch') { linie(y, DUNKEL, 1, sx - 6, M + CW); linie(y + 22, DUNKEL, 1, sx - 6, M + CW); }
        else { rect(sx - 6, y, 226, 22, '#F0F0F0'); rect(sx - 6, y + 22, 226, 2, akzent); }
        var gf = vn === 'modern' ? tx : DUNKEL;
        text(sx, y + 15, 'Gesamtbetrag', 10.5, 'b', gf);
        text(M + CW - 4, y + 15, sum.gesamtText, 10.5, 'b', gf, 'r', 120);
        y += 40;

        // ---- Textbloecke (zeilenweise mit Seitenumbruch) ----
        function block(titel, zeilenListe) {
            if (!zeilenListe.length) return;
            platz(26);
            if (titel) { text(M, y + 9, titel, 9, 'b', DUNKEL); y += 14; }
            zeilenListe.forEach(function (t) {
                umbr(t, CW, 'r', 9).forEach(function (z) {
                    platz(12);
                    text(M, y + 8, z, 9, 'r', DUNKEL);
                    y += 12;
                });
            });
            y += 8;
        }
        var st = layout.storno;
        if (st) {
            var stz = 'Diese Stornorechnung bezieht sich auf Rechnung Nr. ' + st.nummer + (st.datum ? ' vom ' + st.datum : '') + '.';
            block('Stornierung', [stz].concat(st.grund ? ['Grund: ' + st.grund] : []));
        }
        var zl = [];
        if (zahlung.bedingungen) zl.push(zahlung.bedingungen);
        if (zahlung.bankname) zl.push('Bank: ' + zahlung.bankname);
        if (zahlung.iban) zl.push('IBAN: ' + zahlung.iban);
        if (zahlung.bic) zl.push('BIC: ' + zahlung.bic);
        if (zahlung.iban && zahlung.verwendungszweck) zl.push('Verwendungszweck: ' + zahlung.verwendungszweck);
        if (zahlung.link) zl.push('Zahlungslink: ' + zahlung.link);
        block('Zahlung', zl);
        if (zahlung.notizen) block('Hinweise', [zahlung.notizen]);
        block((layout.hinweise || []).length ? 'Steuerliche Hinweise' : '', (layout.hinweise || []).map(s));

        // ---- Wasserzeichen (z. B. STORNIERT) auf JEDER Seite, ueber dem Inhalt ----
        if (layout.wasserzeichen) {
            var wz = c(layout.wasserzeichen);
            pages.forEach(function (pg) { pg.ops.push({ k: 'wasser', s: wz, size: 72, breite: mess('b', 72)(wz) }); });
        }

        // ---- Fusszeile + Seitenzahl auf JEDER Seite ----
        var total = pages.length;
        pages.forEach(function (pg, i) {
            p = pg;
            var y0 = H - M - fussH;
            add({ k: 'rect', tag: 'fuss', x: M, y: y0, w: CW, h: 0.5, farbe: LINIE });
            var fy = y0 + 8 + FS;
            fussZeilen.forEach(function (z) {
                add({ k: 'text', tag: 'fuss', x: vn === 'klassisch' ? W / 2 - mess('r', FS)(z) / 2 : M, y: fy, s: z, size: FS, f: 'r', farbe: GRAU });
                fy += FLH;
            });
            var sz = 'Seite ' + (i + 1) + ' von ' + total;
            var swd = mess('r', FS)(sz);
            add({ k: 'text', tag: 'fuss', x: vn === 'klassisch' ? W / 2 - swd / 2 : M + CW - swd, y: fy + 2, s: sz, size: FS, f: 'r', farbe: GRAU });
        });
        return { seiten: pages, akzent: akzent, textFarbe: tx, vorlage: vn, fussOben: H - M - fussH };
    }

    // ---------- PDF ----------
    function datenAusDataUrl(url) {
        var m = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+\/=\s]+)$/i.exec(s(url));
        if (!m) return null;
        var bin = (typeof atob === 'function') ? atob(m[2].replace(/\s/g, '')) : Buffer.from(m[2], 'base64').toString('binary');
        var u = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return { typ: m[1].toLowerCase() === 'png' ? 'png' : 'jpg', bytes: u };
    }

    function farbeRgb(PDFLib, h) {
        var n = parseInt(hex(h).slice(1), 16);
        return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
    }

    // pdf-lib kann nur PNG/JPEG: GIF, SVG und WebP im Browser per Canvas nach PNG wandeln.
    // Ohne Canvas (Node) oder bei Ladefehler bleibt das Logo weg.
    function logoAlsPng(url) {
        if (!/^data:image\/(gif|svg\+xml|webp)[;,]/i.test(url)) return Promise.resolve(url);
        if (typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve('');
        return new Promise(function (ok) {
            var img = new Image();
            img.onload = function () {
                try {
                    var b = img.naturalWidth || 300, h = img.naturalHeight || 150;
                    var f = Math.max(1, 600 / Math.max(b, h)); // SVG nicht grob rastern
                    var c = document.createElement('canvas');
                    c.width = Math.round(b * f); c.height = Math.round(h * f);
                    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                    ok(c.toDataURL('image/png'));
                } catch (e) { ok(''); }
            };
            img.onerror = function () { ok(''); };
            img.src = url;
        });
    }

    // PDF/A kennt keine Transparenz: Alpha eines PNG-Logos auf Weiss verrechnen (sonst /SMask).
    // Greift auf pdf-libs internen PNG-Embedder zu, solange das Bild noch nicht geschrieben ist.
    // Ist pdf-libs Innenleben anders als erwartet (Update), wird geworfen statt still /SMask zu schreiben.
    function alphaAufWeiss(bild) {
        var png = bild && bild.embedder && bild.embedder.image;
        if (!png || !png.rgbChannel) {
            var e = new Error('PDF/A: PNG-Logo kann nicht ohne Transparenz eingebettet werden (pdf-lib-Interna unbekannt)');
            e.pdfa = true;
            throw e;
        }
        if (!png.alphaChannel) return;
        var rgb = png.rgbChannel, a = png.alphaChannel;
        for (var i = 0; i < a.length; i++) {
            for (var k = 0; k < 3; k++) rgb[3 * i + k] = Math.round((rgb[3 * i + k] * a[i] + 255 * (255 - a[i])) / 255);
        }
        png.alphaChannel = undefined;
    }

    async function erzeuge(layout, vorlage, libs) {
        return (await dokument(layout, vorlage, libs)).save();
    }

    // Wie erzeuge(), aber das ungespeicherte PDFDocument (fuer rech-zugferd.js).
    // opt.pdfa: keine Transparenz (Wasserzeichen deckend hellgrau UNTER dem Inhalt, Logo-Alpha auf
    // Weiss) und keine automatischen Info-Eintraege (die setzt der Aufrufer passend zum XMP).
    async function dokument(layout, vorlage, libs, opt) {
        libs = libs || await RechPdfLader.laden();
        var pdfa = !!(opt && opt.pdfa);
        var PDFLib = libs.PDFLib;
        var doc = await PDFLib.PDFDocument.create(pdfa ? { updateMetadata: false } : undefined);
        doc.registerFontkit(libs.fontkit);
        var regular = await doc.embedFont(libs.fonts.regular, { subset: true });
        var semibold = await doc.embedFont(libs.fonts.semibold, { subset: true });
        var erlaubt = null;
        try {
            var cs = new Set(semibold.getCharacterSet());
            erlaubt = new Set(regular.getCharacterSet().filter(function (cp) { return cs.has(cp); })); // in BEIDEN Schnitten vorhanden
        } catch (e) { erlaubt = null; }
        if (erlaubt) erlaubt.add(32);

        var logo = null, logoImg = null;
        try {
            var d = datenAusDataUrl(await logoAlsPng(s(layout && layout.kopf && layout.kopf.logo)));
            if (d) {
                logoImg = d.typ === 'png' ? await doc.embedPng(d.bytes) : await doc.embedJpg(d.bytes);
                if (pdfa) alphaAufWeiss(logoImg);
                logo = { w: logoImg.width, h: logoImg.height };
            }
        } catch (e) {
            if (e && e.pdfa) throw e; // eingebettetes Bild wuerde trotzdem mit /SMask geschrieben
            logoImg = null; logo = null;
        }

        var plan = planen(layout, vorlage, { regular: regular, semibold: semibold, erlaubt: erlaubt, logo: logo });
        plan.seiten.forEach(function (pg) {
            var page = doc.addPage(PDFLib.PageSizes.A4);
            // PDF/A: Wasserzeichen zuerst (deckend, sonst verdeckte es den Text)
            var ops = pdfa ? pg.ops.filter(function (op) { return op.k === 'wasser'; })
                .concat(pg.ops.filter(function (op) { return op.k !== 'wasser'; })) : pg.ops;
            ops.forEach(function (op) {
                if (op.k === 'rect') {
                    page.drawRectangle({ x: op.x, y: H - op.y - op.h, width: op.w, height: op.h, color: farbeRgb(PDFLib, op.farbe) });
                } else if (op.k === 'text') {
                    page.drawText(op.s, { x: op.x, y: H - op.y, size: op.size, font: op.f === 'b' ? semibold : regular, color: farbeRgb(PDFLib, op.farbe) });
                } else if (op.k === 'wasser') {
                    var w = 35 * Math.PI / 180;
                    var wz = {
                        x: W / 2 - op.breite / 2 * Math.cos(w) + op.size / 3 * Math.sin(w),
                        y: H / 2 - op.breite / 2 * Math.sin(w) - op.size / 3 * Math.cos(w),
                        size: op.size, font: semibold, rotate: PDFLib.degrees(35)
                    };
                    if (pdfa) wz.color = farbeRgb(PDFLib, '#EBEBEB');
                    else { wz.color = farbeRgb(PDFLib, '#DC2626'); wz.opacity = 0.14; }
                    page.drawText(op.s, wz);
                } else if (op.k === 'img' && logoImg) {
                    page.drawImage(logoImg, { x: op.x, y: H - op.y - op.h, width: op.w, height: op.h });
                }
            });
        });
        return doc;
    }

    // ---------- HTML-Vorschau (nur Klassen, keine Inline-Styles) ----------
    function vorschauFarbe(layout) { return hex(layout && layout.kopf && layout.kopf.farbe); }
    function vorschauTextFarbe(layout) { return textAuf(vorschauFarbe(layout)); }

    function vorschauHtml(layout, vorlage) {
        layout = layout || {};
        var vn = vorlagenName(vorlage || (layout.kopf && layout.kopf.vorlage));
        var kopf = layout.kopf || {}, absender = layout.absender || {}, empf = layout.empfaenger || { zeilen: [] };
        var sum = layout.summen || { steuerzeilen: [] }, zahlung = layout.zahlung || {};
        var fuss = layout.fuss || { teile: [], rechtsform: [] };
        var P = 'rech-vorschau-';
        var h = [];
        h.push('<div class="' + P + 'blatt ' + P + 'vorlage-' + vn + '">');
        if (layout.wasserzeichen) h.push('<div class="' + P + 'wasserzeichen">' + esc(layout.wasserzeichen) + '</div>');
        h.push('<div class="' + P + 'kopfband"><div class="' + P + 'kopf">');
        if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+\/=\s]+$/i.test(s(kopf.logo))) h.push('<img class="' + P + 'logo" alt="Logo" src="' + esc(kopf.logo) + '">');
        h.push('<div class="' + P + 'firma">' + esc(kopf.firmenname) + '</div></div>');
        h.push('<div class="' + P + 'akzent"></div>');
        h.push('<h1 class="' + P + 'titel">' + esc(kopf.typLabel) + '</h1></div>');
        h.push('<div class="' + P + 'adressen"><div class="' + P + 'empfaenger">');
        if (absender.einzeiler) h.push('<div class="' + P + 'absender">' + esc(absender.einzeiler) + '</div>');
        if (empf.name) h.push('<div class="' + P + 'empf-name">' + esc(empf.name) + '</div>');
        (empf.zeilen || []).forEach(function (z) { h.push('<div>' + esc(z) + '</div>'); });
        h.push('</div><dl class="' + P + 'meta">');
        (layout.meta || []).forEach(function (m) { h.push('<dt>' + esc(m.label) + '</dt><dd>' + esc(m.wert) + '</dd>'); });
        h.push('</dl></div>');

        var st = !!sum.zeigeSteuer;
        h.push('<table class="' + P + 'tabelle"><thead><tr><th>Pos.</th><th>Beschreibung</th><th class="' + P + 'r">Menge</th><th>Einheit</th><th class="' + P + 'r">Einzelpreis</th>'
            + (st ? '<th class="' + P + 'r">USt</th>' : '') + '<th class="' + P + 'r">Netto</th></tr></thead><tbody>');
        (layout.positionen || []).forEach(function (pos) {
            h.push('<tr><td>' + esc(pos.nr) + '</td><td class="' + P + 'besch">' + esc(pos.beschreibung) + '</td><td class="' + P + 'r">' + esc(pos.menge) + '</td><td>' + esc(pos.einheit)
                + '</td><td class="' + P + 'r">' + esc(pos.einzelpreisText) + '</td>' + (st ? '<td class="' + P + 'r">' + esc(pos.steuerText) + '</td>' : '')
                + '<td class="' + P + 'r">' + esc(pos.nettoText) + '</td></tr>');
        });
        h.push('</tbody></table><dl class="' + P + 'summen">');
        if (st) {
            h.push('<dt>Nettobetrag</dt><dd>' + esc(sum.nettoText) + '</dd>');
            (sum.steuerzeilen || []).forEach(function (z) { h.push('<dt>' + esc(z.label) + '</dt><dd>' + esc(z.betragText) + '</dd>'); });
        }
        h.push('<dt class="' + P + 'gesamt">Gesamtbetrag</dt><dd class="' + P + 'gesamt">' + esc(sum.gesamtText) + '</dd></dl>');

        function block(titel, zeilen) {
            if (!zeilen.length) return;
            h.push('<div class="' + P + 'block">' + (titel ? '<h2>' + esc(titel) + '</h2>' : ''));
            zeilen.forEach(function (z) { h.push('<p>' + esc(z) + '</p>'); });
            h.push('</div>');
        }
        var sto = layout.storno;
        if (sto) block('Stornierung', ['Diese Stornorechnung bezieht sich auf Rechnung Nr. ' + sto.nummer + (sto.datum ? ' vom ' + sto.datum : '') + '.'].concat(sto.grund ? ['Grund: ' + sto.grund] : []));
        var zl = [];
        if (zahlung.bedingungen) zl.push(zahlung.bedingungen);
        if (zahlung.bankname) zl.push('Bank: ' + zahlung.bankname);
        if (zahlung.iban) zl.push('IBAN: ' + zahlung.iban);
        if (zahlung.bic) zl.push('BIC: ' + zahlung.bic);
        if (zahlung.iban && zahlung.verwendungszweck) zl.push('Verwendungszweck: ' + zahlung.verwendungszweck);
        if (zahlung.link) zl.push('Zahlungslink: ' + zahlung.link);
        block('Zahlung', zl);
        if (zahlung.notizen) block('Hinweise', [zahlung.notizen]);
        block((layout.hinweise || []).length ? 'Steuerliche Hinweise' : '', (layout.hinweise || []).map(s));

        var f2 = [absender.steuernummer ? 'St.-Nr. ' + absender.steuernummer : '', absender.ustId ? 'USt-IdNr. ' + absender.ustId : ''].filter(Boolean).join(' · ');
        h.push('<div class="' + P + 'fuss">');
        var f1 = (fuss.teile || []).filter(Boolean).join(' · ');
        if (f1) h.push('<div>' + esc(f1) + '</div>');
        if (f2) h.push('<div>' + esc(f2) + '</div>');
        if ((fuss.rechtsform || []).length) h.push('<div>' + esc(fuss.rechtsform.join(' · ')) + '</div>');
        h.push('</div></div>');
        return h.join('');
    }

    return { erzeuge: erzeuge, dokument: dokument, vorschauHtml: vorschauHtml, vorschauFarbe: vorschauFarbe, vorschauTextFarbe: vorschauTextFarbe, _textAuf: textAuf, _kontrast: kontrast, _hex: hex, _geometrie: { W: W, H: H, M: M }, _planen: planen, _bereinige: bereinige, _alphaAufWeiss: alphaAufWeiss, _umbrechen: umbrechen };
})();

if (typeof window !== 'undefined') window.RechPdf = RechPdf;
if (typeof module !== 'undefined' && module.exports) module.exports = RechPdf;
