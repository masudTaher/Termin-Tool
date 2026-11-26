-- Update 61 (R101): Dolmetscher sehen alle ihre Berichte und Unterlagen und dürfen sie nachträglich bearbeiten –
-- Bericht korrigieren, Unterlage neu scannen, Hinweis ändern. Zwei Wochen lang frei (ab dem Hochladen); was älter ist,
-- nur nach Freigabe durch die Einsatzleitung oder das Sekretariat („Korrektur anfragen“ → „Erlauben“ im Büro).
--   • tt_documents: edit_requested_at / edit_request_note (die Anfrage), edit_decision ('' | erlaubt | abgelehnt), edit_decided_at,
--     edit_allowed_until / edit_allowed_by (die Freigabe, 48 Stunden), original_path (Datei vor dem Neu-Scan – wie Update 51/54)
--   • Regel tt_documents_update_own: der Hochladende darf seine Zeile ändern; was er ändern darf, entscheidet der Auslöser
--     tt_document_own_edit: innerhalb von 14 Tagen oder mit gültiger Freigabe alles Inhaltliche (Text, Datei, Art, Hinweis,
--     Begleitperson) – danach nur noch die Anfrage. Jede inhaltliche Änderung setzt die Unterlage wieder auf „neu“.
--   • tt_document_edit_decide(p_id, p_allow, p_hours): Einsatzleitung/Sekretariat erlaubt (48 h) oder lehnt ab.
-- Kann beliebig oft ausgeführt werden.

alter table public.tt_documents add column if not exists edit_requested_at timestamptz;
alter table public.tt_documents add column if not exists edit_request_note text not null default '';
alter table public.tt_documents add column if not exists edit_decision text not null default '';
alter table public.tt_documents drop constraint if exists tt_documents_edit_decision_check;
alter table public.tt_documents add constraint tt_documents_edit_decision_check check (edit_decision in ('', 'erlaubt', 'abgelehnt'));
alter table public.tt_documents add column if not exists edit_decided_at timestamptz;
alter table public.tt_documents add column if not exists edit_decided_by text not null default '';
alter table public.tt_documents add column if not exists edit_allowed_until timestamptz;
alter table public.tt_documents add column if not exists edit_allowed_by text not null default '';
alter table public.tt_documents add column if not exists original_path text;
alter table public.tt_documents add column if not exists edited_at timestamptz;

comment on column public.tt_documents.edit_requested_at is 'Update 61: Dolmetscher bittet um Freigabe zum Bearbeiten (älter als 14 Tage)';
comment on column public.tt_documents.edit_allowed_until is 'Update 61: bis dahin darf der Hochladende die Unterlage wieder bearbeiten';

-- Darf der Hochladende die Zeile gerade inhaltlich ändern?
create or replace function public.tt_document_editable(p_created timestamptz, p_allowed_until timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select p_created > now() - interval '14 days' or coalesce(p_allowed_until, '-infinity'::timestamptz) > now();
$$;

drop policy if exists tt_documents_update_own on public.tt_documents;
create policy tt_documents_update_own on public.tt_documents for update to authenticated
  using (public.tt_is_member() and uploader_id = (select auth.uid()))
  with check (uploader_id = (select auth.uid()));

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
  -- Außerhalb des Zeitfensters bleibt alles, wie es ist – bis auf die Anfrage.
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
  -- Im Zeitfenster: Inhalt frei, aber Herkunft und Freigabe bleiben unantastbar.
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
    new.status := 'neu';
    new.checked_at := null;
    new.checked_by := '';
    new.edited_at := now();
    -- Die bisherige Datei bleibt als Original erhalten (einmal – das erste Original).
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

-- Freigabe durch Einsatzleitung oder Sekretariat.
create or replace function public.tt_document_edit_decide(p_id uuid, p_allow boolean, p_hours integer default 48) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me text;
  v_doc public.tt_documents;
begin
  if not public.tt_is_staff() then
    raise exception 'Das darf nur die Einsatzleitung oder das Sekretariat.';
  end if;
  select coalesce(nullif(full_name, ''), 'Einsatzleitung') into v_me from public.tt_profiles where id = (select auth.uid());
  update public.tt_documents
     set edit_decision = case when p_allow then 'erlaubt' else 'abgelehnt' end,
         edit_decided_at = now(), edit_decided_by = v_me,
         edit_allowed_until = case when p_allow then now() + make_interval(hours => greatest(1, least(coalesce(p_hours, 48), 24 * 14))) else null end,
         edit_allowed_by = case when p_allow then v_me else '' end
   where id = p_id
   returning * into v_doc;
  if v_doc.id is null then
    raise exception 'Diese Unterlage gibt es nicht (mehr).';
  end if;
  return jsonb_build_object('id', v_doc.id, 'uploader_id', v_doc.uploader_id, 'allowed_until', v_doc.edit_allowed_until, 'decision', v_doc.edit_decision, 'kind', v_doc.kind, 'patient_name', v_doc.patient_name, 'date', v_doc.date);
end;
$$;
revoke execute on function public.tt_document_edit_decide(uuid, boolean, integer) from public, anon;
grant execute on function public.tt_document_edit_decide(uuid, boolean, integer) to authenticated;

-- Dateien: Der Hochladende darf in seinen Ordner auch später noch hochladen (gilt schon über dokumente_insert – Ordner = eigene id).

notify pgrst, 'reload schema';
