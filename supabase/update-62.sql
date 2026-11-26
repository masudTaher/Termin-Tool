-- Update 62 (R102): Mitteilungen sofort statt im 30-Sekunden-Takt.
-- Die Datenbank meldet neue Zeilen live an die geöffneten Seiten (Supabase Realtime, „postgres_changes“). Die App zeigt dann
-- sofort die Karte von der Seite: neue Nachricht (mit Name und Text), neuer Auftrag, neue Unterlage, neuer Termin, neuer Schaden.
-- Die Zeilenregeln (RLS) gelten dabei weiter – jeder sieht live nur, was er auch sonst lesen darf.
-- Ohne dieses Update läuft alles wie bisher (Takt alle 30 bzw. 45 Sekunden).
-- Kann beliebig oft ausgeführt werden.

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['tt_chat', 'tt_assignments', 'tt_documents', 'tt_new_appointments', 'tt_damages', 'tt_alerts', 'tt_doctor_questions'] loop
    if to_regclass('public.' || t) is not null
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Damit Live-Meldungen mit Filter (z. B. thread_id = eigenes Konto) auch die alten Werte kennen: volle Zeilenkennung.
alter table public.tt_chat replica identity full;
alter table public.tt_assignments replica identity full;
