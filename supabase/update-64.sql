-- Update 64 (Hotfix zu Update 63): Dolmetscher konnten keine Unterlagen mehr senden („nicht berechtigt“).
-- Grund: Die Einfüge-Regel tt_documents_insert (Update 10) verlangt status = 'neu'. Der neue Auslöser tt_document_auto_check
-- setzt Dolmetscherberichte aber schon vor der Prüfung der Regel auf 'geprüft' – die Regel lehnte die Zeile dann ab.
-- Jetzt erlaubt die Regel beides: 'neu' (alle Unterlagen) oder 'geprüft' + checked_by 'automatisch' (Dolmetscherbericht).
-- Kann beliebig oft ausgeführt werden.

drop policy if exists tt_documents_insert on public.tt_documents;
create policy tt_documents_insert on public.tt_documents for insert to authenticated
  with check (
    public.tt_is_member() and uploader_id = (select auth.uid())
    and (status = 'neu' or (kind = 'Dolmetscherbericht' and status = 'geprüft' and checked_by = 'automatisch'))
  );

notify pgrst, 'reload schema';
