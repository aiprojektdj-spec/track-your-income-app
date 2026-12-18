// Verkaufsimport Eingang: statische Pruefung der Migration (Plan Task 2).
// Die RPC sync_verkauf_eingang_speichern liegt in SQL. Ein Node-Nachbau waere nur ein Vertrag ueber
// eine JS-Kopie und wuerde die SQL nicht pruefen. Deshalb liest dieser Test den Migrationstext
// und prueft die Punkte, auf die es ankommt: Doppelversand ohne zweite Zeile, Statusschutz,
// Primaerschluessel, RLS-Rechte. Fehlschlag beendet den Lauf mit Exit-Code 1.
'use strict';

const fs = require('fs');
const path = require('path');

let pass = 0, total = 0, fail = 0;
function check(name, cond) {
    total++;
    if (cond) { pass++; console.log('✓ ' + name); }
    else { fail++; console.error('✗ FAIL ' + name); }
}

const migDir = path.join(__dirname, '..', 'supabase', 'migrations');
const datei = fs.readdirSync(migDir).find(f => /^\d{14}_verkauf_eingang\.sql$/.test(f));
check('Migration <ts>_verkauf_eingang.sql vorhanden', !!datei);
const sql = datei ? fs.readFileSync(path.join(migDir, datei), 'utf8') : '';
const low = sql.toLowerCase().replace(/\s+/g, ' ');

// Zeitstempel groesser als 20261202000001
const ts = datei ? datei.slice(0, 14) : '';
check('Zeitstempel > 20261202000001', ts > '20261202000001');

// Tabellen und Spalten
check('Tabelle verkauf_verbindungen angelegt (if not exists)',
    /create table if not exists verkauf_verbindungen\b/.test(low));
check('Tabelle verkauf_eingang angelegt (if not exists)',
    /create table if not exists verkauf_eingang\b/.test(low));
check('verkauf_verbindungen.code_hash unique', /code_hash text not null unique|code_hash text unique|code_hash text not null\s+unique/.test(low));
check('verkauf_verbindungen.quelle check extension/crosso',
    /quelle text[^,]*check \(quelle in \('extension', 'crosso'\)\)/.test(low));
check('verkauf_verbindungen.widerrufen_am und zuletzt_genutzt_am vorhanden',
    /widerrufen_am timestamptz/.test(low) && /zuletzt_genutzt_am timestamptz/.test(low));
check('verkauf_eingang.status check neu/geladen/verarbeitet/pruefen mit default neu',
    /status text not null default 'neu' check \(status in \('neu', 'geladen', 'verarbeitet', 'pruefen'\)\)/.test(low));
check('verkauf_eingang Primaerschluessel (user_id, plattform, art, externe_id)',
    /primary key \(user_id, plattform, art, externe_id\)/.test(low));
check('verkauf_eingang.empfangen_am default now()', /empfangen_am timestamptz[^,]*default now\(\)/.test(low));

// Upsert-Semantik: Doppelversand fuegt keine Zeile ein, bestehende Zeile (auch Status) bleibt
const speichern = low.match(/create or replace function sync_verkauf_eingang_speichern[\s\S]*?\$\$ ?;?\s*$/m);
check('RPC sync_verkauf_eingang_speichern definiert', /create or replace function sync_verkauf_eingang_speichern\(\s*p_user_id uuid, p_datensaetze jsonb\s*\)/.test(low));
check('speichern: returns integer', /sync_verkauf_eingang_speichern\([^)]*\)\s*returns integer/.test(low));
check('speichern: on conflict (Primaerschluessel) do nothing',
    /on conflict \(user_id, plattform, art, externe_id\) do nothing/.test(low));
check('speichern: kein do update (Status darf nicht zurueckgesetzt werden)', !/on conflict[^;]*do update/.test(low));
check('speichern: zaehlt eingefuegte Zeilen (get diagnostics ... row_count)', /get diagnostics n = row_count/.test(low));
check('speichern: security invoker mit fester search_path',
    /sync_verkauf_eingang_speichern[\s\S]*?security invoker set search_path = public, pg_temp/.test(low));
check('speichern: neue Zeilen starten mit Status neu', /'neu', now\(\)/.test(low));

// Lesefunktion fuer die Vorschau
check('RPC sync_verkauf_eingang_laden definiert', /create or replace function sync_verkauf_eingang_laden\(\s*p_user_id uuid\s*\)/.test(low));
check('laden: liefert Zeilen mit status neu', /sync_verkauf_eingang_laden[\s\S]*?where user_id = p_user_id and status = 'neu'/.test(low));
check('laden: security invoker mit fester search_path',
    /sync_verkauf_eingang_laden[\s\S]*?security invoker set search_path = public, pg_temp/.test(low));

// RLS und Rechte (Muster 20261022000001_shopify.sql)
check('RLS auf verkauf_verbindungen aktiviert', /alter table verkauf_verbindungen enable row level security/.test(low));
check('RLS auf verkauf_eingang aktiviert', /alter table verkauf_eingang enable row level security/.test(low));
check('revoke all auf beide Tabellen von public, anon, authenticated',
    /revoke all on (table )?verkauf_verbindungen, verkauf_eingang from public, anon, authenticated/.test(low) ||
    (/revoke all on (table )?verkauf_verbindungen from public, anon, authenticated/.test(low) &&
     /revoke all on (table )?verkauf_eingang from public, anon, authenticated/.test(low)));
check('grant an service_role auf Tabellen',
    /grant select, insert, update, delete on (table )?verkauf_verbindungen, verkauf_eingang to service_role/.test(low) ||
    (/grant select, insert, update, delete on (table )?verkauf_verbindungen to service_role/.test(low) &&
     /grant select, insert, update, delete on (table )?verkauf_eingang to service_role/.test(low)));
check('grant execute speichern nur an service_role',
    /grant execute on function sync_verkauf_eingang_speichern\(uuid, jsonb\) to service_role/.test(low));
check('grant execute laden nur an service_role',
    /grant execute on function sync_verkauf_eingang_laden\(uuid\) to service_role/.test(low));
check('revoke execute speichern von public, anon, authenticated',
    /revoke all on function sync_verkauf_eingang_speichern\(uuid, jsonb\) from public, anon, authenticated/.test(low));
check('revoke execute laden von public, anon, authenticated',
    /revoke all on function sync_verkauf_eingang_laden\(uuid\) from public, anon, authenticated/.test(low));
check('keine Policy fuer anon/authenticated', !/create policy/.test(low));

console.log('');
console.log(`${pass}/${total} Pruefungen bestanden` + (fail ? `, ${fail} fehlgeschlagen` : ''));
process.exit(fail ? 1 : 0);
