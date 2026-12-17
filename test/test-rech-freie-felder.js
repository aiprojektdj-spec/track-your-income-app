// Server-Sperre: Felder, die die App an gestellten Rechnungen setzt, muessen in rech_freie_felder() stehen:
//   node test/test-rech-freie-felder.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const dir = path.join(__dirname, '..', 'supabase', 'migrations');
let felder = null;
fs.readdirSync(dir).sort().forEach(f => {
    const m = /function rech_freie_felder\(\)[\s\S]*?array\[([\s\S]*?)\]/.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (m) felder = m[1].match(/'[^']+'/g).map(s => s.slice(1, -1));
});
const quelle = ['js/bank-import.js', 'rechnungen/js/rechnung-teilen.js']
    .map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
const gesetzt = new Set([...quelle.matchAll(/\binv\.([A-Za-z_]+)\s*=(?!=)/g)].map(m => m[1]));
assert.ok(gesetzt.has('bezahltDurch'), 'Suchmuster findet die Zuweisungen nicht');
gesetzt.forEach(n => assert.ok(felder.includes(n), 'Server lehnt Feld ab: ' + n));
console.log('ok: ' + [...gesetzt].join(', '));
