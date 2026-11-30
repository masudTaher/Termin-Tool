-- Update 67 (R112): Bericht ohne Auftrag in der App + Notfall.
--   Ein Dolmetscher kann einen Bericht auch zu einem Termin schreiben, der nicht in der App stand („Termin nicht dabei“),
--   und ihn als Notfall mit Uhrzeiten vermerken – der ganze Einsatz zählt dann (Festangestellte: Überstunden, Temporäre:
--   gemeldeter Arbeitstag; das Büro bestätigt wie gewohnt). Der Vermerk steht am Bericht in drei Spalten.
-- Kann beliebig oft ausgeführt werden.

alter table public.tt_documents add column if not exists emergency boolean not null default false;
alter table public.tt_documents add column if not exists emergency_from text not null default '';
alter table public.tt_documents add column if not exists emergency_to text not null default '';
create index if not exists tt_documents_emergency_idx on public.tt_documents (emergency) where emergency;

comment on column public.tt_documents.emergency is 'Update 67: Notfall-Einsatz (Termin ohne Auftrag), Uhrzeiten in emergency_from / emergency_to';
