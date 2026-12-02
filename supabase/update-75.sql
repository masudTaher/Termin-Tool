-- Update 75 (R133): Monatsprüfung in zwei Schritten – zuerst die Arbeitstage, dann die Parkbelege.
--   Büro: Schritt 5 „Überprüfung“ – 1) Tage-Prüfung an die Dolmetscher senden, 2) danach die Parkbelege-Prüfung senden;
--   wer schon fertig ist, bekommt nichts mehr. Dolmetscher: Schritt für Schritt im Portal – 1 Tage bestätigen (geht schon
--   am letzten Tag des Monats), 2 Belegblatt scannen oder „Keine Parkbelege“, 3 fertig. Beides erledigt = Monat bestätigt.
--   • tt_month_checks: days_confirmed_at, receipts_done_at, no_receipts.
--   • tt_payroll_months: days_sent_at/by, receipts_sent_at/by (reminder_sent_at bleibt = Prüfung gestartet).
--   • tt_month_step(p_month, p_step): 'tage' | 'belege' | 'keine_belege' | 'belege_zurueck'.
--   • tt_month_check_state liefert die neuen Felder mit.
-- Braucht Update 69. Kann beliebig oft ausgeführt werden.

alter table public.tt_month_checks add column if not exists days_confirmed_at timestamptz;
alter table public.tt_month_checks add column if not exists receipts_done_at timestamptz;
alter table public.tt_month_checks add column if not exists no_receipts boolean not null default false;
alter table public.tt_payroll_months add column if not exists days_sent_at timestamptz;
alter table public.tt_payroll_months add column if not exists days_sent_by text not null default '';
alter table public.tt_payroll_months add column if not exists receipts_sent_at timestamptz;
alter table public.tt_payroll_months add column if not exists receipts_sent_by text not null default '';

-- Portal: eigener Stand, Frist, Belegblätter – jetzt auch, welche Prüfschritte das Büro schon gesendet hat.
create or replace function public.tt_month_check_state(p_month text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_month record;
  v_check jsonb;
  v_sheets integer;
  v_receipts integer;
begin
  if not public.tt_is_member() then raise exception 'Dein Konto ist nicht freigeschaltet.'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception 'Unbekannter Monat.'; end if;
  select reminder_sent_at, deadline, closed_at, days_sent_at, receipts_sent_at into v_month from public.tt_payroll_months where month = p_month;
  select to_jsonb(c) - 'id' into v_check from public.tt_month_checks c where c.month = p_month and c.profile_id = v_me;
  select count(*) into v_sheets from public.tt_receipt_sheets where month = p_month and profile_id = v_me;
  select count(*) into v_receipts from public.tt_receipts r
   where r.profile_id = v_me and r.status <> 'abgelehnt' and to_char(r.date, 'YYYY-MM') = p_month;
  return jsonb_build_object('month', p_month, 'reminder_sent_at', v_month.reminder_sent_at, 'deadline', v_month.deadline,
                            'closed_at', v_month.closed_at, 'days_sent_at', v_month.days_sent_at, 'receipts_sent_at', v_month.receipts_sent_at,
                            'check', v_check, 'sheets', v_sheets, 'receipts', v_receipts);
end;
$$;
revoke execute on function public.tt_month_check_state(text) from public, anon;
grant execute on function public.tt_month_check_state(text) to authenticated;

-- Dolmetscher: einen Prüfschritt erledigen. Erlaubt ab dem letzten Tag des Monats (Vorab-Bestätigung) oder sobald das Büro
-- die Prüfung gesendet hat. Sind Tage und Belege erledigt, ist der Monat bestätigt (mit offenen Rückmeldungen: 'rückmeldung').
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
    v_row.days_confirmed_at := now();
  elsif p_step = 'belege' then
    select count(*) into v_receipts from public.tt_receipts r where r.profile_id = v_me and r.status <> 'abgelehnt' and to_char(r.date, 'YYYY-MM') = p_month;
    if v_receipts = 0 then raise exception 'Es sind noch keine Belege für diesen Monat da. Bitte zuerst das Belegblatt scannen – oder „Keine Parkbelege“ wählen.'; end if;
    v_row.receipts_done_at := now(); v_row.no_receipts := false;
  elsif p_step = 'keine_belege' then
    v_row.receipts_done_at := now(); v_row.no_receipts := true;
  else
    v_row.receipts_done_at := null; v_row.no_receipts := false;
  end if;
  select count(*) into v_open from jsonb_array_elements(coalesce(v_row.feedback, '[]'::jsonb)) f where coalesce((f ->> 'done')::boolean, false) = false;
  if v_row.days_confirmed_at is not null and v_row.receipts_done_at is not null then
    v_row.status := case when v_open > 0 then 'rückmeldung' else 'bestätigt' end;
    v_row.confirmed_at := coalesce(v_row.confirmed_at, now());
  elsif v_row.status in ('bestätigt', 'rückmeldung') then
    v_row.status := 'offen'; v_row.confirmed_at := null;
  end if;
  update public.tt_month_checks set days_confirmed_at = v_row.days_confirmed_at, receipts_done_at = v_row.receipts_done_at, no_receipts = v_row.no_receipts,
         status = v_row.status, confirmed_at = v_row.confirmed_at, person_name = v_name, updated_at = now()
   where id = v_row.id returning * into v_row;
  return to_jsonb(v_row) - 'id';
end;
$$;
revoke execute on function public.tt_month_step(text, text) from public, anon;
grant execute on function public.tt_month_step(text, text) to authenticated;

comment on function public.tt_month_step(text, text) is 'Update 75: Monatsprüfung Schritt für Schritt – tage / belege / keine_belege / belege_zurueck';
