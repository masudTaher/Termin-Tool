-- Update 79 (R148): Fahrzeuge – Entscheidung des Büros und offener Kilometerstand.
--   • Trägt das Büro eine Rückgabe OHNE Kilometerstand ein (Fahrzeug woanders abgegeben, Fahrer hat nicht zurückgegeben),
--     bleibt end_mileage offen. Übernimmt der nächste Fahrer das Fahrzeug und trägt seinen Anfangsstand ein, wird dieser
--     automatisch als Endstand der letzten offenen Fahrt übernommen (Trigger) – niemand muss zum Auto laufen.
--   • keep_reason 'buero': das Büro hat eingetragen, dass das Fahrzeug bis keep_until beim Fahrer bleibt (keine Erinnerung).
--     tt_keep_vehicle ('' = doch zurück) bleibt wie bisher; die App zeigt den Grund an.
-- Braucht Update 19. Kann beliebig oft ausgeführt werden.

create or replace function public.tt_handover_fill_previous() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_prev public.tt_handovers;
begin
  if new.start_mileage is null then return new; end if;
  select * into v_prev from public.tt_handovers
   where vehicle_id = new.vehicle_id and id <> new.id and end_time is not null and end_mileage is null
   order by end_date desc nulls last, end_time desc, created_at desc limit 1;
  if found then
    update public.tt_handovers
       set end_mileage = new.start_mileage,
           note = concat_ws(' · ', nullif(note, ''), 'Endstand vom nächsten Fahrer übernommen (' || new.start_mileage || ' km)')
     where id = v_prev.id;
  end if;
  return new;
end;
$$;
drop trigger if exists tt_handover_fill_previous on public.tt_handovers;
create trigger tt_handover_fill_previous after insert on public.tt_handovers for each row execute function public.tt_handover_fill_previous();

comment on function public.tt_handover_fill_previous() is 'Update 79: Anfangsstand des nächsten Fahrers wird Endstand der letzten Fahrt ohne Kilometer';
