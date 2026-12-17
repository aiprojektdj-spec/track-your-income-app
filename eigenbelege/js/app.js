// ═══════════════════════════════════════════════════════════════════
// STORE
// ═══════════════════════════════════════════════════════════════════
// ── Company-aware key helper ──
function _ebPrefix() {
    const co = localStorage.getItem('oyi_active_company') || '';
    return co ? co + '__' : '';
}

// ── IDB-Cache-Read/Write (Store._cache, gleiche oyi_maindata-DB wie die Haupt-App) ──
// Eigenbelege lagen bisher NUR in localStorage (5-10 MB Deckel) — jetzt IndexedDB
// (mehrere GB), siehe Store._migrateEigenbelegeToIDB. _ebRead/_ebWrite bleiben SYNCHRON
// (Cache ist beim Boot bereits geladen, s. _ebEnsureStoreReady), kein Aufrufer muss sich ändern.
function _ebRead(key, fallback) {
    var fk = _ebPrefix() + key;
    // Store._syncReadRaw gibt (trotz des Namens) bereits geparste Werte zurück.
    if (typeof Store !== 'undefined') { var v = Store._syncReadRaw(fk); return v == null ? fallback : v; }
    try { var raw = localStorage.getItem(fk); return raw == null ? fallback : JSON.parse(raw); } catch (e) { return fallback; }
}
function _ebWrite(key, value) {
    var fk  = _ebPrefix() + key;
    var str = JSON.stringify(value);
    if (typeof Store !== 'undefined') { Store._cache[fk] = str; Store._idbPut(fk, str); }
    else { try { localStorage.setItem(fk, str); } catch (e) {} }
}
async function _ebEnsureStoreReady() {
    if (typeof Store === 'undefined') return;
    if (!Store._mainIdbReady) await Store.initMainIDB();
}

const EB = {
    getBelege:        () => _ebRead('eigenbelege_belege', []),
    // R7 (E4): _ebWrite umgeht Store.set — Nur-Lese-Sperre (offline bei „Server führt“, StB-Ansicht) hier prüfen
    saveBelege(v) {
        if (typeof Store !== 'undefined' && Store._isReadonlyCompany()) {
            Store._refuseReadonly('eigenbelege_belege');
            throw new Error('Nur lesen — Eigenbeleg nicht gespeichert');
        }
        _ebWrite('eigenbelege_belege', v);
    },
    getKategorien:    () => _ebRead('eigenbelege_kategorien', []),
    saveKategorien:   v  => _ebWrite('eigenbelege_kategorien', v),

    getEinstellungen() {
        const def  = { firmenname:'', inhaberName:'', adresse:'', prefix:'EB', jahresReset:true, mwstModus:'kleinunternehmer', standardErlaeuterung:'' };
        const own  = _ebRead('eigenbelege_einstellungen', {});
        return { ...def, ...own };   // firmen-spezifisch — kein globales app_einstellungen mehr (kein firmenübergreifendes Leck)
    },
    saveEinstellungen(e) {
        _ebWrite('eigenbelege_einstellungen', e);
        // kein globales app_einstellungen mehr schreiben → Firmendaten bleiben pro Unternehmen getrennt
    },

    getNextNum() {
        const d = _ebRead('eigenbelege_naechste_nummer', null);
        if (!d) return 1;
        if (this.getEinstellungen().jahresReset === false) return d.num || 1;
        return d.year === new Date().getFullYear() ? (d.num || 1) : 1;
    },
    bumpNum() {
        const n = this.getNextNum();
        _ebWrite('eigenbelege_naechste_nummer', { year: new Date().getFullYear(), num: n + 1 });
        return n;
    },
    peekId() {
        const s = this.getEinstellungen();
        const n = this.getNextNum();
        return `${s.prefix||'EB'}-${new Date().getFullYear()}-${String(n).padStart(3,'0')}`;
    },
    genId() {
        const s = this.getEinstellungen();
        const n = this.bumpNum();
        return `${s.prefix||'EB'}-${new Date().getFullYear()}-${String(n).padStart(3,'0')}`;
    },
    // R7 (E1/E2): bei „Server führt“ vergibt der Server die Nummern (js/server-store.js), sonst
    // lokal über genId. Ohne Server-Antwort wirft es (Hinweis kommt von ServerStore).
    async neueIds(anzahl) {
        const co = localStorage.getItem('oyi_active_company') || '';   // dieselbe Firma wie _ebPrefix
        if (typeof ServerStore === 'undefined' || !ServerStore.vergibtNummer(co)) {
            const l = [];
            for (let i = 0; i < anzahl; i++) l.push(this.genId());
            return l;
        }
        const l = await ServerStore.ebNummern(co, anzahl);
        // lokalen Zähler nur für die Vorschau (peekId) auf die höchste Server-Nummer heben
        let jahr = 0, max = 0;
        l.forEach(nr => { const m = /-(\d{4})-(\d+)$/.exec(nr); if (m && +m[2] > max) { jahr = +m[1]; max = +m[2]; } });
        if (max && this.getNextNum() <= max) _ebWrite('eigenbelege_naechste_nummer', { year: jahr, num: max + 1 });
        return l;
    },

    // ── Produkt-Vorlagen ──
    getProdukte: () => _ebRead('eigenbelege_produkte', []),
    saveProdukte: v  => _ebWrite('eigenbelege_produkte', v),

    // ── Lager-Artikel aus Haupt-App lesen (synchron, Fallback) ──
    getLagerArtikel() {
        // Fallback: liest aus dem localStorage-Mirror (falls IDB nicht erreichbar)
        try {
            const mirror = localStorage.getItem('_oyi_lsmirror');
            const hasCompany = !!localStorage.getItem('oyi_active_company');
            if (mirror) {
                const data = JSON.parse(mirror);
                const key = _oyi_purchases_key();
                // ungeprefixte Legacy-Keys nur ohne aktive Firma — sonst firmenfremdes Datenleck
                const purchases = JSON.parse(data[key] || (hasCompany ? '[]' : (data['reselling_purchases'] || '[]')));
                if (purchases.length) return purchases.filter(p => !p.storniert && p.status !== 'verkauft');
            }
        } catch(e) {}
        // Legacy-Fallback — nur ohne aktive Firma
        if (localStorage.getItem('oyi_active_company')) return [];
        return JSON.parse(localStorage.getItem('purchases') || '[]')
            .filter(p => !p.storniert && p.status !== 'verkauft');
    },

    // ── Lager-Artikel async aus IDB lesen (bevorzugt) ──
    async getLagerArtikelAsync() {
        try {
            const data = await OYI_IDB.get(_oyi_purchases_key());
            if (Array.isArray(data) && data.length > 0)
                return data.filter(p => !p.storniert && p.status !== 'verkauft');
        } catch(e) {}
        return this.getLagerArtikel(); // Sync-Fallback
    }
};

// ═══════════════════════════════════════════════════════════════════
// IDB-BRIDGE: direkter Zugriff auf oyi_maindata (gleiche Origin)
// Ermöglicht Eigenbelege → Lager Datenaustausch ohne gemeinsamen Store
// ═══════════════════════════════════════════════════════════════════

// Gibt den IDB-Schlüssel für Einkäufe zurück — identisch mit Store._prefix + 'purchases'.
// Wichtig: Wenn eine Firma aktiv ist, muss der Prefix übereinstimmen!
function _oyi_purchases_key() {
    const co = localStorage.getItem('oyi_active_company') || '';
    return (co ? co + '__' : '') + 'reselling_purchases';
}

const OYI_IDB = {
    _db: null,
    open() {
        return new Promise((resolve, reject) => {
            if (this._db) { resolve(this._db); return; }
            const req = indexedDB.open('oyi_maindata', 1);
            req.onupgradeneeded = e => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('keyval'))
                    db.createObjectStore('keyval', { keyPath: 'k' });
            };
            req.onsuccess = e => { this._db = e.target.result; resolve(this._db); };
            req.onerror = () => reject(req.error);
        });
    },
    async get(key) {
        try {
            const db = await this.open();
            return await new Promise((resolve) => {
                const tx = db.transaction('keyval', 'readonly');
                const req = tx.objectStore('keyval').get(key);
                req.onsuccess = () => resolve(req.result ? JSON.parse(req.result.v || 'null') : null);
                req.onerror = () => resolve(null);
            });
        } catch(e) { return null; }
    },
    async put(key, value) {
        const db = await this.open();
        return await new Promise((resolve, reject) => {
            const tx = db.transaction('keyval', 'readwrite');
            tx.objectStore('keyval').put({ k: key, v: JSON.stringify(value) });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(new Error('Transaktion abgebrochen'));
        });
    }
};

// ═══════════════════════════════════════════════════════════════════
// KONSTANTEN
// ═══════════════════════════════════════════════════════════════════
const STD_KAT = [
    // ── Wareneinkauf ──────────────────────────────────────────────────
    { id:'wareneinkauf',          name:'Wareneinkauf (allgemein)',              farbe:'#22c55e', std:true },
    { id:'waren_privatkauf',      name:'Wareneinkauf – Privatkauf / Kleinanzeigen', farbe:'#16a34a', std:true },
    { id:'waren_flohmarkt',       name:'Wareneinkauf – Flohmarkt / Second-Hand',    farbe:'#15803d', std:true },
    { id:'waren_grosshandel',     name:'Wareneinkauf – Großhändler / B2B',          farbe:'#166534', std:true },
    { id:'waren_online',          name:'Wareneinkauf – Online-Marktplatz (eBay, Amazon …)', farbe:'#14532d', std:true },
    { id:'rohstoffe',             name:'Rohstoffe / Materialien (Produktion)',      farbe:'#84cc16', std:true },
    // ── Betriebsausgaben ─────────────────────────────────────────────
    { id:'verpackung',  name:'Verpackung / Versandmaterial', farbe:'#3b82f6', std:true },
    { id:'fahrtkosten', name:'Fahrtkosten',                   farbe:'#10b981', std:true },
    { id:'buero',       name:'Bürobedarf',                    farbe:'#f59e0b', std:true },
    { id:'equipment',   name:'Equipment (Waage, Drucker …)',  farbe:'#8b93f8', std:true },
    { id:'software',    name:'Software / Abos',               farbe:'#ec4899', std:true },
    { id:'plattform',   name:'Plattformgebühren',             farbe:'#ef4444', std:true },
    { id:'verpflegung', name:'Verpflegung (Geschäftsreise)',  farbe:'#14b8a6', std:true },
    { id:'bewirtung',   name:'Bewirtung',                     farbe:'#f97316', std:true },
    { id:'werbung',     name:'Werbung / Marketing',           farbe:'#0891b2', std:true },
    { id:'sonstiges',   name:'Sonstiges',                     farbe:'#94a3b8', std:true },
];

const ZAHLUNGSWEGE = [
    { id:'bar',          name:'Bar',                    icon:'<i class="ti ti-cash"></i>' },
    { id:'ec',           name:'EC-Karte / Debitkarte',  icon:'<i class="ti ti-credit-card"></i>' },
    { id:'kreditkarte',  name:'Kreditkarte',            icon:'<i class="ti ti-credit-card"></i>' },
    { id:'paypal',       name:'PayPal',                 icon:'<i class="ti ti-brand-paypal"></i>' },
    { id:'ueberweisung', name:'Banküberweisung',        icon:'<i class="ti ti-building-bank"></i>' },
    { id:'klarna',       name:'Klarna',                 icon:'<i class="ti ti-credit-card-pay"></i>' },
    { id:'sonstiges',    name:'Sonstiges',              icon:'<i class="ti ti-wallet"></i>' },
];

const BEGRUENDUNGEN = [
    { id:'verloren',               name:'Beleg verloren / nicht auffindbar' },
    { id:'nicht_ausgehaendigt',    name:'Beleg wurde nicht ausgehändigt' },
    { id:'barzahlung_flohmarkt',   name:'Barzahlung ohne Quittung (z.B. Flohmarkt)' },
    { id:'onlinekauf',             name:'Onlinekauf ohne Beleg-Option' },
    { id:'unleserlich',            name:'Beleg unleserlich / beschädigt' },
    { id:'verloren_ust_rekonstruiert', name:'Kleinbetragsbeleg (max. 250 €) verloren, offener USt-Ausweis glaubhaft rekonstruierbar (§162 AO)' },
    { id:'sonstiges',              name:'Sonstiges' },
];
// §162-AO-Ausnahmefälle: einzige Begründungen, die einen Vorsteuerabzug aus einem
// Eigenbeleg rechtfertigen (enge Ausnahme über allgemeines Beweis-/Schätzungsrecht,
// NICHT §33 UStDV — der regelt nur die Pflichtangaben einer Kleinbetragsrechnung,
// s. plan/session-prompt-eigenbeleg-vorsteuer-begruendung.md + legal-reviewer-Gegenprüfung)
const VST_AUSNAHME_BEGRUENDUNGEN = ['verloren_ust_rekonstruiert'];
const VST_AUSNAHME_GRENZE = 250; // Kleinbetragsgrenze §33 UStDV, Bezugsgröße für die §162-AO-Ausnahme

const ZUSTANDE = [
    'Neu mit Etikett',
    'Neu ohne Etikett',
    'Sehr gut',
    'Gut',
    'Akzeptabel',
    'Nicht beurteilt',
];

// ═══════════════════════════════════════════════════════════════════
// UTILS
// ═══════════════════════════════════════════════════════════════════
const euro  = n => (n||0).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2}) + ' €';
const datum = s => { if(!s) return ''; const [y,m,d]=s.split('-'); return `${d}.${m}.${y}`; };
const today = () => new Date().toLocaleDateString('sv-SE');
const esc   = s => String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');

function getAllKat()     { return [...STD_KAT, ...EB.getKategorien()]; }
function getKat(id)      { return getAllKat().find(k=>k.id===id) || {name:id, farbe:'#94a3b8'}; }
function getZw(id)       { return ZAHLUNGSWEGE.find(z=>z.id===id) || {name:id, icon:''}; }
function getBegrName(id) { return BEGRUENDUNGEN.find(b=>b.id===id)?.name || id; }

function calcMwst(brutto, satz) {
    if (!satz) return { netto: brutto, mwst: 0 };
    const netto = brutto / (1 + satz/100);
    return { netto: Math.round(netto*100)/100, mwst: Math.round((brutto-netto)*100)/100 };
}

function toast(msg, type='success') {
    // Delegiert an die zentrale Utils.showToast (Notyf, aria-live, Theme-Farben)
    // statt eigener Hex-Farben/DOM-Bastelei — type 'danger' (Notyf kennt nur 'error') wird gemappt.
    Utils.showToast(msg, type === 'danger' ? 'error' : type);
}

let _chartInst = null;

/** Lazy-loads ApexCharts (~600KB) only when a chart is actually needed */
function _ensureApexCharts(cb) {
    if (typeof ApexCharts !== 'undefined') { cb(); return; }
    const script = document.createElement('script');
    script.src = '/js/vendor/apexcharts.min.js';
    script.onload = cb;
    script.onerror = () => console.warn('[Eigenbelege] ApexCharts failed to load');
    document.head.appendChild(script);
}

function _renderKatChart(el, katMap) {
    const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
    const textColor = isDark ? '#94a3b8' : '#475569';
    const katKeys = Object.keys(katMap);
    _chartInst = new ApexCharts(el, {
        chart: { type:'bar', height:200, background:'transparent', toolbar:{show:false}, fontFamily:'inherit', animations:{enabled:true,speed:500} },
        theme: { mode: isDark ? 'dark' : 'light' },
        series: [{ name:'Summe', data: katKeys.map(k=>+(katMap[k].toFixed(2))) }],
        colors: katKeys.map(k=>getKat(k).farbe),
        plotOptions: { bar:{ columnWidth:'55%', borderRadius:3, distributed:true } },
        xaxis: { categories: katKeys.map(k=>getKat(k).name), labels:{style:{colors:textColor,fontSize:'10px'}}, axisBorder:{show:false}, axisTicks:{show:false} },
        yaxis: { labels:{style:{colors:textColor,fontSize:'10px'}, formatter:v=>v.toFixed(0)+'€'} },
        grid: { borderColor: isDark?'#334155':'#e2e8f0', strokeDashArray:4 },
        legend: { show:false },
        tooltip: { theme: isDark?'dark':'light', y:{ formatter:v=>euro(v) } },
        dataLabels: { enabled:false }
    });
    _chartInst.render();
}

