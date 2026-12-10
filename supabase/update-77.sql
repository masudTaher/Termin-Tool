-- Update 77 (R146): Fotografierte Unterlagen der Dolmetscher (Arztbericht, Rezept, Überweisung … – alles außer dem
--   geschriebenen Dolmetscherbericht) gehen direkt ins Archiv: Stand „geprüft“ ab dem Hochladen, ohne Bestätigung im Büro.
--   • Trigger beim Einfügen: Dolmetscher + Art ≠ Dolmetscherbericht → status 'geprüft', checked_by 'automatisch (App)'.
--   • Neu scannen (eigene Unterlage im Zeitfenster) bleibt ebenfalls „geprüft“ – nur ein geänderter Dolmetscherbericht wird wieder 'neu'.
--   • Löschen der eigenen Unterlage: wie bisher nur im Zeitfenster (14 Tage) – jetzt auch, wenn sie schon „geprüft“ ist (nicht bei Berichten).
-- Braucht Update 61. Kann beliebig oft ausgeführt werden.

create or replace function public.tt_document_auto_archive() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or public.tt_is_staff() then return new; end if;
  if coalesce(new.kind, '') <> 'Dolmetscherbericht' and coalesce(new.status, 'neu') = 'neu' then
    new.status := 'geprüft';
    new.checked_at := now();
    new.checked_by := 'automatisch (App)';
  end if;
  return new;
end;
$$;
drop trigger if exists tt_document_auto_archive on public.tt_documents;
create trigger tt_document_auto_archive before insert on public.tt_documents for each row execute function public.tt_document_auto_archive();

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
    if coalesce(new.kind, '') = 'Dolmetscherbericht' then
      new.status := 'neu';
      new.checked_at := null;
      new.checked_by := '';
    else
      -- R146: Fotografierte Unterlagen bleiben im Archiv – auch neu gescannt.
      new.status := 'geprüft';
      new.checked_at := now();
      new.checked_by := 'automatisch (App, neu gescannt)';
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
drop trigger if exists tt_document_own_edit on public.tt_documents;
create trigger tt_document_own_edit before update on public.tt_documents for each row execute function public.tt_document_own_edit();

-- Einfügen: der Trigger setzt fotografierte Unterlagen auf „geprüft“ – die Regel muss das zulassen.
drop policy if exists tt_documents_insert on public.tt_documents;
create policy tt_documents_insert on public.tt_documents for insert to authenticated
  with check (public.tt_is_member() and uploader_id = (select auth.uid()) and status in ('neu', 'geprüft'));

-- Eigene fotografierte Unterlage im Zeitfenster löschen – auch wenn sie schon „geprüft“ (automatisch archiviert) ist.
drop policy if exists tt_documents_delete_own on public.tt_documents;
create policy tt_documents_delete_own on public.tt_documents for delete to authenticated
  using (public.tt_is_member() and uploader_id = (select auth.uid())
         and (status = 'neu' or (kind <> 'Dolmetscherbericht' and status = 'geprüft' and public.tt_document_editable(created_at, edit_allowed_until))));

comment on function public.tt_document_auto_archive() is 'Update 77: fotografierte Unterlagen der Dolmetscher gehen direkt ins Archiv (geprüft)';
