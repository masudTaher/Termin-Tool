-- Update 63 (R103):
--   • Dolmetscherberichte müssen nicht mehr geprüft werden: Sie landen beim Senden direkt als „geprüft“ in der Patientenakte
--     (checked_by = 'automatisch'). Auch eine Korrektur des Dolmetschers innerhalb der 14 Tage setzt den Bericht nicht mehr auf „neu“.
--     Arztberichte, Rezepte, Überweisungen usw. kommen weiter als „neu“ ins Büro.
--   • tt_feedback: „Problem melden“ aus der Dolmetscher-App – welche Funktion, was passiert ist, dazu technische Angaben
--     (Seite, Version, Browser). Das Büro sieht die Meldungen unter Verwaltung › Technik, setzt „in Arbeit“ / „erledigt“ und
--     kann eine Antwort schreiben; der Dolmetscher sieht den Stand in seinem Konto.
-- Kann beliebig oft ausgeführt werden.

-- ---------- Dolmetscherberichte direkt ins Archiv ----------
create or replace function public.tt_document_auto_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'Dolmetscherbericht' and coalesce(new.status, 'neu') = 'neu' then
    new.status := 'geprüft';
    new.checked_at := now();
    new.checked_by := 'automatisch';
  end if;
  return new;
end;
$$;
drop trigger if exists tt_document_auto_check on public.tt_documents;
create trigger tt_document_auto_check before insert on public.tt_documents for each row execute function public.tt_document_auto_check();

-- Schon gesendete, noch ungeprüfte Dolmetscherberichte: einmalig ins Archiv.
update public.tt_documents set status = 'geprüft', checked_at = now(), checked_by = 'automatisch'
 where kind = 'Dolmetscherbericht' and status = 'neu';

-- Eigene Korrektur (Update 61): ein Dolmetscherbericht bleibt „geprüft“, alles andere wird wieder „neu“.
create or replace function public.tt_document_own_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_request_at timestamptz := new.edit_requested_at;
  v_request_note text := left(coalesce(new.edit_request_note, ''), 500);
  v_content_changed boolean;
begin
  if (select auth.uid()) is null or public.tt_is_staff() then
    return new;
  end if;
  if old.uploader_id <> (select auth.uid()) then
    raise exception 'Das ist nicht deine Unterlage.';
  end if;
  if not public.tt_document_editable(old.created_at, old.edit_allowed_until) then
    new := old;
    if v_request_at is distinct from old.edit_requested_at or v_request_note is distinct from old.edit_request_note then
      new.edit_requested_at := coalesce(v_request_at, now());
      new.edit_request_note := v_request_note;
      new.edit_decision := '';
      new.edit_decided_at := null;
      new.edit_decided_by := '';
    end if;
    return new;
  end if;
  new.uploader_id := old.uploader_id;
  new.uploader_name := old.uploader_name;
  new.created_at := old.created_at;
  new.edit_allowed_until := old.edit_allowed_until;
  new.edit_allowed_by := old.edit_allowed_by;
  new.edit_decision := old.edit_decision;
  new.edit_decided_at := old.edit_decided_at;
  new.edit_decided_by := old.edit_decided_by;
  if new.edit_requested_at is distinct from old.edit_requested_at then new.edit_requested_at := old.edit_requested_at; end if;
  new.edit_request_note := old.edit_request_note;
  v_content_changed := old.body is distinct from new.body or old.file_path is distinct from new.file_path or old.kind is distinct from new.kind
    or old.note is distinct from new.note or old.date is distinct from new.date or old.doctor is distinct from new.doctor
    or coalesce(old.companion_name, '') is distinct from coalesce(new.companion_name, '') or old.pages is distinct from new.pages;
  if v_content_changed then
    new.edited_at := now();
    if new.kind = 'Dolmetscherbericht' then
      -- Update 63: Berichte der Dolmetscher werden nicht geprüft – sie bleiben im Archiv, nur „geändert am“ kommt dazu.
      new.status := 'geprüft';
      new.checked_at := coalesce(old.checked_at, now());
      new.checked_by := coalesce(nullif(old.checked_by, ''), 'automatisch');
    else
      new.status := 'neu';
      new.checked_at := null;
      new.checked_by := '';
    end if;
    if old.file_path is distinct from new.file_path and old.file_path is not null and new.original_path is null then
      new.original_path := old.file_path;
    end if;
  else
    new.status := old.status;
    new.checked_at := old.checked_at;
    new.checked_by := old.checked_by;
  end if;
  return new;
end;
$$;

-- ---------- Problem melden ----------
create table if not exists public.tt_feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  profile_id uuid not null references public.tt_profiles (id) on delete cascade,
  profile_name text not null default '',
  area text not null default 'Sonstiges',          -- welche Funktion: Start, Aufträge, Unterlagen/Scan, Bericht, Arbeitstage, Abrechnung, Belege, Nachrichten, Fahrzeug, Anmeldung, Sonstiges
  text text not null,                              -- was ist passiert
  expected text not null default '',               -- was hätte passieren sollen
  context jsonb not null default '{}'::jsonb,      -- Seite, Version, Browser, Sprache, letzte Fehlermeldung (keine Patientendaten)
  status text not null default 'offen' check (status in ('offen', 'in Arbeit', 'erledigt')),
  office_note text not null default '',            -- Antwort des Büros (sieht der Dolmetscher)
  handled_by text not null default '',
  handled_at timestamptz,
  seen_at timestamptz
);
create index if not exists tt_feedback_status_idx on public.tt_feedback (status, created_at desc);
alter table public.tt_feedback enable row level security;
revoke all on public.tt_feedback from anon, authenticated;
grant select, insert on public.tt_feedback to authenticated;
grant update on public.tt_feedback to authenticated;

drop policy if exists tt_feedback_select on public.tt_feedback;
create policy tt_feedback_select on public.tt_feedback for select to authenticated
  using (public.tt_is_staff() or profile_id = (select auth.uid()));
drop policy if exists tt_feedback_insert on public.tt_feedback;
create policy tt_feedback_insert on public.tt_feedback for insert to authenticated
  with check (public.tt_is_member() and profile_id = (select auth.uid()));
drop policy if exists tt_feedback_update on public.tt_feedback;
create policy tt_feedback_update on public.tt_feedback for update to authenticated
  using (public.tt_is_staff()) with check (public.tt_is_staff());

-- Eingaben begrenzen; Name aus dem Konto.
create or replace function public.tt_feedback_insert_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.text := left(btrim(coalesce(new.text, '')), 2000);
  if new.text = '' then
    raise exception 'Bitte kurz beschreiben, was passiert ist.';
  end if;
  new.expected := left(btrim(coalesce(new.expected, '')), 1000);
  new.area := left(coalesce(nullif(btrim(new.area), ''), 'Sonstiges'), 40);
  new.status := 'offen';
  new.office_note := '';
  new.handled_by := '';
  new.handled_at := null;
  new.seen_at := null;
  select coalesce(nullif(full_name, ''), 'Dolmetscher') into new.profile_name from public.tt_profiles where id = new.profile_id;
  return new;
end;
$$;
drop trigger if exists tt_feedback_insert_guard on public.tt_feedback;
create trigger tt_feedback_insert_guard before insert on public.tt_feedback for each row execute function public.tt_feedback_insert_guard();

-- Live-Meldung ins Büro (Update 62)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tt_feedback') then
    alter publication supabase_realtime add table public.tt_feedback;
  end if;
end $$;

notify pgrst, 'reload schema';