// ═══════════════════════════════════════════════════════════════════
// DASHBOARD
// ═══════════════════════════════════════════════════════════════════
// Theme-Wechsel: ApexCharts liest seine Achsenfarben nur beim Rendern, ein
// offenes Diagramm behielte sonst die Palette des alten Themes.
window.addEventListener('themechange', () => {
    if (document.getElementById('katChart')) renderDashboard();
});

function renderDashboard() {
    const belege  = EB.getBelege();
    const year    = new Date().getFullYear();
    const thisYear= belege.filter(b => (b.belegDatum||'').startsWith(String(year)) && EigenbelegStatus.zaehlt(b));
    const summe   = thisYear.reduce((a,b) => a+(b.betragBrutto||0), 0);

    const zwMap={}, katMap={};
    thisYear.forEach(b => {
        zwMap[b.zahlungsweg]  = (zwMap[b.zahlungsweg]  || 0) + (b.betragBrutto||0);
        katMap[b.kategorie]   = (katMap[b.kategorie]   || 0) + (b.betragBrutto||0);
    });

    const letzte = [...belege].sort((a,b)=>(b.erstelltAm||'').localeCompare(a.erstelltAm||'')).slice(0,5);

    document.getElementById('content').innerHTML = `
        <div class="page-header">
            <h2>Belegübersicht</h2>
            <button class="btn btn-primary" data-action="eb-navigate" data-page="neu"><i class="ti ti-plus"></i> Neuer Eigenbeleg</button>
        </div>

        <div class="eb-warning-box" style="margin-bottom:20px">
            <div class="wb-title"><i class="ti ti-alert-triangle"></i> Wichtiger Hinweis zu Eigenbelegen</div>
            Eigenbelege sollten <strong>nur erstellt werden, wenn kein Originalbeleg erhältlich ist</strong>.
            Bei Betriebsprüfungen können übermäßig viele Eigenbelege zu Nachfragen führen.
            Eigenbelege sind Buchungsbelege und nach § 147 AO <strong>8 Jahre aufzubewahren</strong> (GoBD-Pflicht).
        </div>

        <div class="stats-grid-primary" style="margin-bottom:20px">
            <div class="card stat-card">
                <div class="card-label"><i class="ti ti-file-text"></i> Belege gesamt</div>
                <div class="card-value">${belege.length}</div>
            </div>
            <div class="card stat-card info">
                <div class="card-label"><i class="ti ti-calendar-stats"></i> In ${year}</div>
                <div class="card-value">${thisYear.length}</div>
            </div>
            <div class="card stat-card success">
                <div class="card-label"><i class="ti ti-coin-euro"></i> Summe ${year}</div>
                <div class="card-value">${euro(summe)}</div>
            </div>
            <div class="card stat-card warning">
                <div class="card-label"><i class="ti ti-cash"></i> Davon bar</div>
                <div class="card-value">${thisYear.filter(b=>b.zahlungsweg==='bar').length}</div>
            </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-bottom:18px">
            <div class="card" style="padding:18px">
                <div class="card-section-title">Zahlungsweg ${year}</div>
                ${Object.keys(zwMap).length
                    ? Object.entries(zwMap).sort((a,b)=>b[1]-a[1]).map(([zw,s])=>{
                        const z=getZw(zw), pct=summe>0?Math.round(s/summe*100):0;
                        return `<div style="margin-bottom:10px">
                            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                                <span>${z.name}</span>
                                <span style="color:var(--accent-light);font-weight:600">${euro(s)}</span>
                            </div>
                            <div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
                        </div>`;
                    }).join('')
                    : '<div style="color:var(--text-muted);font-size:13px">Noch keine Daten für '+year+'</div>'
                }
            </div>
            <div class="card" style="padding:18px">
                <div class="card-section-title">Nach Kategorie ${year}</div>
                ${Object.keys(katMap).length
                    ? `<div id="katChart"></div>`
                    : '<div style="color:var(--text-muted);font-size:13px">Noch keine Daten für '+year+'</div>'
                }
            </div>
        </div>

        <div class="card" style="padding:18px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
                <div class="card-section-title" style="margin:0;border:none;padding:0">Letzte Eigenbelege</div>
                <button class="btn btn-secondary btn-sm" data-action="eb-navigate" data-page="alle">Alle anzeigen →</button>
            </div>
            ${letzte.length ? `
            <div style="overflow-x:auto">
            <table>
                <thead><tr>
                    <th>Nr.</th><th>Datum</th><th>Verkäufer</th><th>Zweck</th><th>Kategorie</th><th style="text-align:right">Betrag</th><th></th>
                </tr></thead>
                <tbody>
                ${letzte.map(b=>{
                    const k=getKat(b.kategorie);
                    const vName = b.verkäufer?.name || b.empfaenger || '—';
                    return `<tr>
                        <td><span style="font-family:monospace;font-size:12px;color:var(--accent-light)">${esc(b.id)}</span></td>
                        <td style="white-space:nowrap">${datum(b.belegDatum)}</td>
                        <td>${esc(vName)}</td>
                        <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.zweck||'—')}</td>
                        <td><span class="badge" style="background:${k.farbe}22;color:${k.farbe}">${esc(k.name)}</span></td>
                        <td style="text-align:right;font-weight:600">${euro(b.betragBrutto)}</td>
                        <td style="white-space:nowrap">
                            <button class="action-btn" data-action="eb-view" data-id="${esc(b.id)}" aria-label="Ansehen" title="Ansehen"><i class="ti ti-eye"></i></button>
                            <button class="action-btn action-btn-accent" data-action="eb-edit" data-id="${esc(b.id)}" aria-label="Bearbeiten" title="Bearbeiten"><i class="ti ti-pencil"></i></button>
                        </td>
                    </tr>`;
                }).join('')}
                </tbody>
            </table>
            </div>` : `
            <div style="text-align:center;padding:32px;color:var(--text-muted)">
                <div style="margin-bottom:10px"><i class="ti ti-receipt" style="font-size:40px;opacity:.35;"></i></div>
                Noch keine Eigenbelege vorhanden.<br><br>
                <button class="btn btn-primary" data-action="eb-navigate" data-page="neu">Ersten Eigenbeleg erstellen</button>
            </div>`}
        </div>`;

    // Chart — ApexCharts (lazy-loaded on demand, ~600KB — no longer a static <script> tag)
    if (Object.keys(katMap).length) {
        if (_chartInst) { try { _chartInst.destroy(); } catch(e){} _chartInst=null; }
        const el = document.getElementById('katChart');
        if (el) _ensureApexCharts(() => _renderKatChart(el, katMap));
    }

    // GSAP stagger animation for stat cards
    if (typeof gsap !== 'undefined') {
        const cards = document.querySelectorAll('.stat-card');
        gsap.from(cards, { y:18, opacity:0, stagger:0.07, duration:0.45, ease:'power2.out', clearProps:'all' });
        cards.forEach(card => {
            const valEl = card.querySelector('.stat-value');
            if (!valEl) return;
            const raw = valEl.textContent;
            const num = parseFloat(raw.replace(/\./g,'').replace(',','.').replace(/[^\d.-]/g,''));
            if (isNaN(num) || num === 0) return;
            const hasCurrency = raw.includes('€');
            const obj = { val:0 };
            gsap.to(obj, { val:num, duration:1.0, ease:'power2.out',
                onUpdate(){ valEl.textContent = hasCurrency ? obj.val.toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})+' €' : Math.round(obj.val).toLocaleString('de-DE'); },
                onComplete(){ valEl.textContent = raw; }
            });
        });
    }
}

// ═══════════════════════════════════════════════════════════════════
// BELEGERKENNUNG (OCR) – Fund G4
// ═══════════════════════════════════════════════════════════════════
// Laeuft vollstaendig im Browser. tesseract.js, der WASM-Kern und das deutsche
// Sprachmodell liegen unter js/vendor/ und werden NICHT beim Seitenstart geladen —
// zusammen sind sie ein Vielfaches der uebrigen App. Erst der Klick auf
// "Beleg auslesen" holt sie nach (Muster: _ensureApexCharts weiter oben). Das Nachladen
// und den Worker besorgt js/beleg-ocr-ui.js, die Heuristik js/beleg-ocr.js.
//
// Kein Bild und kein PDF verlaesst das Geraet. Genau deshalb liegen unter js/vendor/
// ~8 MB WASM statt eines OCR-Endpunkts: ein Server-Aufruf waere die einzige Stelle der
// App, an der der Server Klardaten saehe (s. plan/ocr-belegerkennung-2026-08-12.md,
// Abschnitt 1).
//
// KEIN PFLICHTPFAD: faellt hiervon irgendetwas aus, bleibt das Formular unveraendert
// von Hand ausfuellbar. Und nichts wird automatisch eingetragen — die Treffer stehen
// als anklickbare Chips ueber dem jeweiligen Feld. Ein falsch vorbefuelltes Feld ist
// schlimmer als ein leeres.

let _ocrBild   = null;   // vom Nutzer gewaehlte Datei — nie automatisch verarbeitet
let _ocrLaeuft = false;

// Engine, Worker und PDF-Textschicht liegen seit dem 2026-09-21 in js/beleg-ocr-ui.js.
// Sie hingen vorher nur hier, und das Anforderungsprofil verlangt die Erkennung auch bei
// den Ausgaben (plan/pruefliste-buchhaltung-2026-09-21.md, Kriterium 2.1). Was hier
// bleibt, ist die Zuordnung Treffer -> Feld: die kennt nur dieses Formular.
function _ocrStatus(text, prozent) {
    const el = document.getElementById('ocrStatus');
    if (!el) return;
    if (!text) { el.style.display = 'none'; el.textContent = ''; return; }
    el.style.display = 'block';
    el.innerHTML = BelegOcrUi.statusHtml(text, prozent);
}

function ocrDateiGewaehlt(input) {
    const f = input.files && input.files[0];
    _ocrBild = f || null;
    // Vorschlaege gehoeren zu genau dem Bild, aus dem sie stammen. Wer ein zweites Bild
    // waehlt — weil das erste das falsche war —, saehe sonst weiter die Chips des ersten,
    // ueber den Feldern und neben der Vorschau des zweiten. Ein Klick darauf traegt Datum
    // und Betrag des falschen Belegs ein, und dem Formular sieht man das hinterher nicht an.
    _ocrChipsLeeren();
    const btn = document.getElementById('ocrStart');
    if (btn) btn.disabled = !_ocrBild || _ocrLaeuft;
    _ocrStatus(_ocrBild ? 'Bereit — auf „Beleg auslesen“ klicken.' : '', null);
    // Vorschau, damit sichtbar ist, welches Bild gleich gelesen wird. Ein PDF gehoert
    // NICHT in ein <img> — der Browser setzt die src, laedt nichts und zeigt ein kaputtes
    // Bildsymbol. Das saehe aus wie ein Fehler, ist aber nur das falsche Element.
    const vor = document.getElementById('ocrPreview');
    if (vor) {
        if (vor.src && vor.src.startsWith('blob:')) URL.revokeObjectURL(vor.src);
        const istBild = _ocrBild && /^image\//.test(_ocrBild.type || '');
        if (istBild) { vor.src = URL.createObjectURL(_ocrBild); vor.style.display = 'block'; }
        else { vor.removeAttribute('src'); vor.style.display = 'none'; }
    }
}

async function ocrStarten() {
    if (!_ocrBild || _ocrLaeuft) return;
    _ocrLaeuft = true;
    // Das Bild wird hier festgehalten: ein Lauf dauert Sekunden, und das Dateifeld bleibt
    // waehrenddessen bedienbar. Wer mittendrin ein anderes Bild waehlt, bekaeme sonst am
    // Ende die Vorschlaege des alten Bildes ueber den Feldern — neben der Vorschau des
    // neuen. Verglichen wird unten, nach dem Warten.
    const bild = _ocrBild;
    const btn = document.getElementById('ocrStart');
    if (btn) btn.disabled = true;
    _ocrStatus('Texterkennung wird geladen…', 0);
    try {
        const treffer = await BelegOcrUi.lese(bild, _ocrStatus);
        if (_ocrBild !== bild) {
            _ocrStatus('Es wurde ein anderer Beleg gewaehlt — bitte erneut auslesen.', null);
            return;
        }
        _ocrChipsSetzen(treffer);
        // Der Eigenbeleg kennt drei Felder. USt-Satz und USt-Betrag liefert die Heuristik
        // zwar mit, sie gehoeren hier aber nicht hin: ein Eigenbeleg begruendet
        // grundsaetzlich keinen Vorsteuerabzug (s. js/datev.js), und ein Formular ohne
        // passendes Feld haette fuer den Vorschlag kein Ziel.
        const anzahl = ['datum', 'betrag', 'haendler'].filter(k => treffer[k]).length;
        if (anzahl) {
            _ocrStatus(`${anzahl} von 3 Feldern erkannt — Vorschlag anklicken, um ihn zu uebernehmen.`, null);
        } else {
            _ocrStatus('Nichts Verwertbares erkannt. Bitte von Hand eintragen.', null);
        }
    } catch (err) {
        console.warn('[Eigenbelege] OCR fehlgeschlagen:', err);
        // Auch hier die Chips raeumen: bleiben die eines frueheren Laufs stehen, waehrend
        // daneben "nicht moeglich" steht, sehen sie aus wie das Ergebnis dieses Laufs.
        _ocrChipsLeeren();
        // Ein PDF ohne Textschicht ist kein Ausfall, sondern eine Eigenschaft der Datei —
        // und der Nutzer kann etwas dagegen tun. Deshalb steht die Meldung aus lese()
        // hier woertlich statt der allgemeinen.
        const istPdfHinweis = err && /Scan|Textschicht|auslesbaren Text/i.test(err.message || '');
        _ocrStatus(istPdfHinweis
            ? err.message
            : 'Belegerkennung nicht moeglich. Die Felder lassen sich wie gewohnt von Hand ausfuellen.', null);
    } finally {
        _ocrLaeuft = false;
        if (btn) btn.disabled = !_ocrBild;
    }
}

// Der Chip selbst ist feldunabhaengig und liegt deshalb in js/beleg-ocr-ui.js. Der
// `hinweis` steht nur da, wenn die Konsens-Gegenprobe zugeschlagen hat: eine stille
// Korrektur waere wieder ein Raten — wer den Chip anklickt, soll sehen, dass der Rohtext
// etwas anderes hergab (Spezifikation Abschnitt 5a).
// Eigener Aktionsname: in app.html laufen der eb-*-Router und die zentrale Registry aus
// js/actions.js nebeneinander, und beide wuerden auf einen gemeinsamen Namen anspringen.
const _ocrChipHtml = (zielId, anzeige, wert, roh, hinweis) =>
    BelegOcrUi.chipHtml(zielId, anzeige, wert, roh, hinweis, 'eb-ocr-uebernehmen');

// Alle Chips wegnehmen. Kein eigener Code: ein leeres Trefferobjekt laesst
// _ocrChipsSetzen jeden der drei Container auf '' setzen.
function _ocrChipsLeeren() { _ocrChipsSetzen({}); }

function _ocrChipsSetzen(treffer) {
    const setze = (containerId, html) => {
        const el = document.getElementById(containerId);
        if (el) el.innerHTML = html;
    };
    setze('ocrChipDatum', treffer.datum
        ? _ocrChipHtml('eb-datum', datum(treffer.datum.wert), treffer.datum.wert, treffer.datum.roh) : '');
    setze('ocrChipHaendler', treffer.haendler
        ? _ocrChipHtml('eb-vk-name', treffer.haendler.wert, treffer.haendler.wert, treffer.haendler.roh) : '');
    setze('ocrChipBetrag', treffer.betrag
        ? _ocrChipHtml('eb-brutto', euro(treffer.betrag.wert), treffer.betrag.wert.toFixed(2),
            treffer.betrag.korrigiertVon || treffer.betrag.roh,
            treffer.betrag.korrigiertVon
                ? `korrigiert auf ${treffer.betrag.roh} — dieser Betrag steht mehrfach auf dem Beleg`
                : null) : '');
}

