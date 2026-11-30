-- Update 68 (R111): Ärztinnen, Ärzte und Praxisteams beantragen ihren Zugang selbst (arzt.html → „Zugang beantragen“).
--   Das neue Konto entsteht gleich mit der Rolle 'arzt' – ohne Freischaltung. Die Einsatzleitung schaltet unter „Team“ frei.
--   Dazu zwei Spalten im Profil: Funktion (Ärztin/Arzt, Sekretariat, Pflege …) und Praxis/Abteilung.
-- Braucht Update 15 und 34. Kann beliebig oft ausgeführt werden.

alter table public.tt_profiles add column if not exists job_title text not null default '';
alter table public.tt_profiles add column if not exists practice text not null default '';

create or replace function public.tt_handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  first_user boolean;
  v_employment text := coalesce(new.raw_user_meta_data ->> 'employment', 'temporär');
  v_gender text := coalesce(new.raw_user_meta_data ->> 'gender', '');
  v_requested text := coalesce(new.raw_user_meta_data ->> 'requested_role', '');
  v_role text;
begin
  if v_employment not in ('fest', 'temporär') then
    v_employment := 'temporär';
  end if;
  if v_gender not in ('weiblich', 'männlich') then
    v_gender := '';
  end if;
  select not exists (select 1 from public.tt_profiles) into first_user;
  -- Nur 'arzt' darf man sich selbst wünschen (lesender Zugang, erst nach Freischaltung). Alles andere bleibt Dolmetscher.
  v_role := case when first_user then 'admin' when v_requested = 'arzt' then 'arzt' else 'dolmetscher' end;
  insert into public.tt_profiles (id, full_name, phone, role, active, employment, gender, approved_at, job_title, practice)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.raw_user_meta_data ->> 'phone', ''),
    v_role,
    first_user,
    v_employment,
    v_gender,
    case when first_user then now() end,
    left(coalesce(new.raw_user_meta_data ->> 'job_title', ''), 80),
    left(coalesce(new.raw_user_meta_data ->> 'practice', ''), 120)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

comment on column public.tt_profiles.job_title is 'Update 68: Funktion (Ärztin/Arzt, Sekretariat, Pflege …) – aus „Zugang beantragen“';
comment on column public.tt_profiles.practice is 'Update 68: Praxis / Abteilung – aus „Zugang beantragen“';
