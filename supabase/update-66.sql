-- Update 66 (R110): Belegblätter – alle Parkbelege eines Monats auf weißem Papier, einmal gescannt.
--   • Neue Tabelle tt_receipt_sheets: je gescannte Seite eine Zeile (Person, Monat, Seite, Datei im Bucket „schaeden“).
--     Das ist das Original für die Buchhaltung – das Büro druckt die Seiten zusammen mit dem Übersichtsblatt aus.
--   • tt_receipts bekommt sheet_id (auf welchem Blatt der Beleg klebt) und sheet_pos (Reihenfolge auf dem Blatt),
--     und die Quelle 'belegblatt'. Jeder erkannte Beleg bleibt eine eigene Zeile in tt_receipts (Prüfen, Abrechnung wie bisher).
--   • Dolmetscher: eigene Blätter sehen, hochladen und löschen, solange noch kein Beleg daraus geprüft ist. Büro: alles.
-- Braucht Update 5 und 41. Kann beliebig oft ausgeführt werden.

create table if not exists public.tt_receipt_sheets (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.tt_profiles (id) on delete set null,
  person_name text not null default '',
  month text not null,                                          -- 'JJJJ-MM'
  page integer not null default 1,
  file_path text not null default '',                           -- PDF (eine Seite) im Bucket „schaeden“
  receipts_count integer not null default 0,
  note text not null default '',
  printed_at timestamptz,
  printed_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists tt_receipt_sheets_month_idx on public.tt_receipt_sheets (month, profile_id);

alter table public.tt_receipt_sheets enable row level security;
revoke all on public.tt_receipt_sheets from anon;
grant select, insert, update, delete on public.tt_receipt_sheets to authenticated;

drop policy if exists tt_receipt_sheets_select_own on public.tt_receipt_sheets;
create policy tt_receipt_sheets_select_own on public.tt_receipt_sheets for select to authenticated
  using (public.tt_is_member() and profile_id = (select auth.uid()));
drop policy if exists tt_receipt_sheets_insert_own on public.tt_receipt_sheets;
create policy tt_receipt_sheets_insert_own on public.tt_receipt_sheets for insert to authenticated
  with check (public.tt_is_member() and profile_id = (select auth.uid()));
-- Löschen nur, solange keiner der Belege auf dem Blatt schon geprüft ist.
drop policy if exists tt_receipt_sheets_delete_own on public.tt_receipt_sheets;
create policy tt_receipt_sheets_delete_own on public.tt_receipt_sheets for delete to authenticated
  using (public.tt_is_member() and profile_id = (select auth.uid())
         and not exists (select 1 from public.tt_receipts r where r.sheet_id = tt_receipt_sheets.id and r.status <> 'eingereicht'));
drop policy if exists tt_receipt_sheets_staff on public.tt_receipt_sheets;
create policy tt_receipt_sheets_staff on public.tt_receipt_sheets for all to authenticated
  using (public.tt_is_staff()) with check (public.tt_is_staff());

alter table public.tt_receipts add column if not exists sheet_id uuid references public.tt_receipt_sheets (id) on delete set null;
alter table public.tt_receipts add column if not exists sheet_pos integer not null default 0;
create index if not exists tt_receipts_sheet_idx on public.tt_receipts (sheet_id);

alter table public.tt_receipts drop constraint if exists tt_receipts_source_check;
alter table public.tt_receipts add constraint tt_receipts_source_check
  check (source in ('portal', 'manuell', 'import', 'belegblatt', 'büro'));

-- Dolmetscher dürfen Belege mit Quelle 'portal' (einzeln) oder 'belegblatt' (vom Blatt) einreichen.
drop policy if exists tt_receipts_insert_own on public.tt_receipts;
create policy tt_receipts_insert_own on public.tt_receipts for insert to authenticated
  with check (public.tt_is_member() and profile_id = (select auth.uid()) and status = 'eingereicht' and source in ('portal', 'belegblatt'));

-- „Gedruckt“ für Blätter: dieselbe Funktion wie für Belege (Update 41), nur für die Blatt-Tabelle.
create or replace function public.tt_receipt_sheets_printed(p_ids uuid[], p_done boolean default true) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_count integer;
begin
  if not (public.tt_is_member() or public.tt_is_staff()) then raise exception 'Nicht berechtigt.'; end if;
  select coalesce(full_name, '') into v_name from public.tt_profiles where id = (select auth.uid());
  update public.tt_receipt_sheets
     set printed_at = case when p_done then coalesce(printed_at, now()) else null end,
         printed_by = case when p_done then coalesce(nullif(printed_by, ''), v_name) else '' end
   where id = any(p_ids) and (public.tt_is_staff() or profile_id = (select auth.uid()));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.tt_receipt_sheets_printed(uuid[], boolean) from public, anon;
grant execute on function public.tt_receipt_sheets_printed(uuid[], boolean) to authenticated;

comment on table public.tt_receipt_sheets is 'Update 66: Belegblätter – gescannte Seiten mit aufgeklebten Parkbelegen (Original für die Buchhaltung)';
