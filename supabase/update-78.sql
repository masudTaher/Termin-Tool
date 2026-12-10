-- Update 78 (R147): Tankkarte dauerhaft bei einer Person („fest“) – keine Rückgabe-Erinnerung, zählt nicht in der Tankkarten-Glocke.
--   • tt_fuel_cards.permanent (Standard: nein). Setzt der Admin in Fahrzeugakte → Tankkarten.
-- Braucht Update 10. Kann beliebig oft ausgeführt werden.
alter table public.tt_fuel_cards add column if not exists permanent boolean not null default false;
comment on column public.tt_fuel_cards.permanent is 'Update 78: Karte bleibt dauerhaft bei der Person – keine Erinnerung, nicht in der Glocke';
