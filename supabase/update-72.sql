-- Update 72 (R123): Rückgabe in eine Werkstatt – der Fahrer sagt bei der Abgabe, wo das Auto steht:
--   bei uns (Parkort wie bisher) oder in einer Werkstatt (ATU, Mercedes Bad Godesberg, Mercedes Bonn Innenstadt …).
--   Steht es in der Werkstatt, wird das Fahrzeug im Fuhrpark sofort als „Bei ATU / Werkstatt“ geführt (mit Werkstatt und Name
--   des Fahrers im Vermerk) und kann im Portal nicht übernommen werden, bis das Büro es zurücksetzt oder die Werkstatt-Liste
--   es als fertig meldet.
--   • tt_return_vehicle bekommt p_workshop (Name der Werkstatt, leer = bei uns).
-- Braucht Update 48. Kann beliebig oft ausgeführt werden.

drop function if exists public.tt_return_vehicle(integer, integer, text, boolean, boolean, uuid);
create or replace function public.tt_return_vehicle(
  p_mileage integer default null,
  p_fuel integer default null,
  p_parking text default '',
  p_clean_inside boolean default null,
  p_clean_outside boolean default null,
  p_handover uuid default null,
  p_workshop text default ''
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamp := now() at time zone 'Europe/Berlin';
  v_name text;
  v_target public.tt_handovers;
  v_other public.tt_handovers;
  v_last integer;
  v_count integer := 0;
  v_workshop text := left(btrim(coalesce(p_workshop, '')), 80);
  v_parking text := coalesce(p_parking, '');
begin
  if not public.tt_is_member() then
    raise exception 'Dein Konto ist noch nicht freigeschaltet.';
  end if;
  if p_fuel is not null and (p_fuel < 0 or p_fuel > 4) then
    raise exception 'Der Tankstand ist ungültig.';
  end if;
  select nullif(full_name, '') into v_name from public.tt_profiles where id = auth.uid();
  v_name := coalesce(v_name, 'Unbekannt');
  if v_workshop <> '' then v_parking := 'Werkstatt: ' || v_workshop; end if;

  if p_handover is not null then
    select * into v_target from public.tt_handovers where id = p_handover and driver_id = auth.uid() and end_time is null;
  end if;
  if v_target.id is null then
    select * into v_target from public.tt_handovers where driver_id = auth.uid() and end_time is null
     order by (start_mileage is not null) desc, created_at desc limit 1;
  end if;
  if v_target.id is null then
    raise exception 'Du hast gerade kein Fahrzeug.';
  end if;

  select mileage into v_last from public.tt_vehicles where id = v_target.vehicle_id;
  if p_mileage is not null and v_last is not null and p_mileage < v_last then
    raise exception 'Kilometerstand ist fehlerhaft: % km ist weniger als der letzte Stand (% km).', p_mileage, v_last;
  end if;
  update public.tt_handovers
     set end_time = v_now::time(0), end_date = v_now::date,
         end_mileage = coalesce(p_mileage, end_mileage),
         end_fuel = p_fuel, end_parking = v_parking,
         end_clean_inside = p_clean_inside, end_clean_outside = p_clean_outside,
         note = case when v_workshop <> '' then left(btrim(concat_ws(' · ', nullif(note, ''), 'In der Werkstatt abgegeben: ' || v_workshop)), 500) else note end
   where id = v_target.id;
  update public.tt_vehicles
     set mileage = coalesce(p_mileage, mileage),
         fuel = coalesce(p_fuel, fuel),
         parking = coalesce(nullif(v_parking, ''), parking),
         clean_inside = coalesce(p_clean_inside, clean_inside),
         clean_outside = coalesce(p_clean_outside, clean_outside),
         service_status = case when v_workshop <> '' then 'werkstatt' else service_status end,
         service_note = case when v_workshop <> '' then v_workshop || ' – abgegeben von ' || v_name else service_note end,
         service_since = case when v_workshop <> '' then now() else service_since end,
         service_until = case when v_workshop <> '' then null else service_until end,
         state_updated_at = now(), state_updated_by = v_name
   where id = v_target.vehicle_id;
  v_count := 1;

  for v_other in select * from public.tt_handovers where driver_id = auth.uid() and end_time is null and id <> v_target.id loop
    update public.tt_handovers
       set end_time = v_now::time(0), end_date = v_now::date,
           note = left(btrim(concat_ws(' · ', nullif(note, ''), 'automatisch beendet bei Rückgabe von ' || (select plate from public.tt_vehicles where id = v_target.vehicle_id))), 500)
     where id = v_other.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public.tt_return_vehicle(integer, integer, text, boolean, boolean, uuid, text) from public, anon;
grant execute on function public.tt_return_vehicle(integer, integer, text, boolean, boolean, uuid, text) to authenticated;
