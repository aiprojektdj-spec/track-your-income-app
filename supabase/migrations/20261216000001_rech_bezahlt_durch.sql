-- Stackr — bezahltDurch an gesperrten Rechnungen erlauben
-- Der Bankimport markiert automatisch bezahlte Rechnungen mit bezahltDurch = 'bank-auto'.
-- Das ist ein Zahlungsvermerk, kein Rechnungsinhalt. Ohne diesen Eintrag lehnt records_gobd_sperre
-- die ganze Aenderung bei versendeten Rechnungen ab (SR001): Die Rechnung bleibt offen,
-- die Einnahme ist aber schon gebucht (Livetest 2026-12-16).
-- Wiederholbar. Fassung sonst wie 20261201000001_r7_rechnungen.sql.
create or replace function rech_freie_felder()
returns text[] language sql immutable set search_path = public, pg_temp as $$
    select array['status', 'versendet', 'versandDatum', 'bezahltAm', 'bezahltDurch', 'verkaufsplattform',
                 'teilzahlungen', 'mahnungen',
                 'storniertAm', 'stornoGrund', 'stornoRechnungId', 'stornoModell', 'statusVorStorno',
                 '_storniert', '_convertedToInvoiceId',
                 'updatedAt', '_dev', '_checksum']
$$;