function ocrUebernehmen(zielId, wert) {
    // Das Nachreichen des input-Ereignisses steckt in BelegOcrUi.uebernehmen und ist dort
    // begruendet: ohne es bliebe _ebFormDirty false, und wer sein Formular ausschliesslich
    // ueber die Chips fuellt, bekaeme beim Wegklicken KEINE Warnung "Du hast ungespeicherte
    // Eingaben" — der Beleg waere weg. Genau dagegen wurde die Warnung am 2026-08-11 gebaut.
    const el = BelegOcrUi.uebernehmen(zielId, wert);
    if (!el) return;
    // Noch einmal ausdruecklich: die Neuberechnung ist ein reines Nachrechnen und soll nicht
    // davon abhaengen, dass am Feld ein data-action haengen bleibt.
    if (zielId === 'eb-brutto') recalcBetrag();
}

// ═══════════════════════════════════════════════════════════════════
// FORMULAR – NEU / BEARBEITEN
// ═══════════════════════════════════════════════════════════════════
let _foto = null;
let _warenPos = [];  // Array of { artikel, marke, zustand, menge, einzelpreis, artikelNr, lagerArtikelId }

function renderWarenPosTable() {
    if (!_warenPos.length) {
        _warenPos = [{ artikel:'', marke:'', zustand:'Nicht beurteilt', menge:1, einzelpreis:'', artikelNr:'', lagerArtikelId:null }];
    }

    // Vorlage-Chips
    const produkte = EB.getProdukte();
    const chipHtml = produkte.length ? `
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px">
            <span style="font-size:11px;font-weight:600;color:var(--text-muted)">Vorlage:</span>
            ${produkte.map((p,pi)=>`
                <button type="button" class="btn btn-small" style="border-color:var(--accent);color:var(--accent-light);"
                    data-action="eb-apply-vorlage" data-idx="${pi}">
                    ${esc(p.name)}${p.standardPreis ? ' · '+euro(p.standardPreis) : ''}
                </button>`).join('')}
        </div>` : '';

    const rows = _warenPos.map((p, i) => {
        const gesamt = (parseFloat(p.menge)||0) * (parseFloat(p.einzelpreis)||0);
        const lagerBadge = p.lagerArtikelId
            ? `<span style="font-size:10px;font-family:monospace;color:var(--info);font-weight:700;cursor:pointer" data-action="eb-clear-lager" data-idx="${i}" title="Verknüpfung aufheben: Klicken zum Entfernen">${esc(p.artikelNr||'Lager')} ✕</span>`
            : `<button type="button" class="btn btn-small" data-action="eb-show-lager" data-idx="${i}" style="font-size:11px;padding:2px 7px;" title="Bestehenden Lagerartikel verknüpfen"><i class="ti ti-link"></i> Lager</button>`;
        return `<tr data-idx="${i}">
            <td><input class="form-control wp-artikel" data-idx="${i}" value="${esc(p.artikel)}" placeholder="Artikelbezeichnung"></td>
            <td style="width:90px"><input class="form-control wp-menge" type="number" min="0.01" step="0.01" data-idx="${i}" value="${p.menge||1}" style="padding-right:6px"></td>
            <td style="width:110px"><input class="form-control wp-preis" type="number" step="0.01" min="0" data-idx="${i}" value="${p.einzelpreis||''}" placeholder="0,00"></td>
            <td style="width:90px;text-align:right;font-weight:600;color:var(--accent-light)">${gesamt > 0 ? euro(gesamt) : '—'}</td>
            <td style="width:120px">${lagerBadge}</td>
            <td style="width:36px;text-align:center">${_warenPos.length > 1 ? `<button type="button" style="background:none;border:none;color:var(--danger);cursor:pointer;font-size:16px;line-height:1" data-action="eb-remove-pos" data-idx="${i}">✕</button>` : ''}</td>
        </tr>`;
    }).join('');

    return `
        ${chipHtml}
        <div style="overflow-x:auto">
        <table style="width:100%;min-width:560px;border-collapse:collapse;font-size:13px">
            <thead><tr style="border-bottom:1px solid var(--border)">
                <th style="padding:4px 8px 8px;text-align:left;font-size:11px;text-transform:uppercase;color:var(--text-muted)">Artikel / Beschreibung</th>
                <th style="padding:4px 8px 8px;text-align:left;font-size:11px;text-transform:uppercase;color:var(--text-muted)">Menge</th>
                <th style="padding:4px 8px 8px;text-align:left;font-size:11px;text-transform:uppercase;color:var(--text-muted)">Einzelpreis</th>
                <th style="padding:4px 8px 8px;text-align:right;font-size:11px;text-transform:uppercase;color:var(--text-muted)">Gesamt</th>
                <th style="padding:4px 8px 8px;font-size:11px;text-transform:uppercase;color:var(--text-muted)">Lager</th>
                <th></th>
            </tr></thead>
            <tbody id="warenPosBody">${rows}</tbody>
        </table>
        </div>`;
}

function addWarenPos() {
    syncWarenFromDOM();
    _warenPos.push({ artikel:'', marke:'', zustand:'Nicht beurteilt', menge:1, einzelpreis:'', artikelNr:'', lagerArtikelId:null });
    refreshWarenTable();
}

function removeWarenPos(idx) {
    syncWarenFromDOM();
    _warenPos.splice(idx, 1);
    refreshWarenTable();
    recalcPositionen();
}

function refreshWarenTable() {
    const container = document.getElementById('warenPosContainer');
    if (container) container.innerHTML = renderWarenPosTable();
    bindWarenEvents();
    recalcPositionen();
}

function bindWarenEvents() {
    document.querySelectorAll('.wp-artikel').forEach(el => el.addEventListener('input', e => {
        _warenPos[+e.target.dataset.idx].artikel = e.target.value; }));
    document.querySelectorAll('.wp-menge').forEach(el => el.addEventListener('input', e => {
        _warenPos[+e.target.dataset.idx].menge = e.target.value; recalcPositionen(); }));
    document.querySelectorAll('.wp-preis').forEach(el => el.addEventListener('input', e => {
        _warenPos[+e.target.dataset.idx].einzelpreis = e.target.value; recalcPositionen(); }));
}

function recalcPositionen() {
    _warenPos.forEach((p, i) => {
        const row = document.querySelector(`#warenPosBody tr[data-idx="${i}"]`);
        if (!row) return;
        const gesamt = (parseFloat(p.menge)||0) * (parseFloat(p.einzelpreis)||0);
        const cells = row.querySelectorAll('td');
        if (cells[3]) cells[3].textContent = gesamt > 0 ? euro(gesamt) : '—';
    });
    const total = _warenPos.reduce((s,p)=>s+(parseFloat(p.menge)||0)*(parseFloat(p.einzelpreis)||0), 0);
    const wg = document.getElementById('warenGesamt');
    if (wg) wg.textContent = total > 0 ? euro(total) : '—';
    if (total > 0) {
        const bf = document.getElementById('eb-brutto');
        if (bf) { bf.value = total.toFixed(2); recalcBetrag(); }
    }
}

function applyProduktVorlage(produkt) {
    syncWarenFromDOM();
    let idx = _warenPos.findIndex(p => !p.artikel.trim());
    if (idx === -1) { _warenPos.push({ artikel:'', marke:'', zustand:'Nicht beurteilt', menge:1, einzelpreis:'', artikelNr:'', lagerArtikelId:null }); idx = _warenPos.length - 1; }
    _warenPos[idx] = { artikel: produkt.name||'', marke: produkt.marke||'', zustand: produkt.zustand||'Nicht beurteilt', menge:1, einzelpreis: produkt.standardPreis||'', artikelNr:'', lagerArtikelId:null };
    refreshWarenTable();
}

// Show Lager article picker modal
async function showLagerAuswahl(idx) {
    syncWarenFromDOM();
    const artikel = await EB.getLagerArtikelAsync();
    if (!artikel.length) {
        toast('Keine verfügbaren Artikel im Lager gefunden. Artikel werden aus der Reselling & EÜR App gelesen.', 'warning');
        return;
    }
    const rows = artikel.map(a => `
        <tr style="cursor:pointer" data-action="eb-select-lager" data-idx="${idx}" data-id="${a.id}">
            <td><span style="font-family:monospace;font-size:11px;font-weight:700;color:var(--info)">${esc(a.artikelNr||'—')}</span></td>
            <td><strong>${esc(a.marke||'')}</strong> ${esc(a.artikeltyp||'')}</td>
            <td>${esc(a.groesse||'—')}</td>
            <td>${esc(a.zustand||'—')}</td>
            <td style="text-align:right;font-weight:600">${euro(a.einkaufspreis)}</td>
            <td><span style="font-size:11px;color:var(--success)">${a.status==='verfuegbar'?'● Verfügbar':'◐ Reserviert'}</span></td>
        </tr>`).join('');
    document.getElementById('modal').innerHTML = `
        <div class="modal-header"><h3 id="modalTitle"><i class="ti ti-link"></i> Lager-Artikel verknüpfen</h3><button class="modal-close" data-action="eb-close">✕</button></div>
        <div class="modal-body" style="padding:0">
            <div style="padding:10px 16px;border-bottom:1px solid var(--border);font-size:12px;color:var(--text-muted)">
                Klicke auf einen Artikel um ihn mit Position ${idx+1} zu verknüpfen.
                Die Artikelbezeichnung und Marke werden automatisch übernommen.
            </div>
            <div style="overflow-x:auto;max-height:400px;overflow-y:auto">
            <table style="width:100%;border-collapse:collapse;font-size:13px">
                <thead style="position:sticky;top:0;background:var(--bg-card)">
                    <tr>
                        <th style="padding:8px 12px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Art.-Nr.</th>
                        <th style="padding:8px 12px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Artikel</th>
                        <th style="padding:8px 12px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Größe</th>
                        <th style="padding:8px 12px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Zustand</th>
                        <th style="padding:8px 12px;text-align:right;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">EK-Preis</th>
                        <th style="padding:8px 12px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Status</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
            </div>
        </div>
        <div class="modal-footer">
            <button class="btn" data-action="eb-close">Abbrechen</button>
        </div>`;
    openModal();
}

async function selectLagerArtikel(idx, artikelId) {
    const lagerList = await EB.getLagerArtikelAsync();
    const art = lagerList.find(a => a.id === artikelId);
    if (!art) return;
    _warenPos[idx].lagerArtikelId = artikelId;
    _warenPos[idx].artikelNr      = art.artikelNr || '';
    if (!_warenPos[idx].artikel.trim()) _warenPos[idx].artikel = `${art.marke||''} ${art.artikeltyp||''}`.trim();
    if (!_warenPos[idx].marke.trim())   _warenPos[idx].marke   = art.marke || '';
    refreshWarenTable();
}

function clearLagerLink(idx) {
    _warenPos[idx].lagerArtikelId = null;
    _warenPos[idx].artikelNr = '';
    refreshWarenTable();
}

