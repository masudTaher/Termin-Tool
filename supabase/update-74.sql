-- Update 74 (R129): Folgetermin aus dem Dolmetscherbericht – wird automatisch als „Neuer Termin“ gemeldet.
--   • tt_new_appointments.report_id: der Bericht, aus dem der Termin stammt. Ändert der Dolmetscher den Folgetermin im Bericht,
--     wird derselbe Eintrag angepasst (solange er „neu“ ist; ist er schon eingetragen, geht es als Korrektur ans Büro).
-- Braucht Update 18. Kann beliebig oft ausgeführt werden.

alter table public.tt_new_appointments add column if not exists report_id uuid references public.tt_documents (id) on delete set null;
create index if not exists tt_new_appointments_report_idx on public.tt_new_appointments (report_id);
comment on column public.tt_new_appointments.report_id is 'Update 74: Folgetermin aus diesem Dolmetscherbericht';
