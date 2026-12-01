-- Update 69 (R117): Monatsprüfung durch die Dolmetscher – vor der Endliste.
--   Ablauf: Am Monatsende bekommen die temporären Dolmetscher eine Nachricht: Belegblatt scannen, Arbeitstage prüfen und
--   bestätigen – bis zum Ende des 3. Werktags nach dem 1. (Frist). Wer etwas anderes sieht (Tag fehlt, Sondertag,
--   falsch gerechnet), gibt je Tag eine Rückmeldung mit Vermerk und Nachweis. Das Büro prüft als Zweites.
--   Die Endliste gibt es erst, wenn alle Prüfungen abgeschlossen sind; wer zu spät ist, kommt nach Entscheidung des Büros
--   in den nächsten Monat.
--   • Neue Tabelle tt_month_checks: je Person und Monat eine Zeile (Stand, Rückmeldungen, Zeitpunkte).
--   • tt_payroll_months: Frist (deadline), Nachricht gesendet (reminder_sent_at), Monat abgeschlossen (closed_at/by).
--   • Funktionen: tt_month_check_state (Portal: eigener Stand, Frist, Belegblätter) und tt_month_check_respond (bestätigen / Rückmeldung).
-- Braucht Update 5, 27/43 und 66. Kann beliebig oft ausgeführt werden.

create table if not exists public.tt_month_checks (
  id uuid primary key default gen_random_uuid(),
  month text not null,                                          -- 'JJJJ-MM'
  profile_id uuid not null references public.tt_profiles (id) on delete cascade,
  person_name text not null default '',
  status text not null default 'offen'
    check (status in ('offen', 'bestätigt', 'rückmeldung', 'erledigt', 'nächster_monat')),
  feedback jsonb not null default '[]'::jsonb,                  -- [{date, kind, note, photo_path, at, done}]
  confirmed_at timestamptz,                                     -- wann die Person bestätigt / zurückgemeldet hat
  office_note text not null default '',
  decided_at timestamptz,                                       -- Entscheidung des Büros (erledigt / nächster Monat)
  decided_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (month, profile_id)
);
create index if not exists tt_month_checks_month_idx on public.tt_month_checks (month);

alter table public.tt_month_checks enable row level security;
revoke all on public.tt_month_checks from anon;
grant select, insert, update, delete on public.tt_month_checks to authenticated;
drop policy if exists tt_month_checks_select_own on public.tt_month_checks;
create policy tt_month_checks_select_own on public.tt_month_checks for select to authenticated
  using (public.tt_is_member() and profile_id = (select auth.uid()));
drop policy if exists tt_month_checks_staff on public.tt_month_checks;
create policy tt_month_checks_staff on public.tt_month_checks for all to authenticated
  using (public.tt_is_staff()) with check (public.tt_is_staff());

alter table public.tt_payroll_months add column if not exists reminder_sent_at timestamptz;
alter table public.tt_payroll_months add column if not exists reminder_sent_by text not null default '';
alter table public.tt_payroll_months add column if not exists deadline date;
alter table public.tt_payroll_months add column if not exists closed_at timestamptz;
alter table public.tt_payroll_months add column if not exists closed_by text not null default '';

-- Portal: eigener Stand der Monatsprüfung, Frist und Belegblätter des Monats.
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
  select reminder_sent_at, deadline, closed_at into v_month from public.tt_payroll_months where month = p_month;
  select to_jsonb(c) - 'id' into v_check from public.tt_month_checks c where c.month = p_month and c.profile_id = v_me;
  select count(*) into v_sheets from public.tt_receipt_sheets where month = p_month and profile_id = v_me;
  select count(*) into v_receipts from public.tt_receipts r
   where r.profile_id = v_me and r.status <> 'abgelehnt' and to_char(r.date, 'YYYY-MM') = p_month;
  return jsonb_build_object('month', p_month, 'reminder_sent_at', v_month.reminder_sent_at, 'deadline', v_month.deadline,
                            'closed_at', v_month.closed_at, 'check', v_check, 'sheets', v_sheets, 'receipts', v_receipts);
end;
$$;
revoke execute on function public.tt_month_check_state(text) from public, anon;
grant execute on function public.tt_month_check_state(text) to authenticated;

-- Dolmetscher: Monat bestätigen ('bestätigt'), mit Rückmeldungen bestätigen ('rückmeldung') oder nur Rückmeldungen speichern ('offen').
-- Rückmeldungen: [{date, kind ('fehlt' | 'sondertag' | 'falsch'), note, photo_path}]. Eine schon vom Büro entschiedene Zeile bleibt.
create or replace function public.tt_month_check_respond(p_month text, p_status text, p_feedback jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_name text;
  v_existing record;
  v_feedback jsonb;
  v_row public.tt_month_checks;
begin
  if not public.tt_is_member() then raise exception 'Dein Konto ist nicht freigeschaltet.'; end if;
  if p_month !~ '^\d{4}-\d{2}$' then raise exception 'Unbekannter Monat.'; end if;
  if p_status not in ('offen', 'bestätigt', 'rückmeldung') then raise exception 'Unbekannter Stand.'; end if;
  if jsonb_typeof(coalesce(p_feedback, '[]'::jsonb)) <> 'array' then raise exception 'Rückmeldungen in falscher Form.'; end if;
  if p_status = 'rückmeldung' and jsonb_array_length(coalesce(p_feedback, '[]'::jsonb)) = 0 then raise exception 'Ohne Rückmeldung bitte „bestätigen“.'; end if;
  select coalesce(full_name, '') into v_name from public.tt_profiles where id = v_me;
  select status into v_existing from public.tt_month_checks where month = p_month and profile_id = v_me;
  if found and v_existing.status in ('erledigt', 'nächster_monat') then raise exception 'Das Büro hat diesen Monat schon abgeschlossen.'; end if;
  -- Nur die erlaubten Felder je Rückmeldung übernehmen, Zeitpunkt dazu.
  select coalesce(jsonb_agg(jsonb_build_object('date', left(coalesce(f ->> 'date', ''), 10), 'kind', case when f ->> 'kind' in ('fehlt', 'sondertag', 'falsch') then f ->> 'kind' else 'falsch' end,
                                               'note', left(coalesce(f ->> 'note', ''), 500), 'photo_path', left(coalesce(f ->> 'photo_path', ''), 300),
                                               'at', coalesce(f ->> 'at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSZ')), 'done', coalesce((f ->> 'done')::boolean, false))), '[]'::jsonb)
    into v_feedback from jsonb_array_elements(coalesce(p_feedback, '[]'::jsonb)) f;
  insert into public.tt_month_checks as c (month, profile_id, person_name, status, feedback, confirmed_at, updated_at)
  values (p_month, v_me, v_name, p_status, v_feedback, case when p_status = 'offen' then null else now() end, now())
  on conflict (month, profile_id) do update
     set status = excluded.status, feedback = excluded.feedback, person_name = excluded.person_name,
         confirmed_at = case when excluded.status = 'offen' then null else now() end, updated_at = now()
  returning * into v_row;
  return to_jsonb(v_row) - 'id';
end;
$$;
revoke execute on function public.tt_month_check_respond(text, text, jsonb) from public, anon;
grant execute on function public.tt_month_check_respond(text, text, jsonb) to authenticated;

comment on table public.tt_month_checks is 'Update 69: Monatsprüfung der Dolmetscher (bestätigt / Rückmeldung / Entscheidung des Büros) vor der Endliste';