function renderNeu(editId=null) {
    const s   = EB.getEinstellungen();
    const kat = getAllKat();
    let b     = null;

    if (editId) {
        b = EB.getBelege().find(x=>x.id===editId);
        if (!b) { toast('Beleg nicht gefunden','danger'); navigate('alle'); return; }
        _foto = b.foto || null;
        _warenPos = (b.warenPositionen && b.warenPositionen.length)
            ? b.warenPositionen.map(p=>({...p}))
            : [{ artikel:'', marke:'', zustand:'Nicht beurteilt', menge:1, einzelpreis:'', artikelNr:'', lagerArtikelId:null }];
    } else {
        _foto = null;
        _warenPos = [{ artikel:'', marke:'', zustand:'Nicht beurteilt', menge:1, einzelpreis:'', artikelNr:'', lagerArtikelId:null }];
    }

    const previewId = b ? b.id : EB.peekId();
    const isKlein   = s.mwstModus === 'kleinunternehmer';
    const defMwst   = b ? (b.mwstSatz ?? (isKlein ? 0 : 19)) : (isKlein ? 0 : 19);
    const vkName    = b?.verkäufer?.name || b?.empfaenger || '';

    document.getElementById('content').innerHTML = `
        <div class="page-header">
            <h2>${editId ? '<i class="ti ti-pencil" style="margin-right:6px;opacity:.8"></i>Eigenbeleg bearbeiten' : '<i class="ti ti-plus" style="margin-right:6px;opacity:.8"></i>Neuer Eigenbeleg'}</h2>
            <div style="font-size:13px;color:var(--text-muted)">Nr.: <strong style="font-family:monospace">${esc(previewId)}</strong></div>
        </div>

        <form id="ebForm" data-action="eb-save-beleg" data-edit-id="${editId||''}">

        <!-- Belegerkennung (optional, Fund G4) — nichts hiervon ist Pflicht, und
             nichts wird automatisch eingetragen: die Treffer erscheinen als Chips
             ueber Datum, Verkaeufer und Bruttobetrag. -->
        <div class="card" style="padding:18px;margin-bottom:14px">
            <div class="card-section-title">
                <i class="ti ti-scan"></i> Beleg auslesen
                <span style="font-weight:400;color:var(--text-muted);font-size:12px">– optional</span>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px">
                Foto, Scan oder PDF des Belegs auswählen. Die Erkennung läuft vollständig auf diesem Gerät —
                <strong>die Datei wird nicht hochgeladen</strong>. Bei einem PDF mit Textschicht geht es sofort;
                bei Bildern lädt der erste Lauf einmalig die Erkennungsdateien und dauert deshalb länger.
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
                <input type="file" accept="image/*,application/pdf,.pdf" id="ocrFile" data-action="eb-ocr-file"
                       style="font-size:12px;max-width:100%">
                <button type="button" class="btn btn-secondary btn-sm" id="ocrStart" data-action="eb-ocr-start" disabled>
                    <i class="ti ti-scan"></i> Beleg auslesen
                </button>
            </div>
            <div id="ocrStatus" style="display:none;margin-top:10px"></div>
            <img id="ocrPreview" alt="Vorschau des gewählten Belegbilds" style="display:none;margin-top:10px;max-width:220px;max-height:160px;border-radius:8px;border:1px solid var(--border)">
        </div>

        <!-- Grunddaten -->
        <div class="card" style="padding:18px;margin-bottom:14px">
            <div class="card-section-title"><i class="ti ti-file-description"></i> Grunddaten</div>
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label" for="eb-datum">Datum *</label><div id="ocrChipDatum"></div><input class="form-control" type="date" id="eb-datum" value="${b?.belegDatum||today()}">
                </div>
                <div class="form-group" style="flex:2">
                    <label class="form-label" for="eb-vk-name">Verkäufer / Absender *</label><div id="ocrChipHaendler"></div><input class="form-control" id="eb-vk-name" value="${esc(vkName)}" placeholder="Name des Verkäufers">
                </div>
            </div>
            <div class="form-row">
                <div class="form-group" style="flex:2">
                    <label class="form-label" for="eb-zweck">Zweck / Betriebliche Veranlassung *</label><input class="form-control" id="eb-zweck" value="${esc(b?.zweck||'')}" placeholder="z.B. Verpackungsmaterial für Onlineverkäufe">
                </div>
                <div class="form-group">
                    <label class="form-label" for="eb-kat">Kategorie *</label><select class="form-control" id="eb-kat">
                        <option value="" disabled ${!b?.kategorie?'selected':''}>Wählen…</option>
                        ${kat.map(k=>`<option value="${k.id}" ${b?.kategorie===k.id?'selected':''}>${esc(k.name)}</option>`).join('')}
                    </select>
                </div>
            </div>
        </div>

        <!-- Positionen -->
        <div class="card" style="padding:18px;margin-bottom:14px">
            <div class="card-section-title"><i class="ti ti-package"></i> Positionen <span style="font-weight:400;color:var(--text-muted);font-size:12px">– mind. eine Artikelbezeichnung</span></div>
            <div id="warenPosContainer">${renderWarenPosTable()}</div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px">
                <button type="button" class="btn btn-secondary btn-sm" data-action="eb-add-pos"><i class="ti ti-plus"></i> Position hinzufügen</button>
                <div style="font-size:13px">Gesamt: <strong id="warenGesamt" style="color:var(--accent-light);font-size:15px">—</strong></div>
            </div>
        </div>

        <!-- Betrag & Zahlung -->
        <div class="card" style="padding:18px;margin-bottom:14px">
            <div class="card-section-title"><i class="ti ti-coin-euro"></i> Betrag &amp; Zahlung</div>
            <div class="form-row">
                <div class="form-group">
                    <label class="form-label" for="eb-brutto">Bruttobetrag * (€)</label><div id="ocrChipBetrag"></div><input class="form-control" type="number" step="0.01" min="0" id="eb-brutto"
                        value="${b?.betragBrutto||''}" placeholder="0,00" data-action="eb-recalc">
                </div>
                <div class="form-group">
                    <label class="form-label" for="eb-mwst">MwSt-Satz</label><select class="form-control" id="eb-mwst" data-action="eb-recalc">
                        <option value="0"  ${defMwst===0 ?'selected':''}>0 % (Kleinunternehmer §19)</option>
                        <option value="7"  ${defMwst===7 ?'selected':''}>7 %</option>
                        <option value="19" ${defMwst===19?'selected':''}>19 %</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label" for="eb-zahlungsweg">Zahlungsweg</label><select class="form-control" id="eb-zahlungsweg">
                        ${ZAHLUNGSWEGE.map(z=>`<option value="${z.id}" ${b?.zahlungsweg===z.id?'selected':''}>${z.name}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div id="betragInfo" style="background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius);padding:10px 16px;font-size:13px;color:var(--text-secondary);display:flex;gap:24px;flex-wrap:wrap"></div>
            <label style="display:flex;align-items:flex-start;gap:8px;margin-top:12px;font-size:13px;color:var(--text-secondary);cursor:pointer">
                <input type="checkbox" id="eb-vst-abzug" style="margin-top:3px" ${b?.vstAbzugsfaehig?'checked':''}>
                <span>Vorsteuerabzug aus diesem Eigenbeleg geltend machen — nur im engsten Ausnahmefall zulässig
                (nachweislich verlorener Kleinbetragsbeleg bis 250 € mit offenem USt-Ausweis, Nachweis über §162 AO).
                Ein Eigenbeleg ersetzt normalerweise <strong>keine</strong> Rechnung i.S.d. §14 UStG und begründet
                ohne diese Ausnahme keinen Vorsteuerabzug.</span>
            </label>
        </div>

        <!-- Begründung -->
        <div class="card" style="padding:18px;margin-bottom:14px">
            <div class="card-section-title"><i class="ti ti-message-question"></i> Begründung &amp; Notizen</div>
            <div class="form-row">
                <div class="form-group" style="flex:2">
                    <label class="form-label" for="eb-begr">Grund für fehlenden Originalbeleg *</label><select class="form-control" id="eb-begr">
                        ${BEGRUENDUNGEN.map(x=>`<option value="${x.id}" ${b?.begruendung===x.id?'selected':''}>${x.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group" style="flex:2">
                    <label class="form-label" for="eb-notizen">Notizen <span style="font-weight:400;color:var(--text-muted)">(optional)</span></label><input class="form-control" id="eb-notizen" value="${esc(b?.notizen||'')}" placeholder="Interne Notizen…">
                </div>
            </div>
        </div>

        <div style="display:flex;gap:10px;justify-content:flex-end;margin-bottom:32px">
            <button type="button" class="btn btn-secondary" data-action="eb-navigate" data-page="alle">Abbrechen</button>
            <button type="submit" class="btn btn-primary"><i class="ti ti-device-floppy"></i> Eigenbeleg speichern</button>
        </div>
        </form>`;

    // Das gewaehlte Belegbild gehoert zu genau diesem Formular und darf nicht in den
    // naechsten Eigenbeleg hinueberwandern. Der Worker dagegen bleibt absichtlich
    // stehen — er ist das Teure an der Sache.
    _ocrBild = null;
    _ocrLaeuft = false;

    recalcBetrag();
    recalcPositionen();
    bindWarenEvents();
}

function recalcBetrag() {
    const brutto = parseFloat(document.getElementById('eb-brutto')?.value || 0);
    const satz   = parseInt(document.getElementById('eb-mwst')?.value || 0);
    const { netto, mwst } = calcMwst(brutto, satz);
    const info = document.getElementById('betragInfo');
    if (info) info.innerHTML = `
        <span>Brutto: <strong style="color:var(--text-primary)">${euro(brutto)}</strong></span>
        <span>MwSt (${satz}%): <strong>${euro(mwst)}</strong></span>
        <span>Netto: <strong style="color:var(--accent-light)">${euro(netto)}</strong></span>`;
}

async function saveBeleg(e, editId) {
    e.preventDefault();

    const syncedPos = syncWarenFromDOM();
    const hasArtikel = syncedPos.some(p => (p.artikel||'').trim());
    if (!hasArtikel) { toast('Bitte mindestens eine Artikelbezeichnung angeben.', 'warning'); return; }

    // Pflichtfelder per Toast statt nativem HTML5-Popup prüfen — konsistent mit dem
    // hasArtikel-Check oben und dem Rest der App (Fund 29, Vollaudit 2026-07-23).
    const belegDatum = document.getElementById('eb-datum').value;
    const vkName     = document.getElementById('eb-vk-name').value.trim();
    const zweck      = document.getElementById('eb-zweck').value.trim();
    const kategorie  = document.getElementById('eb-kat').value;
    const bruttoRaw  = document.getElementById('eb-brutto').value;
    if (!belegDatum) { toast('Bitte ein Datum angeben.', 'warning'); return; }
    if (!vkName) { toast('Bitte Verkäufer/Absender angeben.', 'warning'); return; }
    if (!zweck) { toast('Bitte Zweck / betriebliche Veranlassung angeben.', 'warning'); return; }
    if (!kategorie) { toast('Bitte eine Kategorie wählen.', 'warning'); return; }
    if (!bruttoRaw || parseFloat(bruttoRaw) <= 0) { toast('Bitte einen Bruttobetrag größer 0 angeben.', 'warning'); return; }

    const begruendung     = document.getElementById('eb-begr').value;
    const vstAbzugsfaehig = document.getElementById('eb-vst-abzug')?.checked || false;
    if (vstAbzugsfaehig && !VST_AUSNAHME_BEGRUENDUNGEN.includes(begruendung)) {
        toast('Vorsteuerabzug nur mit passender Begründung möglich. Bitte "Kleinbetragsbeleg verloren, offener USt-Ausweis rekonstruierbar" wählen.', 'warning');
        return;
    }
    if (vstAbzugsfaehig && parseFloat(bruttoRaw) > VST_AUSNAHME_GRENZE) {
        toast(`Vorsteuerabzug aus Eigenbelegen nur bis ${VST_AUSNAHME_GRENZE} € Brutto zulässig (Kleinbetragsgrenze). Bitte Checkbox entfernen.`, 'warning');
        return;
    }

    // `|| 0` ausserhalb von parseFloat. Hier kein lebender Fehler — das Feld ist type="number",
    // ein unsinniger Wert kommt als leerer String an und wird oben abgefangen. Die Klammer
    // haengt den Schutz aber vom Feldtyp ab; so gilt er auch nach einem UI-Umbau.
    const brutto   = (parseFloat(bruttoRaw) || 0);
    const mwstSatz = parseInt(document.getElementById('eb-mwst').value || 0);
    const { netto, mwst } = calcMwst(brutto, mwstSatz);
    let id = editId;
    if (!id) { try { id = (await EB.neueIds(1))[0]; } catch (err) { return; } }   // R7: Nummer ggf. vom Server
    const old = editId ? EB.getBelege().find(b=>b.id===editId) : null;
    if (editId && isBelegGesperrt(old)) {
        toast('Dieser Eigenbeleg liegt in einer GoBD-festgeschriebenen Periode und kann nicht mehr bearbeitet werden.', 'warning');
        return;
    }
    if (editId && old?.storniert) {
        toast('Dieser Eigenbeleg ist storniert und kann nicht mehr bearbeitet werden.', 'warning');
        return;
    }
    const s = EB.getEinstellungen();

    const beleg = {
        id,
        erstelltAm:         old?.erstelltAm || today(),
        belegDatum,
        zahlungsDatum:      belegDatum,
        zahlungsweg:        document.getElementById('eb-zahlungsweg').value,
        zahlungswegSonstig: '',
        zweck:              document.getElementById('eb-zweck').value,
        kategorie:          document.getElementById('eb-kat').value,
        betragBrutto:       brutto,
        mwstSatz,
        betragNetto:        netto,
        betragMwst:         mwst,
        empfaenger:         vkName,
        verkäufer: {
            name:             vkName,
            strasse:          old?.verkäufer?.strasse || '',
            plzOrt:           old?.verkäufer?.plzOrt  || '',
            land:             old?.verkäufer?.land     || 'Deutschland',
            adresseUnbekannt: false,
        },
        warenPositionen:    syncedPos,
        begruendung,
        begruendungText:    '',
        vstAbzugsfaehig,
        erlaeuterung:       old?.erlaeuterung || s.standardErlaeuterung || '',
        verknuepfteArtikel: old?.verknuepfteArtikel || [],
        foto:               old?.foto || _foto || null,
        aussteller:         old?.aussteller || s.inhaberName || s.firmenname || '',
        bestaetigt:         true,
        notizen:            document.getElementById('eb-notizen').value,
    };

    const belege = EB.getBelege();
    if (editId) {
        const idx = belege.findIndex(b=>b.id===editId);
        if (idx >= 0) belege[idx] = beleg; else belege.push(beleg);
    } else {
        belege.push(beleg);
    }
    EB.saveBelege(belege);
    // GoBD-Audit-Log: analog zu Store._addAuditEntry bei Rechnungen/Ausgaben (js/store.js)
    if (typeof Store !== 'undefined') {
        Store._addAuditEntry(editId ? 'bearbeitet' : 'erstellt', 'eigenbeleg', id, old || null, beleg,
            editId ? 'Eigenbeleg bearbeitet' : 'Eigenbeleg erstellt: ' + id);
    }
    if (!editId && typeof Webhooks !== 'undefined') Webhooks.fire('eigenbeleg', beleg);
    toast(editId ? 'Eigenbeleg aktualisiert' : `Eigenbeleg ${id} gespeichert`, 'success');
    await _syncPositionenToLager(beleg); // warten bis IDB-Schreibvorgang abgeschlossen
    ebMarkClean();
    navigate('alle');
}

// ── Eigenbeleg → Lager: neue Positionen als Einkäufe eintragen ──
async function _syncPositionenToLager(beleg) {
    // Nur Positionen ohne vorhandenen Lager-Link und mit Artikelbezeichnung
    const newPos = (beleg.warenPositionen || []).filter(p => !p.lagerArtikelId && (p.artikel || '').trim());
    if (!newPos.length) return;

    try {
        const idbKey = _oyi_purchases_key(); // company-präfixierter Schlüssel
        const existing = (await OYI_IDB.get(idbKey)) || [];

        // Höchste vorhandene Artikelnummer ermitteln für korrekte Fortführung
        // Gleiches Format wie Store.savePurchase() (YYYY-NNN), damit Eigenbeleg- und
        // Lager-Artikel einheitlich nummeriert sind.
        const year   = new Date().getFullYear();
        const prefix = year + '-';
        let maxN = existing.reduce((max, p) => {
            if (!p.artikelNr || !p.artikelNr.startsWith(prefix)) return max;
            const m = p.artikelNr.match(/^(\d{4})-(\d+)$/);
            return m ? Math.max(max, parseInt(m[2])) : max;
        }, 0);

        const newPurchases = newPos.map(pos => {
            maxN++;
            const id = 'eb_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 6);
            pos.lagerArtikelId = id;                              // Rückverweis setzen
            pos.artikelNr      = prefix + String(maxN).padStart(3, '0');
            return {
                id,
                createdAt:       new Date().toISOString(),
                _stamp:          new Date().toISOString(),
                artikelNr:       pos.artikelNr,
                datum:           beleg.belegDatum || today(),
                marke:           pos.marke || '',
                artikeltyp:      pos.artikel || '',
                groesse:         '',
                zustand:         pos.zustand || 'Nicht beurteilt',
                einkaufspreis:   parseFloat(pos.einzelpreis) || 0,
                anzahl:          parseInt(pos.menge) || 1,
                status:          'verfuegbar',
                beschreibung:    `Eigenbeleg ${beleg.id}`,
                einkaufsquelle:  beleg.verkäufer?.name || beleg.empfaenger || 'Eigenbeleg',
                eigenbeleg_id:   beleg.id,
            };
        });

        const merged = [...existing, ...newPurchases];

        // In oyi_maindata IDB schreiben — gleicher Schlüssel wie Store verwendet
        // Falls IDB fehlschlägt, wird der Fehler geworfen und im äußeren catch gefangen
        let idbOk = false;
        try {
            await OYI_IDB.put(idbKey, merged);
            idbOk = true;
        } catch(idbErr) {
            console.warn('[EB→Lager] IDB-Schreibfehler, nutze localStorage-Fallback:', idbErr);
        }

        // Lager-IDs zurück in den Beleg schreiben (für zukünftige Bearbeitungen)
        const belege = EB.getBelege();
        const bIdx   = belege.findIndex(b => b.id === beleg.id);
        if (bIdx >= 0) { belege[bIdx].warenPositionen = beleg.warenPositionen; EB.saveBelege(belege); }

        // localStorage-Mirror + direkter Store-Schlüssel — damit andere Tabs es sofort sehen
        // und als Fallback wenn IDB nicht verfügbar ist (Store._loadCacheFromLS liest diesen Key)
        try {
            const mergedStr = JSON.stringify(merged);
            const mirror = JSON.parse(localStorage.getItem('_oyi_lsmirror') || '{}');
            mirror[idbKey] = mergedStr;
            localStorage.setItem('_oyi_lsmirror', JSON.stringify(mirror));
            localStorage.setItem('_oyi_lsmirror_ts', new Date().toISOString());
            // Direkt unter dem Store-Key schreiben — Format identisch zu Store.set()
            // → wird von Store._loadCacheFromLS als Fallback gelesen falls IDB fehlt
            localStorage.setItem(idbKey, mergedStr);
        } catch(e) {}

        if (!idbOk) {
            toast('Lager-Sync nur in localStorage gespeichert (IDB nicht verfügbar)', 'warning');
        } else {
            toast(`${newPurchases.length} Artikel ins Lager übernommen`, 'success');
        }
    } catch(e) {
        console.error('[EB→Lager Sync]', e);
        toast('Lager-Sync fehlgeschlagen – bitte in Reselling-App prüfen', 'warning');
    }
}

function syncWarenFromDOM() {
    document.querySelectorAll('.wp-artikel').forEach(el => { _warenPos[+el.dataset.idx].artikel = el.value; });
    document.querySelectorAll('.wp-marke').forEach(el => { _warenPos[+el.dataset.idx].marke = el.value; });
    document.querySelectorAll('.wp-zustand').forEach(el => { _warenPos[+el.dataset.idx].zustand = el.value; });
    document.querySelectorAll('.wp-menge').forEach(el => { _warenPos[+el.dataset.idx].menge = parseFloat(el.value)||1; });
    document.querySelectorAll('.wp-preis').forEach(el => { _warenPos[+el.dataset.idx].einzelpreis = parseFloat(el.value)||0; });
    // lagerArtikelId + artikelNr are kept in _warenPos directly (not DOM inputs)
    return _warenPos;
}

// ═══════════════════════════════════════════════════════════════════
// PRODUKTVORLAGEN
// ═══════════════════════════════════════════════════════════════════
function renderProdukte() {
    const produkte = EB.getProdukte();

    const rows = produkte.length ? produkte.map((p, i) => `
        <tr>
            <td><strong>${esc(p.name)}</strong></td>
            <td>${esc(p.marke||'—')}</td>
            <td>${esc(p.zustand||'—')}</td>
            <td style="text-align:right">${p.standardPreis ? euro(p.standardPreis) : '—'}</td>
            <td>${esc(p.kategorie||'—')}</td>
            <td class="table-actions" style="white-space:nowrap">
                <button class="action-btn action-btn-accent" data-action="eb-edit-produkt" data-idx="${i}" aria-label="Bearbeiten" title="Bearbeiten"><i class="ti ti-pencil"></i></button>
                <button class="action-btn action-btn-danger" data-action="eb-delete-produkt" data-idx="${i}" aria-label="Löschen" title="Löschen"><i class="ti ti-trash"></i></button>
            </td>
        </tr>`).join('')
    : '<tr><td colspan="6" style="text-align:center;padding:32px;color:var(--text-muted)">Noch keine Vorlagen erstellt</td></tr>';

    document.getElementById('content').innerHTML = `
        <div class="page-header">
            <h2><i class="ti ti-package" style="margin-right:6px;opacity:.8"></i>Produktvorlagen</h2>
            <button class="btn btn-primary" data-action="eb-produkt-form"><i class="ti ti-plus"></i> Neue Vorlage</button>
        </div>

        <div style="background:var(--info-bg);border:1px solid var(--info);border-radius:var(--radius);padding:12px 16px;margin-bottom:18px;font-size:13px;color:var(--text-secondary)">
            <i class="ti ti-info-circle"></i> Produktvorlagen ermöglichen es, Artikel beim Erstellen eines Eigenbelegs mit einem Klick einzufügen.
            Jede Vorlage kann mit einer Lager-Artikelnummer verknüpft werden.
        </div>

        <div class="card" style="padding:0;overflow:hidden">
            <table style="width:100%;border-collapse:collapse;font-size:13px">
                <thead style="background:var(--bg-card)">
                    <tr>
                        <th style="padding:10px 14px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Name</th>
                        <th style="padding:10px 14px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Marke</th>
                        <th style="padding:10px 14px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Zustand</th>
                        <th style="padding:10px 14px;text-align:right;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Standardpreis</th>
                        <th style="padding:10px 14px;text-align:left;border-bottom:1px solid var(--border);font-size:11px;text-transform:uppercase;color:var(--text-muted)">Kategorie</th>
                        <th style="padding:10px 14px;border-bottom:1px solid var(--border)"></th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>`;
}

function showProduktForm(editIdx = null) {
    const p = editIdx !== null ? EB.getProdukte()[editIdx] : {};
    document.getElementById('modal').innerHTML = `
        <div class="modal-header">
            <h3 id="modalTitle">${editIdx !== null ? '<i class="ti ti-pencil"></i> Vorlage bearbeiten' : '<i class="ti ti-plus"></i> Neue Produktvorlage'}</h3>
            <button class="modal-close" data-action="eb-close">✕</button>
        </div>
        <div class="modal-body">
            <div class="form-group">
                <label class="form-label" for="pv-name">Name der Vorlage *</label><input class="form-control" id="pv-name" value="${esc(p.name||'')}" placeholder="z.B. Nike Hoodie, Vintage Jeans …">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                <div class="form-group">
                    <label class="form-label" for="pv-marke">Marke</label><input class="form-control" id="pv-marke" value="${esc(p.marke||'')}" placeholder="z.B. Nike">
                </div>
                <div class="form-group">
                    <label class="form-label" for="pv-preis">Standardpreis (€)</label><input class="form-control" type="number" step="0.01" min="0" id="pv-preis" value="${p.standardPreis||''}" placeholder="0.00">
                </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
                <div class="form-group">
                    <label class="form-label" for="pv-zustand">Zustand</label><select class="form-control" id="pv-zustand">
                        ${ZUSTANDE.map(z=>`<option value="${z}" ${(p.zustand||'Nicht beurteilt')===z?'selected':''}>${z}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label" for="pv-kat">Kategorie</label><input class="form-control" id="pv-kat" value="${esc(p.kategorie||'')}" placeholder="z.B. Kleidung, Schuhe …">
                </div>
            </div>
            <div class="form-group" style="margin:0">
                <label class="form-label" for="pv-notiz">Notiz</label><input class="form-control" id="pv-notiz" value="${esc(p.notiz||'')}" placeholder="Optional …">
            </div>
        </div>
        <div class="modal-footer">
            <button class="btn" data-action="eb-close">Abbrechen</button>
            <button class="btn btn-primary" data-action="eb-save-produkt" data-idx="${editIdx}"><i class="ti ti-device-floppy"></i> Speichern</button>
        </div>`;
    openModal();
}

function saveProdukt(editIdx) {
    const name = document.getElementById('pv-name').value.trim();
    if (!name) { toast('Name ist Pflichtfeld', 'warning'); return; }
    const produkt = {
        name,
        marke:         document.getElementById('pv-marke').value.trim(),
        standardPreis: parseFloat(document.getElementById('pv-preis').value) || 0,
        zustand:       document.getElementById('pv-zustand').value,
        kategorie:     document.getElementById('pv-kat').value.trim(),
        notiz:         document.getElementById('pv-notiz').value.trim(),
    };
    const produkte = EB.getProdukte();
    if (editIdx !== null && editIdx >= 0) {
        produkte[editIdx] = produkt;
    } else {
        produkte.push(produkt);
    }
    EB.saveProdukte(produkte);
    closeModal();
    toast(editIdx !== null ? 'Vorlage aktualisiert' : 'Vorlage erstellt', 'success');
    renderProdukte();
}

function editProdukt(idx)   { showProduktForm(idx); }

function deleteProdukt(idx) {
    if (!confirm('Vorlage wirklich löschen?')) return;
    const produkte = EB.getProdukte();
    produkte.splice(idx, 1);
    EB.saveProdukte(produkte);
    toast('Vorlage gelöscht', 'success');
    renderProdukte();
}

// ═══════════════════════════════════════════════════════════════════
// ALLE EIGENBELEGE
// ═══════════════════════════════════════════════════════════════════
function renderAlle() {
    const kat = getAllKat();
    document.getElementById('content').innerHTML = `
        <div class="page-header">
            <h2><i class="ti ti-folder" style="margin-right:6px;opacity:.8"></i>Alle Eigenbelege</h2>
            <div style="display:flex;gap:8px">
                <button class="btn btn-secondary" data-action="eb-export-csv"><i class="ti ti-table-export"></i> CSV</button>
                <button class="btn btn-secondary" data-action="eb-export-json"><i class="ti ti-database-export"></i> Backup</button>
                <button class="btn btn-secondary" data-action="eb-import-csv"><i class="ti ti-table-import"></i> CSV importieren</button>
                <button class="btn btn-primary"   data-action="eb-navigate" data-page="neu"><i class="ti ti-plus"></i> Neuer Eigenbeleg</button>
            </div>
        </div>

        <div class="card" style="padding:14px;margin-bottom:14px">
            <div style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr 1fr auto;gap:10px;align-items:flex-end">
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="f-suche">Suche</label><input class="form-control" id="f-suche" placeholder="Zweck, Verkäufer …" data-action="eb-filter">
                </div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="f-kat">Kategorie</label><select class="form-control" id="f-kat" data-action="eb-filter">
                        <option value="">Alle</option>
                        ${kat.map(k=>`<option value="${k.id}">${esc(k.name)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="f-zw">Zahlungsweg</label><select class="form-control" id="f-zw" data-action="eb-filter">
                        <option value="">Alle</option>
                        ${ZAHLUNGSWEGE.map(z=>`<option value="${z.id}">${z.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="f-von">Von</label><input class="form-control" type="date" id="f-von" data-action="eb-filter">
                </div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="f-bis">Bis</label><input class="form-control" type="date" id="f-bis" data-action="eb-filter">
                </div>
                <div style="padding-bottom:1px">
                    <button class="btn btn-secondary btn-sm" data-action="eb-reset-filter" title="Filter zurücksetzen" aria-label="Filter zurücksetzen"><i class="ti ti-filter-off" aria-hidden="true"></i></button>
                </div>
            </div>
        </div>

        <div class="card" style="padding:0;overflow:hidden">
            <div id="belege-table" style="overflow-x:auto"></div>
            <div id="belege-footer" style="padding:10px 16px;border-top:1px solid var(--border);background:var(--bg-card);font-size:12px;color:var(--text-secondary)"></div>
        </div>`;

    applyFilter();
}

function applyFilter() {
    const g  = id => document.getElementById(id)?.value || '';
    const s  = g('f-suche').toLowerCase();
    const k  = g('f-kat');
    const zw = g('f-zw');
    const v  = g('f-von');
    const b  = g('f-bis');

    const res = EB.getBelege().filter(x => {
        const vName = (x.verkäufer?.name || x.empfaenger || '').toLowerCase();
        if (s && !x.zweck?.toLowerCase().includes(s) && !vName.includes(s)) return false;
        if (k  && x.kategorie   !== k)  return false;
        if (zw && x.zahlungsweg !== zw) return false;
        if (v  && x.belegDatum  <  v)   return false;
        if (b  && x.belegDatum  >  b)   return false;
        return true;
    }).sort((a,b) => (b.belegDatum||'').localeCompare(a.belegDatum||''));

    const tbl   = document.getElementById('belege-table');
    const foot  = document.getElementById('belege-footer');
    // Stornierte Belege bleiben sichtbar (GoBD), zaehlen aber nicht in die Summen mit.
    const aktiv = res.filter(x=>!x.storniert && EigenbelegStatus.zaehlt(x));   // unbestaetigte zaehlen nicht mit
    const total = aktiv.reduce((a,x)=>a+(x.betragBrutto||0), 0);
    const bar   = aktiv.filter(x=>x.zahlungsweg==='bar').reduce((a,x)=>a+(x.betragBrutto||0), 0);

    if (!res.length) {
        tbl.innerHTML  = '<div style="text-align:center;padding:40px;color:var(--text-muted)">Noch keine Eigenbelege.<br>'
            + '<span style="font-size:12px;">Ein Eigenbeleg ersetzt einen fehlenden Fremdbeleg — z.B. Trinkgeld, Parkgebühr oder ein verlorener Kassenbon.</span><br>'
            + '<button class="btn btn-primary btn-small" data-action="eb-navigate" data-page="neu" style="margin-top:12px;">'
            + '<i class="ti ti-plus"></i> Ersten Eigenbeleg anlegen</button></div>';
        foot.innerHTML = '';
        return;
    }

    tbl.innerHTML = `
        <table>
            <thead><tr>
                <th>Nummer</th><th>Datum</th><th>Verkäufer</th><th>Zweck</th>
                <th>Kategorie</th><th>Zahlungsweg</th><th style="text-align:right">Betrag</th><th>Aktionen</th>
            </tr></thead>
            <tbody>
            ${res.map(x => {
                const kObj = getKat(x.kategorie);
                const zObj = getZw(x.zahlungsweg);
                const vName = x.verkäufer?.name || x.empfaenger || '—';
                const storniert = !!x.storniert;
                return `<tr${storniert ? ' style="opacity:.5"' : ''}>
                    <td><span style="font-family:monospace;font-size:11px;color:var(--accent-light)">${x.id}</span>${storniert ? ' <span class="badge" style="background:#dc262622;color:#dc2626">Storniert</span>' : ''}${!storniert && !EigenbelegStatus.zaehlt(x) ? ' <span class="badge" style="background:#f59e0b22;color:#b45309">Unbestätigt</span>' : ''}</td>
                    <td style="white-space:nowrap">${datum(x.belegDatum)}</td>
                    <td>${esc(vName)}</td>
                    <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(x.zweck||'')}">${esc(x.zweck||'—')}</td>
                    <td><span class="badge" style="background:${kObj.farbe}22;color:${kObj.farbe}">${esc(kObj.name)}</span></td>
                    <td style="white-space:nowrap">${esc(x.zahlungsweg==='sonstiges'?(x.zahlungswegSonstig||'Sonstiges'):zObj.name)}</td>
                    <td style="text-align:right;font-weight:600;white-space:nowrap">${euro(x.betragBrutto)}</td>
                    <td style="white-space:nowrap">
                        <button class="action-btn" data-action="eb-view" data-id="${x.id}"   aria-label="Ansehen" title="Ansehen"><i class="ti ti-eye"></i></button>
                        ${!storniert && !EigenbelegStatus.zaehlt(x) ? `<button class="btn btn-small btn-primary" data-action="eb-confirm-beleg" data-id="${esc(x.id)}" title="Beleg prüfen und bestätigen: erst dann zählt er in EÜR und DATEV">Bestätigen</button>` : ''}
                        ${storniert ? '' : `<button class="action-btn action-btn-accent" data-action="eb-edit" data-id="${x.id}"   aria-label="Bearbeiten" title="Bearbeiten"><i class="ti ti-pencil"></i></button>`}
                        <button class="action-btn" data-action="eb-print" data-id="${x.id}"  aria-label="PDF / Drucken" title="PDF / Drucken"><i class="ti ti-file-download"></i></button>
                        ${storniert ? '' : `<button class="action-btn action-btn-danger" data-action="eb-delete" data-id="${x.id}" aria-label="Löschen" title="Löschen"><i class="ti ti-trash"></i></button>`}
                    </td>
                </tr>`;
            }).join('')}
            </tbody>
        </table>`;

    foot.innerHTML = `<strong>${res.length} Belege</strong> &nbsp;|&nbsp;
        Gesamt: <strong style="color:var(--accent-light)">${euro(total)}</strong> &nbsp;|&nbsp;
        Bar: <strong>${euro(bar)}</strong>`;
}

function resetFilter() {
    ['f-suche','f-kat','f-zw','f-von','f-bis'].forEach(id=>{
        const el=document.getElementById(id); if(el) el.value='';
    });
    applyFilter();
}

// ═══════════════════════════════════════════════════════════════════
// VIEW / EDIT / DELETE / PRINT
// ═══════════════════════════════════════════════════════════════════
function viewBeleg(id) {
    const b = EB.getBelege().find(x=>x.id===id);
    if (!b) return;
    const s    = EB.getEinstellungen();
    const kObj = getKat(b.kategorie);
    const zObj = getZw(b.zahlungsweg);
    const bObj = getBegrName(b.begruendung);
    const vk   = b.verkäufer || {};
    const vName = vk.name || b.empfaenger || '—';
    const vAddr = vk.adresseUnbekannt
        ? 'Adresse: nicht ermittelbar'
        : [vk.strasse, vk.plzOrt, vk.land!=='Deutschland'?vk.land:''].filter(Boolean).join(', ');

    // Waren table
    const waren = b.warenPositionen && b.warenPositionen.length;
    const warenHtml = waren ? `
        <div style="margin-bottom:14px">
            <div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px">Warendetails</div>
            <div style="overflow-x:auto;border:1px solid var(--border);border-radius:var(--radius)">
            <table style="width:100%;border-collapse:collapse;font-size:12px">
                <thead><tr style="background:var(--bg-card)">
                    <th style="padding:6px 10px;text-align:left;border-bottom:1px solid var(--border)">Artikel</th>
                    <th style="padding:6px 10px;text-align:left;border-bottom:1px solid var(--border)">Marke</th>
                    <th style="padding:6px 10px;text-align:left;border-bottom:1px solid var(--border)">Zustand</th>
                    <th style="padding:6px 10px;text-align:right;border-bottom:1px solid var(--border)">Menge</th>
                    <th style="padding:6px 10px;text-align:right;border-bottom:1px solid var(--border)">Einzelpreis</th>
                    <th style="padding:6px 10px;text-align:right;border-bottom:1px solid var(--border)">Gesamt</th>
                </tr></thead>
                <tbody>
                ${b.warenPositionen.map((p,i)=>{
                    const g=(parseFloat(p.menge)||0)*(parseFloat(p.einzelpreis)||0);
                    return `<tr style="${i%2?'background:var(--bg-input)':''}">
                        <td style="padding:6px 10px">${esc(p.artikel)}</td>
                        <td style="padding:6px 10px;color:var(--text-muted)">${esc(p.marke||'—')}</td>
                        <td style="padding:6px 10px;color:var(--text-muted)">${esc(p.zustand||'—')}</td>
                        <td style="padding:6px 10px;text-align:right">${esc(String(p.menge))}</td>
                        <td style="padding:6px 10px;text-align:right">${euro(p.einzelpreis)}</td>
                        <td style="padding:6px 10px;text-align:right;font-weight:600;color:var(--accent-light)">${euro(g)}</td>
                    </tr>`;
                }).join('')}
                </tbody>
            </table>
            </div>
        </div>` : '';

    document.getElementById('modal').innerHTML = `
        <div style="max-width:680px;max-height:88vh;overflow-y:auto;border-radius:var(--radius-lg);overflow:hidden">
            <div style="background:var(--accent);color:#fff;padding:20px 24px;display:flex;justify-content:space-between;align-items:flex-start">
                <div>
                    <div style="font-size:10px;text-transform:uppercase;letter-spacing:1px;opacity:.8">Eigenbeleg</div>
                    <div id="modalTitle" style="font-size:22px;font-weight:700;margin-top:2px">${esc(b.id)}</div>
                    <div style="font-size:12px;opacity:.8;margin-top:4px">${esc(s.firmenname||s.inhaberName||'')}</div>
                </div>
                <div style="text-align:right;font-size:12px;opacity:.9;line-height:1.7">
                    <div>Datum: <strong>${datum(b.belegDatum)}</strong></div>
                    <div>Erstellt: ${datum(b.erstelltAm)}</div>
                </div>
            </div>
            <div style="padding:20px;background:var(--bg-secondary)">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:14px">
                    <div>
                        <div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:3px">Verkäufer</div>
                        <strong>${esc(vName)}</strong>
                        ${vAddr ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px">${esc(vAddr)}</div>` : ''}
                    </div>
                    <div>
                        <div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:3px">Zahlungsdatum</div>
                        <strong>${datum(b.zahlungsDatum)}</strong>
                    </div>
                    <div><div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:3px">Zahlungsweg</div><strong>${b.zahlungsweg==='sonstiges'?esc(b.zahlungswegSonstig):zObj.name}</strong></div>
                    <div><div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:3px">Kategorie</div><span class="badge" style="background:${kObj.farbe}22;color:${kObj.farbe}">${esc(kObj.name)}</span></div>
                </div>
                <div style="background:var(--bg-card);border-radius:var(--radius);padding:12px;margin-bottom:14px">
                    <div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:4px">Betriebliche Veranlassung</div>
                    <strong>${esc(b.zweck)}</strong>
                </div>
                ${warenHtml}
                <div class="eb-betrag-box" style="margin-bottom:14px">
                    <div class="eb-betrag-row"><span>Bruttobetrag</span><span style="font-weight:600">${euro(b.betragBrutto)}</span></div>
                    <div class="eb-betrag-row"><span>MwSt (${b.mwstSatz}%)</span><span>${euro(b.betragMwst)}</span></div>
                    <div class="eb-betrag-row total"><span>Nettobetrag</span><span>${euro(b.betragNetto)}</span></div>
                </div>
                <div style="margin-bottom:14px">
                    <div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:4px">Begründung für fehlenden Originalbeleg</div>
                    <div><strong>${bObj}</strong>${b.begruendungText?': '+esc(b.begruendungText):''}</div>
                    ${b.erlaeuterung?`<div style="margin-top:4px;font-size:12px;color:var(--text-secondary)">${esc(b.erlaeuterung)}</div>`:''}
                </div>
                ${b.foto&&!b.foto.startsWith('data:application')?`
                <div style="margin-bottom:14px">
                    <div style="font-size:10px;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px">Anhang</div>
                    <img src="${b.foto}" alt="Belegfoto" style="max-width:100%;max-height:180px;border-radius:8px;border:1px solid var(--border)">
                </div>`:''}
                <div style="border-top:1px solid var(--border);padding-top:10px;font-size:12px;color:var(--text-muted)">
                    <i class="ti ti-check" style="color:var(--success,#22c55e)"></i> Ausgestellt von: <strong>${esc(b.aussteller||'—')}</strong>
                </div>
                <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px">
                    <button class="btn btn-secondary" data-action="eb-close">Schließen</button>
                    <button class="btn btn-secondary" data-action="eb-close-edit" data-id="${b.id}"><i class="ti ti-pencil"></i> Bearbeiten</button>
                    <button class="btn btn-primary"   data-action="eb-print" data-id="${b.id}"><i class="ti ti-printer"></i> Drucken / PDF</button>
                </div>
            </div>
        </div>`;
    openModal();
}

// GoBD-Sperre wie im Rest der App: Periode (USt-Quartal eingereicht / Jahr abgeschlossen) gesperrt?
function isBelegGesperrt(b) {
    if (!b) return false;
    if (typeof Store === 'undefined' || typeof Store.isPeriodLocked !== 'function') return false;
    return Store.isPeriodLocked(b.belegDatum);
}

function editBeleg(id) {
    const b = EB.getBelege().find(x=>x.id===id);
    if (isBelegGesperrt(b)) {
        toast('Dieser Eigenbeleg liegt in einer GoBD-festgeschriebenen Periode und kann nicht mehr bearbeitet werden. Legen Sie ggf. einen neuen Beleg an.', 'warning');
        return;
    }
    renderNeu(id);
}

// Unbestaetigten (per CSV importierten) Beleg bestaetigen: erst danach zaehlt er in EUER/DATEV/Summen.
// Periodensperre wie bei Bearbeiten; Audit-Eintrag mit altem und neuem Stand.
function bestaetigeBeleg(id) {
    const belege = EB.getBelege();
    const idx = belege.findIndex(x => x.id === id);
    const pruef = EigenbelegStatus.kannBestaetigen(belege[idx], { gesperrt: d => typeof Store !== 'undefined' && Store.isPeriodLocked(d) });
    if (!pruef.ok) { toast(pruef.grund === 'Periode festgeschrieben' ? 'Dieser Eigenbeleg liegt in einer GoBD-festgeschriebenen Periode und kann nicht mehr bestätigt werden.' : pruef.grund + '.', 'warning'); return; }
    if (!confirm(`Eigenbeleg ${id} bestätigen?
Der Beleg zählt danach in EÜR und DATEV-Export. Bitte vorher Betrag, Verkäufer, Zweck und Begründung prüfen.`)) return;
    const old = belege[idx];
    belege[idx] = EigenbelegStatus.bestaetigt(old, new Date().toISOString());
    EB.saveBelege(belege);
    if (typeof Store !== 'undefined') Store._addAuditEntry('bearbeitet', 'eigenbeleg', id, old, belege[idx], 'Eigenbeleg bestätigt');
    toast('Eigenbeleg bestätigt', 'success');
    applyFilter();
}

// CSV-Import (js/import-eigenbelege.js): Belege kommen unbestaetigt an; Nummer ueber EB.genId() wie im Formular.
function csvImportOeffnen() {
    EigenbelegImport.oeffneDialog({
        kategorien: getAllKat(), begruendungen: BEGRUENDUNGEN,
        bestand: () => EB.getBelege(),
        gesperrt: d => typeof Store !== 'undefined' && Store.isPeriodLocked(d),
        // _ebPrefix() liest localStorage, Store.setCompany() setzt Store._companyId: beide muessen dieselbe Firma meinen
        firmaPasst: () => typeof Store === 'undefined' || (Store._companyId || '') === (localStorage.getItem('oyi_active_company') || ''),
        modal: document.getElementById('modal'), openModal, closeModal, toast, nachImport: () => applyFilter(),
        genId: () => EB.genId(), genIds: n => EB.neueIds(n), calcMwst, heute: today, einstellungen: EB.getEinstellungen(),
        getBelege: () => EB.getBelege(), saveBelege: v => EB.saveBelege(v),
        audit: (id, b) => { if (typeof Store !== 'undefined') Store._addAuditEntry('erstellt', 'eigenbeleg', id, null, b, 'Eigenbeleg erstellt (CSV-Import, unbestätigt): ' + id); }
    });
}

// GoBD §146 Abs.4 HGB: kein physisches Löschen mehr — Storno-Flag, Beleg bleibt
// erhalten (Hash-Chain-Audit-Log, wie deleteRechInvoice/stornoExpense in js/store.js).
function deleteBeleg(id) {
    const belege = EB.getBelege();
    const b = belege.find(x=>x.id===id);
    if (!b) return;
    if (isBelegGesperrt(b)) {
        toast('Dieser Eigenbeleg liegt in einer GoBD-festgeschriebenen Periode und kann nicht mehr gelöscht werden (GoBD-Unveränderbarkeit).', 'warning');
        return;
    }
    if (b.storniert) { toast('Eigenbeleg ist bereits storniert.', 'warning'); return; }
    if (!confirm(`Eigenbeleg ${id} stornieren?\nDer Beleg bleibt GoBD-konform erhalten (als storniert markiert) statt gelöscht zu werden.\nDieser Vorgang kann nicht rückgängig gemacht werden.`)) return;
    const old = Object.assign({}, b);
    b.storniert = true;
    b.storniertAm = new Date().toISOString();
    b.stornoGrund = 'Storniert';
    EB.saveBelege(belege);
    if (typeof Store !== 'undefined') Store._addAuditEntry('storniert', 'eigenbeleg', id, old, b, 'Eigenbeleg storniert');
    toast('Eigenbeleg storniert', 'success');
    applyFilter();
}

// Nur für manuelle Altlast-Bereinigung (Konsole/Migration) — NICHT mehr über den
// Lösch-Button erreichbar, da physisches Löschen von Buchungsbelegen GoBD-widrig ist.
// Entfernt einen Eigenbeleg (per id) aus ALLEN firmen-präfixierten Keys + dem
// globalen Alt-Key. Behebt Altlasten, bei denen derselbe Beleg in mehreren
// Unternehmen lag. Gibt die Anzahl bereinigter Keys zurück.
function purgeEigenbelegEverywhere(id) {
    let count = 0;
    const keys = new Set();
    if (typeof Store !== 'undefined') {
        Object.keys(Store._cache).forEach(k => {
            if (k === 'eigenbelege_belege' || k.endsWith('__eigenbelege_belege')) keys.add(k);
        });
    }
    // Altlast: noch nicht migrierte localStorage-Keys (z.B. anderes Gerät, alter Stand) mit erfassen
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k === 'eigenbelege_belege' || k.endsWith('__eigenbelege_belege'))) keys.add(k);
    }
    keys.forEach(k => {
        let arr = [];
        try {
            if (typeof Store !== 'undefined') arr = Store._syncReadRaw(k) || [];   // bereits geparst
            else arr = JSON.parse(localStorage.getItem(k) || '[]');
        } catch(e) { return; }
        if (!Array.isArray(arr)) return;
        const kept = arr.filter(b => b && b.id !== id);
        if (kept.length !== arr.length) {
            const str = JSON.stringify(kept);
            if (typeof Store !== 'undefined') { Store._cache[k] = str; Store._idbPut(k, str); localStorage.removeItem(k); }
            else { try { localStorage.setItem(k, str); } catch(e) {} }
            count++;
        }
    });
    return count;
}

function printBeleg(id) {
    const b = EB.getBelege().find(x=>x.id===id);
    if (!b) return;
    const s    = EB.getEinstellungen();
    const kObj = getKat(b.kategorie);
    const zObj = getZw(b.zahlungsweg);
    const bObj = getBegrName(b.begruendung);
    const vk   = b.verkäufer || {};
    const vName = vk.name || b.empfaenger || '—';

    // Build seller address block
    let vkAdressBlock = `<strong>${esc(vName)}</strong>`;
    if (vk.adresseUnbekannt) {
        vkAdressBlock += `<br><span style="color:#888;font-style:italic">Adresse: nicht ermittelbar</span>`;
    } else {
        if (vk.strasse)  vkAdressBlock += `<br>${esc(vk.strasse)}`;
        if (vk.plzOrt)   vkAdressBlock += `<br>${esc(vk.plzOrt)}`;
        if (vk.land && vk.land !== 'Deutschland') vkAdressBlock += `<br>${esc(vk.land)}`;
    }

    // Build waren table
    const waren = b.warenPositionen && b.warenPositionen.length;
    const warenHtml = waren ? `
        <table class="waren-tbl">
            <thead><tr>
                <th>Pos.</th><th>Artikel</th><th>Marke</th><th>Zustand</th>
                <th style="text-align:right">Menge</th><th style="text-align:right">Einzelpreis</th><th style="text-align:right">Gesamt</th>
            </tr></thead>
            <tbody>
            ${b.warenPositionen.map((p,i)=>{
                const g=(parseFloat(p.menge)||0)*(parseFloat(p.einzelpreis)||0);
                return `<tr>
                    <td>${i+1}</td>
                    <td><strong>${esc(p.artikel||'—')}</strong></td>
                    <td>${esc(p.marke||'—')}</td>
                    <td>${esc(p.zustand||'—')}</td>
                    <td style="text-align:right">${esc(String(p.menge))}</td>
                    <td style="text-align:right">${euro(p.einzelpreis)}</td>
                    <td style="text-align:right;font-weight:600">${euro(g)}</td>
                </tr>`;
            }).join('')}
            </tbody>
        </table>
        <div class="waren-total">
            Gesamtbetrag: <strong>${euro(b.betragBrutto)}</strong>
        </div>` : `<p style="color:#666;font-size:13px">Keine Warendetails erfasst.</p>`;

    const pw = window.open('','_blank','width=820,height=920');
    pw.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${esc(b.id)} – Eigenbeleg</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:Arial,sans-serif;font-size:13px;color:#1a1a1a;padding:24px;max-width:800px;margin:0 auto}
.no-print{margin-bottom:16px;padding:10px 14px;background:#f5f5f5;border-radius:8px;display:flex;align-items:center;gap:10px}
.no-print button{padding:8px 16px;border:none;border-radius:6px;cursor:pointer;font-size:13px}
.btn-print{background:#0f8a64;color:#fff}
.btn-close{background:#e5e5e5;color:#333}

/* Header */
.header{background:#0f8a64;color:#fff;padding:22px 24px;border-radius:8px;display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:22px}
.h-left h2{font-size:10px;text-transform:uppercase;letter-spacing:1px;opacity:.8;margin-bottom:6px}
.h-left h1{font-size:22px;font-weight:700}
.h-left .firm{font-size:12px;opacity:.85;margin-top:6px}
.h-right{text-align:right;font-size:12px;opacity:.9;line-height:1.8}

/* Sections */
.section{margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid #eee}
.section:last-of-type{border-bottom:none}
.section h3{font-size:10px;text-transform:uppercase;color:#666;margin-bottom:8px;letter-spacing:0.5px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.field label{font-size:10px;text-transform:uppercase;color:#666;display:block;margin-bottom:3px}
.field span{font-weight:600;font-size:13px}

/* Seller block */
.seller-block{background:#f3faf6;border-left:4px solid #0f8a64;padding:12px 16px;border-radius:4px}
.seller-block .name{font-size:15px;font-weight:700}
.seller-block .addr{font-size:12px;color:#555;margin-top:4px;line-height:1.6}

/* Waren table */
.waren-tbl{width:100%;border-collapse:collapse;margin-bottom:10px}
.waren-tbl th{background:#e7f4ee;color:#0c6b4e;font-size:10px;text-transform:uppercase;padding:8px 10px;text-align:left;border-bottom:2px solid #0f8a64}
.waren-tbl td{padding:8px 10px;border-bottom:1px solid #f0f0f0;font-size:12px}
.waren-tbl tr:nth-child(even) td{background:#fafafa}
.waren-total{text-align:right;font-size:15px;padding:8px 10px;color:#0f8a64;border-top:2px solid #0f8a64}

/* Betrag box */
.betrag-box{border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin-bottom:16px}
.b-row{display:flex;justify-content:space-between;padding:5px 0;font-size:13px}
.b-row.total{font-weight:700;font-size:17px;border-top:2px solid #0f8a64;margin-top:6px;padding-top:10px;color:#0f8a64}

/* Zweck */
.zweck{background:#f3faf6;border-left:4px solid #0f8a64;padding:12px 16px;border-radius:4px;margin-bottom:16px}
.zweck label{font-size:10px;text-transform:uppercase;color:#666;display:block;margin-bottom:4px}

/* Sig */
.sig-area{margin-top:28px;padding-top:14px;border-top:1px solid #eee}
.sig-line{display:inline-block;width:200px;border-bottom:1px solid #333;margin-top:28px}
.badge{display:inline-block;padding:3px 10px;border-radius:12px;font-size:11px;background:#def0e8;color:#0f8a64;font-weight:600}
.footer{margin-top:20px;font-size:10px;color:#999;text-align:center;border-top:1px solid #eee;padding-top:10px}
@media print{.no-print{display:none!important}}
</style></head><body>

<div class="no-print">
    <strong>Druckvorschau: ${esc(b.id)}</strong>
    <button class="btn-print" id="pwPrintBtn">Drucken / Als PDF speichern</button>
    <button class="btn-close" id="pwCloseBtn">Schließen</button>
</div>

<!-- 1. HEADER -->
<div class="header">
    <div class="h-left">
        <h2>Eigenbeleg (Ersatzbeleg · GoBD)</h2>
        <h1>EIGENBELEG</h1>
        <div class="firm"><strong>Nr.: ${esc(b.id)}</strong></div>
    </div>
    <div class="h-right">
        <div><strong>Belegdatum:</strong> ${datum(b.belegDatum)}</div>
        <div><strong>Erstellt:</strong> ${datum(b.erstelltAm)}</div>
    </div>
</div>

<!-- 2. MEINE DATEN (Aussteller) -->
<div class="section">
    <h3>Aussteller (Meine Daten)</h3>
    <div><strong>${esc(s.firmenname || s.inhaberName || '—')}</strong></div>
    ${s.adresse ? `<div style="font-size:12px;color:#555;margin-top:2px">${esc(s.adresse)}</div>` : ''}
    ${b.aussteller && b.aussteller !== (s.firmenname||s.inhaberName)
        ? `<div style="font-size:12px;color:#555;margin-top:2px">Ausgestellt von: ${esc(b.aussteller)}</div>` : ''}
</div>

<!-- 3. VERKÄUFER -->
<div class="section">
    <h3>Verkäufer / Lieferant</h3>
    <div class="seller-block">
        <div class="name">${esc(vName)}</div>
        <div class="addr">${vk.adresseUnbekannt
            ? '<em style="color:#b45309">Adresse: nicht ermittelbar (§160 AO – Bitte nachträglich ergänzen)</em>'
            : [esc(vk.strasse), esc(vk.plzOrt), vk.land && vk.land!=='Deutschland' ? esc(vk.land) : ''].filter(Boolean).join('<br>') || '<em style="color:#999">Keine Adresse angegeben</em>'
        }</div>
    </div>
</div>

<!-- 4. DATUM / ZAHLUNG -->
<div class="section">
    <h3>Datum &amp; Zahlungsinformation</h3>
    <div class="grid2">
        <div class="field"><label>Belegdatum / Kaufdatum</label><span>${datum(b.belegDatum)}</span></div>
        <div class="field"><label>Zahlungsdatum</label><span>${datum(b.zahlungsDatum)}</span></div>
    </div>
</div>

<!-- 5. WARENTABELLE -->
<div class="section">
    <h3>Warendetails</h3>
    ${warenHtml}
</div>

<!-- 6. GESAMTBETRAG -->
<div class="section">
    <h3>Betrag</h3>
    <div class="betrag-box">
        <div class="b-row"><span>Bruttobetrag</span><span>${euro(b.betragBrutto)}</span></div>
        <div class="b-row"><span>Enthaltene MwSt (${b.mwstSatz}%)</span><span>${euro(b.betragMwst)}</span></div>
        <div class="b-row total"><span>Gesamtbetrag (Brutto)</span><span>${euro(b.betragBrutto)}</span></div>
    </div>
</div>

<!-- 7. ZAHLUNGSART -->
<div class="section">
    <h3>Zahlungsart</h3>
    <p><strong>${b.zahlungsweg==='sonstiges'?esc(b.zahlungswegSonstig||'Sonstiges'):zObj.name}</strong></p>
</div>

<!-- 8. KATEGORIE (EÜR) -->
<div class="section">
    <h3>Kategorie (EÜR-Zuordnung)</h3>
    <span class="badge">${esc(kObj.name)}</span>
    <div style="margin-top:8px">
        <div class="zweck">
            <label>Betriebliche Veranlassung</label>
            <p style="font-weight:600;font-size:14px">${esc(b.zweck||'—')}</p>
        </div>
    </div>
</div>

<!-- 9. BEGRÜNDUNG -->
<div class="section">
    <h3>Begründung für fehlenden Originalbeleg</h3>
    <p style="font-weight:600">${bObj}</p>
    ${b.begruendungText?`<p style="margin-top:4px;color:#555">${esc(b.begruendungText)}</p>`:''}
    ${b.erlaeuterung?`<p style="margin-top:6px;color:#555;font-size:12px">${esc(b.erlaeuterung)}</p>`:''}
</div>

<!-- 10. BESTÄTIGUNG + UNTERSCHRIFT -->
<div class="sig-area">
    <p>Ich bestätige die Richtigkeit und Vollständigkeit dieser Angaben und versichere, dass kein Originalbeleg erhältlich war.</p>
    <div style="display:flex;gap:48px;flex-wrap:wrap;margin-top:6px">
        <div><div class="sig-line"></div><div style="font-size:11px;color:#666;margin-top:4px">Datum, Ort</div></div>
        <div><div class="sig-line"></div><div style="font-size:11px;color:#666;margin-top:4px">Unterschrift: ${esc(b.aussteller||'')}</div></div>
    </div>
</div>

${b.foto&&!b.foto.startsWith('data:application')?`
<div style="margin-top:22px;padding-top:14px;border-top:1px solid #eee">
    <div style="font-size:10px;text-transform:uppercase;color:#666;margin-bottom:8px">Anhang – Foto</div>
    <img src="${b.foto}" alt="Belegfoto" style="max-width:100%;max-height:260px;border-radius:8px;border:1px solid #eee">
</div>`:''}

<div class="footer">Eigenbeleg gemäß GoBD – Aufbewahrungspflicht 8 Jahre (§ 147 AO) | Erstellt: ${datum(b.erstelltAm)} | ${esc(s.firmenname||'')}</div>
</body></html>`);
    pw.document.close();
    // Popup-Buttons ohne Inline-Handler verdrahten (CSP wird an about:blank vererbt)
    pw.document.getElementById('pwPrintBtn').addEventListener('click', function(){ pw.print(); });
    pw.document.getElementById('pwCloseBtn').addEventListener('click', function(){ pw.close(); });
}

// ═══════════════════════════════════════════════════════════════════
// KATEGORIEN
// ═══════════════════════════════════════════════════════════════════
function renderKategorien() {
    const belege = EB.getBelege();
    const alle   = getAllKat();

    document.getElementById('content').innerHTML = `
        <div class="page-header"><h2><i class="ti ti-tag" style="margin-right:6px;opacity:.8"></i>Kategorien</h2></div>

        <div class="card" style="padding:18px;margin-bottom:18px">
            <div class="card-section-title">Neue Kategorie hinzufügen</div>
            <div style="display:flex;gap:12px;align-items:flex-end">
                <div class="form-group" style="margin:0;flex:1">
                    <label class="form-label" for="kat-name">Name</label><input class="form-control" id="kat-name" placeholder="z.B. Werkzeug, Reinigungsmittel …">
                </div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="kat-farbe">Farbe</label><input type="color" id="kat-farbe" value="#0f8a64"
                        style="width:42px;height:38px;border:1px solid var(--border);border-radius:var(--radius-sm);background:none;cursor:pointer;padding:2px">
                </div>
                <button class="btn btn-primary" data-action="eb-add-kategorie"><i class="ti ti-plus"></i> Hinzufügen</button>
            </div>
        </div>

        <div class="card" style="padding:0;overflow:hidden">
            <table>
                <thead><tr>
                    <th>Farbe</th><th>Name</th><th>Typ</th><th>Belege</th><th>Summe</th><th>Aktionen</th>
                </tr></thead>
                <tbody>
                ${alle.map(k=>{
                    const cnt  = belege.filter(b=>b.kategorie===k.id).length;
                    const summ = belege.filter(b=>b.kategorie===k.id).reduce((a,b)=>a+(b.betragBrutto||0),0);
                    return `<tr>
                        <td><div style="width:18px;height:18px;border-radius:4px;background:${k.farbe};display:inline-block"></div></td>
                        <td><strong>${esc(k.name)}</strong></td>
                        <td><span class="badge" style="${k.std?'background:var(--bg-card);color:var(--text-muted)':'background:var(--accent-glow);color:var(--accent-light)'}">${k.std?'Standard':'Eigene'}</span></td>
                        <td>${cnt}</td>
                        <td>${euro(summ)}</td>
                        <td>${!k.std?`<button class="action-btn action-btn-danger" data-action="eb-delete-kategorie" data-id="${k.id}" aria-label="Löschen" title="Löschen"><i class="ti ti-trash"></i></button>`:'—'}</td>
                    </tr>`;
                }).join('')}
                </tbody>
            </table>
        </div>`;
}

function addKategorie() {
    const name = document.getElementById('kat-name')?.value?.trim();
    if (!name) { toast('Bitte einen Namen eingeben','warning'); return; }
    const farbe = document.getElementById('kat-farbe')?.value || '#0f8a64';
    const id    = name.toLowerCase().replace(/[^a-z0-9]/g,'_').slice(0,30);
    if (getAllKat().find(k=>k.id===id)) { toast('Kategorie existiert bereits','warning'); return; }
    EB.saveKategorien([...EB.getKategorien(), {id, name, farbe, std:false}]);
    toast('Kategorie hinzugefügt','success');
    renderKategorien();
}

function deleteKategorie(id) {
    if (!confirm('Kategorie löschen?')) return;
    EB.saveKategorien(EB.getKategorien().filter(k=>k.id!==id));
    toast('Kategorie gelöscht','success');
    renderKategorien();
}

// ═══════════════════════════════════════════════════════════════════
// EINSTELLUNGEN
// ═══════════════════════════════════════════════════════════════════
function renderEinstellungen() {
    const s = EB.getEinstellungen();
    document.getElementById('content').innerHTML = `
        <div class="page-header"><h2><i class="ti ti-settings" style="margin-right:6px;opacity:.8"></i>Einstellungen</h2></div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px">
        <div style="display:flex;flex-direction:column;gap:16px">

            <div class="card" style="padding:18px">
                <div class="card-section-title"><i class="ti ti-building"></i> Firmendaten</div>
                <div class="form-group">
                    <label class="form-label" for="s-firm">Firmenname</label><input class="form-control" id="s-firm" value="${esc(s.firmenname||'')}">
                </div>
                <div class="form-group">
                    <label class="form-label" for="s-name">Name des Inhabers</label><input class="form-control" id="s-name" value="${esc(s.inhaberName||'')}">
                </div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="s-adresse">Adresse (für Beleg-Ausdruck)</label><textarea class="form-control" id="s-adresse" rows="2">${esc(s.adresse||'')}</textarea>
                </div>
            </div>

            <div class="card" style="padding:18px">
                <div class="card-section-title"><i class="ti ti-hash"></i> Belegnummern &amp; MwSt</div>
                <div class="form-group">
                    <label class="form-label" for="s-prefix">Präfix (Standard: EB)</label><input class="form-control" id="s-prefix" value="${esc(s.prefix||'EB')}" style="max-width:120px">
                </div>
                <div class="form-group">
                    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
                        <input type="checkbox" id="s-reset" ${s.jahresReset!==false?'checked':''} style="accent-color:var(--accent)">
                        Nummerierung jährlich zurücksetzen
                    </label>
                </div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="s-mwst">MwSt-Modus</label><select class="form-control" id="s-mwst">
                        <option value="kleinunternehmer" ${s.mwstModus==='kleinunternehmer'?'selected':''}>Kleinunternehmer (§19 UStG) – Standard 0%</option>
                        <option value="regelbesteuerung" ${s.mwstModus==='regelbesteuerung'?'selected':''}>Regelbesteuerung – Standard 19%</option>
                    </select>
                </div>
            </div>

        </div>
        <div style="display:flex;flex-direction:column;gap:16px">

            <div class="card" style="padding:18px">
                <div class="card-section-title"><i class="ti ti-notes"></i> Standard-Erläuterung</div>
                <div class="form-group" style="margin:0">
                    <label class="form-label" for="s-erkl">Wird beim neuen Eigenbeleg vorausgefüllt</label><textarea class="form-control" id="s-erkl" rows="3"
                        placeholder="z.B. Ausgabe im Rahmen des gewerblichen Resellings …">${esc(s.standardErlaeuterung||'')}</textarea>
                </div>
            </div>

            <div class="card" style="padding:18px">
                <div class="card-section-title"><i class="ti ti-database"></i> Backup &amp; Daten</div>
                <div style="display:flex;flex-direction:column;gap:8px">
                    <button class="btn btn-secondary" data-action="eb-export-json"><i class="ti ti-upload"></i> JSON-Backup exportieren</button>
                    <label class="btn btn-secondary" style="cursor:pointer;justify-content:center">
                        <i class="ti ti-download"></i> JSON-Backup importieren
                        <input type="file" accept=".json" style="display:none" data-action="eb-import-json">
                    </label>
                    <div style="border-top:1px solid var(--border);padding-top:8px">
                        <button class="btn" style="background:var(--danger-bg);color:var(--danger);border:1px solid var(--danger)"
                            data-action="eb-alle-loeschen"><i class="ti ti-trash"></i> Alle Eigenbelege löschen</button>
                    </div>
                </div>
            </div>

        </div>
        </div>

        <div style="display:flex;justify-content:flex-end;margin-top:18px">
            <button class="btn btn-primary" data-action="eb-save-einstellungen"><i class="ti ti-device-floppy"></i> Einstellungen speichern</button>
        </div>`;
}

function saveEinstellungen() {
    const s = EB.getEinstellungen();
    s.firmenname          = document.getElementById('s-firm').value;
    s.inhaberName         = document.getElementById('s-name').value;
    s.adresse             = document.getElementById('s-adresse').value;
    s.prefix              = (document.getElementById('s-prefix').value || 'EB').replace(/[^A-Za-z0-9\-]/g,'').slice(0,12) || 'EB';
    s.jahresReset         = document.getElementById('s-reset').checked;
    s.mwstModus           = document.getElementById('s-mwst').value;
    s.standardErlaeuterung= document.getElementById('s-erkl').value;
    EB.saveEinstellungen(s);
    toast('Einstellungen gespeichert','success');
}

// ═══════════════════════════════════════════════════════════════════
// EXPORT / IMPORT
// ═══════════════════════════════════════════════════════════════════
function exportCSV() {
    const belege = EB.getBelege();
    if (!belege.length) { toast('Keine Eigenbelege vorhanden','warning'); return; }
    const hdr = ['ID','Erstellt','Belegdatum','Zahlungsdatum','Zahlungsweg','Verkäufer','Strasse','PLZ/Ort','Zweck','Kategorie','Brutto','MwSt%','Netto','MwSt-Betrag','Begründung','Aussteller'];
    const rows = belege.map(b=>[
        b.id, b.erstelltAm, b.belegDatum, b.zahlungsDatum,
        b.zahlungsweg==='sonstiges'?b.zahlungswegSonstig:getZw(b.zahlungsweg).name,
        `"${b.verkäufer?.name || b.empfaenger||''}"`,
        `"${b.verkäufer?.strasse||''}"`,
        `"${b.verkäufer?.plzOrt||''}"`,
        `"${b.zweck||''}"`,
        getKat(b.kategorie).name,
        b.betragBrutto, b.mwstSatz, b.betragNetto, b.betragMwst,
        getBegrName(b.begruendung), `"${b.aussteller||''}"`
    ]);
    const csv = [hdr.join(';'), ...rows.map(r=>r.join(';'))].join('\n');
    dlBlob(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'}), `eigenbelege_${today()}.csv`);
}

function exportJSON() {
    const data = { exportiert: new Date().toISOString(), belege: EB.getBelege(), kategorien: EB.getKategorien(), einstellungen: EB.getEinstellungen() };
    dlBlob(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}), `eigenbelege_backup_${today()}.json`);
}

// Strikte ID-Whitelist für importierte Datensätze — verhindert, dass eine präparierte
// Backup-Datei über id-Felder HTML/Script in spätere Render-/Druck-Ansichten schleust
// (die IDs werden an mehreren Stellen ungeprüft in Titel/DOM ausgegeben).
const _ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
function _safeImportId(rawId, fallbackPrefix) {
    return (typeof rawId === 'string' && _ID_RE.test(rawId)) ? rawId
        : fallbackPrefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function importJSON(input) {
    const file = input.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
        try {
            const data = JSON.parse(e.target.result);
            if (!data.belege || !Array.isArray(data.belege)) { toast('Ungültiges Backup-Format','danger'); return; }
            if (!confirm(`${data.belege.length} Eigenbelege importieren? Bereits vorhandene werden übersprungen.`)) return;
            const ex = new Set(EB.getBelege().map(b=>b.id));
            // IDs strikt validieren/neu vergeben, statt fremde Werte roh zu übernehmen (Stored-XSS-Schutz)
            const sanitized = data.belege
                .filter(b => b && typeof b === 'object')
                .map(b => ({ ...b, id: _safeImportId(b.id, 'EB') }));
            const neu = sanitized.filter(b=>!ex.has(b.id));
            EB.saveBelege([...EB.getBelege(),...neu]);
            if (data.kategorien?.length) {
                const exk = new Set([...STD_KAT.map(k=>k.id),...EB.getKategorien().map(k=>k.id)]);
                const katSan = data.kategorien
                    .filter(k => k && typeof k === 'object')
                    .map(k => ({ ...k, id: _safeImportId(k.id, 'KAT') }));
                EB.saveKategorien([...EB.getKategorien(),...katSan.filter(k=>!exk.has(k.id))]);
            }
            toast(`${neu.length} neue Belege importiert`,'success');
            navigate('alle');
        } catch(err) { toast('Fehler: '+err.message,'danger'); }
    };
    reader.readAsText(file);
}

// GoBD: "Alle löschen" vernichtet keine Buchungsbelege mehr und setzt den Belegnummer-
// Zähler NICHT mehr zurück (kompletter Bruch der lückenlosen Nummernfolge war der
// schärfste Einzelfund im Audit) — stattdessen Massenstorno mit einem Audit-Eintrag.
function alleLoeschen() {
    if (!confirm('ALLE offenen Eigenbelege stornieren?\nBereits stornierte und GoBD-gesperrte Belege bleiben unberührt.')) return;
    if (!confirm('Wirklich? Diese Aktion kann nicht rückgängig gemacht werden!')) return;
    const alle = EB.getBelege();
    const jetzt = new Date().toISOString();
    let n = 0;
    alle.forEach(b => {
        if (!isBelegGesperrt(b) && !b.storniert) {
            b.storniert = true;
            b.storniertAm = jetzt;
            b.stornoGrund = 'Massenstorno';
            n++;
        }
    });
    EB.saveBelege(alle);
    if (n > 0 && typeof Store !== 'undefined') {
        Store._addAuditEntry('storniert', 'eigenbeleg', 'massenstorno', null, { anzahl: n },
            `Massenstorno: ${n} Eigenbelege storniert`);
    }
    toast(n > 0 ? `${n} Eigenbelege storniert` : 'Keine offenen Eigenbelege zum Stornieren', 'success');
    navigate('alle');
}

function dlBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'),{href:url,download:name});
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
}

// ═══════════════════════════════════════════════════════════════════
// MODAL
// ═══════════════════════════════════════════════════════════════════
function openModal() {
    document.getElementById('modalOverlay').classList.add('active');
    const modal = document.getElementById('modal');
    const focusable = modal.querySelector('button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])');
    if (focusable) focusable.focus();
}
function closeModal() { document.getElementById('modalOverlay').classList.remove('active'); }
document.getElementById('modalOverlay').addEventListener('click', e => { if(e.target===e.currentTarget) closeModal(); });

// Fokus-Trap (Tab bleibt im Modal) + ESC schließt (WCAG 2.4.3/2.1.2)
document.addEventListener('keydown', e => {
    const overlay = document.getElementById('modalOverlay');
    const modalOpen = overlay && overlay.classList.contains('active');
    if (!modalOpen) return;
    const modal = document.getElementById('modal');
    if (e.key === 'Tab') {
        const focusables = modal.querySelectorAll('button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])');
        if (!focusables.length) return;
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    } else if (e.key === 'Escape') {
        closeModal();
    }
});

// ═══════════════════════════════════════════════════════════════════
// NAVIGATION
// ═══════════════════════════════════════════════════════════════════
const PAGES = { dashboard:renderDashboard, neu:renderNeu, alle:renderAlle, kategorien:renderKategorien, einstellungen:renderEinstellungen, vorlagen:renderProdukte };

// ── Unsaved-Changes-Tracking (Muster aus js/app.js) ────────────────────────
// Die Haupt-App warnt vor dem Seitenwechsel mit ungespeicherten Eingaben, die Sub-Apps
// taten es bis 2026-08-11 nicht — ein Fehlklick auf die Sub-Nav loeschte den halb
// erfassten Beleg. Nur INPUT/TEXTAREA zaehlen, SELECTs sind ueberwiegend Filter.
let _ebFormDirty = false;
let _ebCurrentPage = 'dashboard';

function ebMarkClean() { _ebFormDirty = false; }

function _ebBindDirtyTracking() {
    const content = document.getElementById('content');
    if (!content || content.dataset.dirtyBound) return;
    content.dataset.dirtyBound = '1';
    const mark = e => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) _ebFormDirty = true;
    };
    content.addEventListener('input', mark);
    content.addEventListener('change', mark);
}

function navigate(page) {
    if (_ebFormDirty && page !== _ebCurrentPage) {
        if (!confirm('Du hast ungespeicherte Eingaben. Seite trotzdem verlassen?')) return;
    }
    _ebFormDirty = false;
    _ebCurrentPage = page;
    document.querySelectorAll('.sidebar-link[data-page]').forEach(el =>
        el.classList.toggle('active', el.dataset.page === page));
    // Eingebettet: Active-State der 2. Sub-Nav-Zeile (#rechSubnav)
    document.querySelectorAll('#rechSubnav [data-eb-page]').forEach(el =>
        el.classList.toggle('active', el.getAttribute('data-eb-page') === page));
    (PAGES[page] || renderDashboard)();
    _ebBindDirtyTracking();
    _ebFormDirty = false;   // frisch gerendertes Formular ist noch sauber
}

document.querySelectorAll('.sidebar-link[data-page]').forEach(el =>
    el.addEventListener('click', () => navigate(el.dataset.page)));

// ═══════════════════════════════════════════════════════════════════
// EINGEBETTET: 2. Sub-Nav-Zeile (#rechSubnav) statt eigener Sidebar
// ═══════════════════════════════════════════════════════════════════
var EB_NAV = [
    { page:'dashboard',     icon:'ti-layout-dashboard', label:'Dashboard' },
    { page:'neu',           icon:'ti-plus',             label:'Neuer Beleg' },
    { page:'alle',          icon:'ti-folder',           label:'Alle Belege' },
    { page:'kategorien',    icon:'ti-tag',              label:'Kategorien' },
    { page:'vorlagen',      icon:'ti-package',          label:'Vorlagen' },
    { page:'einstellungen', icon:'ti-settings',         label:'Einstellungen' },
];
function renderEbSubnav() {
    var el = document.getElementById('rechSubnav');
    if (!el) return;
    el.innerHTML = '<div class="module-subnav-inner">' +
        '<div class="module-subnav-title"><i class="ti ti-receipt"></i> Eigenbelege</div>' +
        '<div class="module-subnav-tabs">' +
        EB_NAV.map(function (p) {
            return '<button class="msub-tab' + (p.page === 'dashboard' ? ' active' : '') + '" type="button" ' +
                'data-eb-page="' + p.page + '" data-action="eb-navigate" data-page="' + p.page + '">' +
                '<i class="ti ' + p.icon + '"></i><span>' + p.label + '</span></button>';
        }).join('') +
        '</div></div>';
}
// Store auf die aktive Firma stellen (eingebettet und Standalone), sonst pruefen
// Periodensperre und Audit gegen die leere Firma und der CSV-Import verweigert.
function _ebSetStoreCompany() {
    if (typeof CompanyManager !== 'undefined' && typeof Store !== 'undefined' && Store.setCompany) {
        var id = CompanyManager.getActiveId();
        if (id) Store.setCompany(id);
    }
}
async function ebMount() {
    _ebSetStoreCompany();
    await _ebEnsureStoreReady();   // eingebettet meist schon bereit (Host-App), Guard ist idempotent
    renderEbSubnav();
    navigate('dashboard');
}
window.EBApp = { mount: ebMount, navigate: navigate };

// ═══════════════════════════════════════════════════════════════════
// INIT — Standalone-Seite auto-booten; eingebettet (app.html hat
// #moduleSubnav) NICHT, dann ruft die Haupt-App EBApp.mount().
// ═══════════════════════════════════════════════════════════════════
if (!document.getElementById('moduleSubnav')) {
    async function _ebStandaloneBoot() {
        _ebSetStoreCompany();
        await _ebEnsureStoreReady();
        navigate('dashboard');

        // Sidebar collapse (nur Standalone)
        (function() {
            const collapseBtn = document.getElementById('sidebarCollapseBtn');
            const sidebar = document.getElementById('sidebar');
            if (collapseBtn && sidebar) {
                if (localStorage.getItem('eb_sidebar_collapsed') === '1') {
                    sidebar.classList.add('collapsed');
                    collapseBtn.textContent = '›';
                    collapseBtn.title = 'Sidebar aufklappen';
                }
                collapseBtn.addEventListener('click', () => {
                    const isCollapsed = sidebar.classList.toggle('collapsed');
                    collapseBtn.textContent = isCollapsed ? '›' : '‹';
                    collapseBtn.title = isCollapsed ? 'Sidebar aufklappen' : 'Sidebar einklappen';
                    localStorage.setItem('eb_sidebar_collapsed', isCollapsed ? '1' : '0');
                });
            }
        })();
    }

    // Whop-Gate: erst nach gültiger Membership booten (standalone-Seite hatte bisher keinen Check)
    if (typeof AuthUI !== 'undefined' && AuthUI.boot) {
        window.App = window.App || {};
        App._continueAfterAuth = _ebStandaloneBoot;
        AuthUI.boot();
    } else {
        // Fail-Closed statt Fail-Open: AuthUI-Script konnte nicht laden (Netzwerk/CDN-Fehler)
        // -> NICHT ungeprüft booten (Fund 21, Vollaudit 2026-07-23), sondern Fehler anzeigen.
        document.body.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;text-align:center;padding:40px;font-family:sans-serif;">' +
            '<h2>Anmeldung konnte nicht geladen werden</h2>' +
            '<p style="color:#888;max-width:420px;">Ein Skript zur Zugriffsprüfung ist nicht geladen. Bitte Seite neu laden oder Internetverbindung prüfen.</p>' +
            '<button onclick="location.reload()" style="margin-top:20px;padding:10px 20px;border-radius:8px;border:none;background:#4f46e5;color:#fff;cursor:pointer;">Seite neu laden</button>' +
            '</div>';
    }
}

// ── Delegierte Handler: data-action="eb-*" statt Inline-Attribute (CSP) ──
// Dokument-weit registriert, überlebt innerHTML-Rerenders; Namespace eb-
// kollidiert nicht mit rech-*-Listenern (beide Module laufen in app.html).
document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el || String(el.dataset.action).indexOf('eb-') !== 0) return;
    var d = el.dataset;
    // Steuerberater-Nur-Lese-Modus. Dieser Router laeuft bewusst am zentralen Chokepoint in
    // js/actions.js vorbei (eigener Namespace, s. Kopfkommentar dort) — und damit lief bis
    // 2026-09-05 auch die Schreibsperre daran vorbei: eb-delete, eb-edit, eb-save-einstellungen
    // und eb-alle-loeschen waren in der Mandantenansicht ungeprueft (01-AUFGABEN.md 1.7).
    // Dieselbe Entscheidungsfunktion wie im zentralen Router, damit es nur EINE Liste gibt.
    if (typeof window.StbShare !== 'undefined' && StbShare.blocks && StbShare.blocks(d.action)) {
        e.preventDefault();
        if (typeof Utils !== 'undefined' && Utils.showToast) {
            Utils.showToast('Nur-Lese-Ansicht — Änderungen sind hier deaktiviert.', 'warning');
        }
        return;
    }
    switch (d.action) {
        case 'eb-navigate':           navigate(d.page); break;
        case 'eb-view':               viewBeleg(d.id); break;
        case 'eb-edit':               editBeleg(d.id); break;
        case 'eb-print':              printBeleg(d.id); break;
        case 'eb-delete':             deleteBeleg(d.id); break;
        case 'eb-confirm-beleg':      bestaetigeBeleg(d.id); break;
        case 'eb-import-csv':         csvImportOeffnen(); break;
        case 'eb-close':              closeModal(); break;
        case 'eb-close-edit':         closeModal(); editBeleg(d.id); break;
        case 'eb-select-lager':       selectLagerArtikel(Number(d.idx), d.id); closeModal(); break;
        case 'eb-apply-vorlage':      applyProduktVorlage(EB.getProdukte()[Number(d.idx)]); break;
        case 'eb-clear-lager':        clearLagerLink(Number(d.idx)); break;
        case 'eb-show-lager':         showLagerAuswahl(Number(d.idx)); break;
        case 'eb-remove-pos':         removeWarenPos(Number(d.idx)); break;
        case 'eb-add-pos':            addWarenPos(); break;
        case 'eb-ocr-start':          ocrStarten(); break;
        case 'eb-ocr-uebernehmen':    ocrUebernehmen(d.ziel, d.wert); break;
        case 'eb-edit-produkt':       editProdukt(Number(d.idx)); break;
        case 'eb-delete-produkt':     deleteProdukt(Number(d.idx)); break;
        case 'eb-produkt-form':       showProduktForm(); break;
        case 'eb-save-produkt':       saveProdukt(d.idx === 'null' || d.idx === '' ? null : Number(d.idx)); break;
        case 'eb-export-csv':         exportCSV(); break;
        case 'eb-export-json':        exportJSON(); break;
        case 'eb-reset-filter':       resetFilter(); break;
        case 'eb-add-kategorie':      addKategorie(); break;
        case 'eb-delete-kategorie':   deleteKategorie(d.id); break;
        case 'eb-alle-loeschen':      alleLoeschen(); break;
        case 'eb-save-einstellungen': saveEinstellungen(); break;
    }
});
document.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.matches && f.matches('form[data-action="eb-save-beleg"]')) {
        saveBeleg(e, f.dataset.editId || '');
    }
});
function _ebInputDispatch(e) {
    var a = e.target && e.target.dataset ? e.target.dataset.action : '';
    if (a === 'eb-recalc') recalcBetrag();
    // Freitext-Suche (f-suche) löst nicht mehr live bei jedem Tastendruck aus (Klick-Suche,
    // s. keydown-Handler unten) — Dropdowns/Datumsfelder mit eb-filter bleiben live.
    else if (a === 'eb-filter' && e.target.id !== 'f-suche') applyFilter();
}
document.addEventListener('input', _ebInputDispatch);
document.addEventListener('keydown', function (e) {
    if (e.target && e.target.id === 'f-suche') {
        if (e.key === 'Enter') applyFilter();
        else if (e.key === 'Escape') { e.target.value = ''; applyFilter(); }
    }
});
document.addEventListener('change', function (e) {
    _ebInputDispatch(e);
    var el = e.target;
    if (el.matches && el.matches('input[data-action="eb-import-json"]')) importJSON(el);
    if (el.matches && el.matches('input[data-action="eb-ocr-file"]')) ocrDateiGewaehlt(el);
});
