-- Update 76 (R138): Das Büro kann einen Prüfschritt für eine Person selbst bestätigen – wenn sie nicht reagiert oder das
--   Büro ihre Tage ohnehin selbst eingetragen hat. So geht es ohne die Bestätigung der Person weiter (Endliste, Abschluss).
--   • tt_month_checks: days_confirmed_by / receipts_done_by = Name der Büro-Person, wenn das Büro bestätigt hat ('' = selbst).
--   • tt_month_step_office(p_month, p_profile_id, p_step): 'tage' | 'belege' (Belege liegen vor) | 'keine_belege' | 'alles'
--     ('alles' = Tage + Parkbelege; Belege vorhanden → 'belege', sonst 'keine_belege'). Nur Einsatzleitung/Sekretariat.
-- Braucht Update 75. Kann beliebig oft ausgeführt werden.

alter table public.tt_month_checks add column if not exists days_confirmed_by text not null default '';
alter table public.tt_month_checks add column if not exists receipts_done_by text not null default '';

create or replace function public.tt_month_step_office(p_month text, p_profile_id uuid, p_step text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_office text;
  v_name text;
  v_row public.tt_month_checks;
  v_receipts integer;
  v_open integer;
  v_step text := p_step;
begin
  if not public.tt_is_staff() then raise exception 'Nur die Einsatzleitung oder das Sekretariat kann für andere bestätigen.'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception 'Unbekannter Monat.'; end if;
  if p_step not in ('tage', 'belege', 'keine_belege', 'alles') then raise exception 'Unbekannter Schritt.'; end if;
  select coalesce(full_name, '') into v_office from public.tt_profiles where id = v_me;
  select coalesce(full_name, '') into v_name from public.tt_profiles where id = p_profile_id;
  if v_name is null then raise exception 'Diese Person gibt es nicht.'; end if;
  insert into public.tt_month_checks (month, profile_id, person_name) values (p_month, p_profile_id, v_name)
  on conflict (month, profile_id) do nothing;
  select * into v_row from public.tt_month_checks where month = p_month and profile_id = p_profile_id for update;
  if v_row.status in ('erledigt', 'nächster_monat') then raise exception 'Dieser Monat ist für % schon abgeschlossen.', v_name; end if;
  select count(*) into v_receipts from public.tt_receipts r where r.profile_id = p_profile_id and r.status <> 'abgelehnt' and to_char(r.date, 'YYYY-MM') = p_month;
  if v_step = 'alles' then
    if v_row.days_confirmed_at is null then v_row.days_confirmed_at := now(); v_row.days_confirmed_by := v_office; end if;
    v_step := case when v_receipts > 0 then 'belege' else 'keine_belege' end;
    if v_row.receipts_done_at is not null then v_step := 'nichts'; end if;
  end if;
  if v_step = 'tage' then
    v_row.days_confirmed_at := now(); v_row.days_confirmed_by := v_office;
  elsif v_step = 'belege' then
    v_row.receipts_done_at := now(); v_row.receipts_done_by := v_office; v_row.no_receipts := false;
  elsif v_step = 'keine_belege' then
    v_row.receipts_done_at := now(); v_row.receipts_done_by := v_office; v_row.no_receipts := true;
  end if;
  select count(*) into v_open from jsonb_array_elements(coalesce(v_row.feedback, '[]'::jsonb)) f where coalesce((f ->> 'done')::boolean, false) = false;
  if v_row.days_confirmed_at is not null and v_row.receipts_done_at is not null then
    v_row.status := case when v_open > 0 then 'rückmeldung' else 'bestätigt' end;
    v_row.confirmed_at := coalesce(v_row.confirmed_at, now());
  end if;
  update public.tt_month_checks set days_confirmed_at = v_row.days_confirmed_at, days_confirmed_by = v_row.days_confirmed_by,
         receipts_done_at = v_row.receipts_done_at, receipts_done_by = v_row.receipts_done_by, no_receipts = v_row.no_receipts,
         status = v_row.status, confirmed_at = v_row.confirmed_at, updated_at = now()
   where id = v_row.id returning * into v_row;
  return to_jsonb(v_row) - 'id';
end;
$$;
revoke execute on function public.tt_month_step_office(text, uuid, text) from public, anon;
grant execute on function public.tt_month_step_office(text, uuid, text) to authenticated;

-- Bestätigt die Person einen Schritt selbst, gilt wieder sie als Urheber.
create or replace function public.tt_month_step(p_month text, p_step text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text;
  v_today date := (now() at time zone 'Europe/Berlin')::date;
  v_last date;
  v_sent timestamptz;
  v_row public.tt_month_checks;
  v_receipts integer;
  v_open integer;
begin
  if not public.tt_is_member() then raise exception 'Dein Konto ist nicht freigeschaltet.'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception 'Unbekannter Monat.'; end if;
  if p_step not in ('tage', 'belege', 'keine_belege', 'belege_zurueck') then raise exception 'Unbekannter Schritt.'; end if;
  v_last := (date_trunc('month', to_date(p_month || '-01', 'YYYY-MM-DD')) + interval '1 month - 1 day')::date;
  select coalesce(days_sent_at, reminder_sent_at) into v_sent from public.tt_payroll_months where month = p_month;
  if v_today < v_last and v_sent is null then raise exception 'Die Prüfung für % geht erst ab dem letzten Tag des Monats.', p_month; end if;
  select coalesce(full_name, '') into v_name from public.tt_profiles where id = v_me;
  insert into public.tt_month_checks (month, profile_id, person_name) values (p_month, v_me, v_name)
  on conflict (month, profile_id) do nothing;
  select * into v_row from public.tt_month_checks where month = p_month and profile_id = v_me for update;
  if v_row.status in ('erledigt', 'nächster_monat') then raise exception 'Das Büro hat diesen Monat schon abgeschlossen.'; end if;
  if p_step = 'tage' then
    v_row.days_confirmed_at := now(); v_row.days_confirmed_by := '';
  elsif p_step = 'belege' then
    select count(*) into v_receipts from public.tt_receipts r where r.profile_id = v_me and r.status <> 'abgelehnt' and to_char(r.date, 'YYYY-MM') = p_month;
    if v_receipts = 0 then raise exception 'Es sind noch keine Belege für diesen Monat da. Bitte zuerst das Belegblatt scannen – oder „Keine Parkbelege“ wählen.'; end if;
    v_row.receipts_done_at := now(); v_row.receipts_done_by := ''; v_row.no_receipts := false;
  elsif p_step = 'keine_belege' then
    v_row.receipts_done_at := now(); v_row.receipts_done_by := ''; v_row.no_receipts := true;
  else
    v_row.receipts_done_at := null; v_row.receipts_done_by := ''; v_row.no_receipts := false;
  end if;
  select count(*) into v_open from jsonb_array_elements(coalesce(v_row.feedback, '[]'::jsonb)) f where coalesce((f ->> 'done')::boolean, false) = false;
  if v_row.days_confirmed_at is not null and v_row.receipts_done_at is not null then
    v_row.status := case when v_open > 0 then 'rückmeldung' else 'bestätigt' end;
    v_row.confirmed_at := coalesce(v_row.confirmed_at, now());
  elsif v_row.status in ('bestätigt', 'rückmeldung') then
    v_row.status := 'offen'; v_row.confirmed_at := null;
  end if;
  update public.tt_month_checks set days_confirmed_at = v_row.days_confirmed_at, days_confirmed_by = v_row.days_confirmed_by,
         receipts_done_at = v_row.receipts_done_at, receipts_done_by = v_row.receipts_done_by, no_receipts = v_row.no_receipts,
         status = v_row.status, confirmed_at = v_row.confirmed_at, person_name = v_name, updated_at = now()
   where id = v_row.id returning * into v_row;
  return to_jsonb(v_row) - 'id';
end;
$$;
revoke execute on function public.tt_month_step(text, text) from public, anon;
grant execute on function public.tt_month_step(text, text) to authenticated;

comment on function public.tt_month_step_office(text, uuid, text) is 'Update 76: Büro bestätigt einen Prüfschritt für eine Person – tage / belege / keine_belege / alles';
