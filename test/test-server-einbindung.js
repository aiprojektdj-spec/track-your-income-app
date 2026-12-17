// Jede Seite mit Store braucht den Server-Spiegel:  node test/test-server-einbindung.js
// Ohne server-store.js laufen die Schreibhaken in js/store.js still ins Leere (E4: lager/).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const lies = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

for (const f of ['lager/index.html', 'rechnungen/index.html', 'eigenbelege/index.html', 'js/app-loader.js']) {
    const t = lies(f);
    const abbild = t.indexOf('js/server-abbild.js'), store = t.indexOf('js/server-store.js');
    assert(abbild !== -1 && store > abbild, f + ': server-abbild.js, danach server-store.js fehlt');
}

// ServerStore._neuZeichnen ruft App.navigate(App.currentPage) – im Lager darf das nicht wegnavigieren
const shim = /const App = \{[\s\S]*?\n    _modalFocusables/.exec(lies('lager/page.js'))[0]
    .replace(/_modalFocusables$/, '};');
let gezeichnet = 0, buchungen = 0;
const ctx = vm.createContext({
    window: { location: { href: 'start' } },
    renderPage: () => { gezeichnet++; },
    LagerPage: { _currentTab: 'lager', renderBuchungen: () => { buchungen++; } }
});
vm.runInContext(shim + '\nthis.App = App;', ctx);
ctx.App.navigate(ctx.App.currentPage);
assert.strictEqual(ctx.window.location.href, 'start', 'Neuzeichnen darf die Lager-Seite nicht verlassen');
assert.deepStrictEqual([gezeichnet, buchungen], [1, 0]);
ctx.LagerPage._currentTab = 'buchungen';
ctx.App.navigate('lager');
assert.deepStrictEqual([gezeichnet, buchungen], [2, 1]);
ctx.App.navigate('dashboard');
assert.strictEqual(ctx.window.location.href, '../app.html?page=dashboard');

console.log('OK');
