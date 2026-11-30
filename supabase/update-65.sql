-- Update 65 (R108): Telefonliste auf der Berichte-Anzeige (arzt.html) – für Ärztinnen, Ärzte und die PR.
--   Alle freigeschalteten Dolmetscherinnen und Dolmetscher mit Handynummer, dazu Einsatzleitung und Sekretariat,
--   damit vom Bildschirm aus direkt angerufen werden kann. Nur Name, Nummer, Rolle, Anstellung – keine E-Mail, nichts weiter.
--   Ärzte und PR sind keine „Mitglieder“ (tt_is_member) und dürfen tt_profiles sonst nicht lesen; deshalb eine eigene Funktion.
-- Braucht Update 51 (tt_is_doctor). Kann beliebig oft ausgeführt werden.

create or replace function public.tt_phonebook()
returns table (id uuid, full_name text, phone text, role text, employment text, gender text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, coalesce(p.phone, ''), p.role, coalesce(p.employment, ''), coalesce(p.gender, '')
    from public.tt_profiles p
   where (public.tt_is_doctor() or public.tt_is_staff())
     and p.active
     and p.role in ('dolmetscher', 'admin', 'sekretariat')
   order by p.full_name;
$$;
revoke execute on function public.tt_phonebook() from public, anon;
grant execute on function public.tt_phonebook() to authenticated;

comment on function public.tt_phonebook() is 'Update 65: Telefonliste (Dolmetscher, Einsatzleitung, Sekretariat) für Ärzte, PR und Büro – Name, Nummer, Rolle, Anstellung';
