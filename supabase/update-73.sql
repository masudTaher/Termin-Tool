-- Update 73 (R125): Abrechnung Heidelberg – nur Parkbelege – und Belegblätter, die das Büro für eine Person hochlädt.
--   • tt_receipts.station / tt_receipt_sheets.station: 'Bonn' (Standard) oder 'Heidelberg'. Die Bonner Monatsabrechnung
--     zeigt nur Bonner Belege; die Heidelberger Kollegen (ohne Konto) laufen auf der eigenen Seite „Abrechnung Heidelberg“.
--   • tt_station_people: Namensliste der Dolmetscher eines Standorts ohne Konto (Heidelberg). Nur Einsatzleitung/Sekretariat.
--   • tt_receipts.source darf 'büro' sein (gab es seit Update 66) – das Büro lädt Belegblätter für eine Person hoch,
--     die KI liest Name und Belege (Server-Funktion tt-push, Aufgabe receiptSheet).
-- Braucht Update 66. Kann beliebig oft ausgeführt werden.

alter table public.tt_receipts add column if not exists station text not null default 'Bonn';
alter table public.tt_receipt_sheets add column if not exists station text not null default 'Bonn';
create index if not exists tt_receipts_station_idx on public.tt_receipts (station, date);
create index if not exists tt_receipt_sheets_station_idx on public.tt_receipt_sheets (station, month);
comment on column public.tt_receipts.station is 'Update 73: Bonn (Standard) oder Heidelberg – Heidelberger Belege laufen auf der eigenen Abrechnungsseite';

create table if not exists public.tt_station_people (
  id uuid primary key default gen_random_uuid(),
  station text not null default 'Heidelberg',
  full_name text not null,
  active boolean not null default true,
  note text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists tt_station_people_station_idx on public.tt_station_people (station, active, full_name);

alter table public.tt_station_people enable row level security;
revoke all on public.tt_station_people from anon;
grant select, insert, update, delete on public.tt_station_people to authenticated;
drop policy if exists tt_station_people_staff on public.tt_station_people;
create policy tt_station_people_staff on public.tt_station_people for all to authenticated
  using (public.tt_is_staff()) with check (public.tt_is_staff());

comment on table public.tt_station_people is 'Update 73: Dolmetscher eines Standorts ohne Konto (Heidelberg) – für die Parkbelege-Abrechnung';
