-- Update 71 (R121): Werkstatt-Liste – Schäden auf der Fahrzeugskizze antippen (wie im Portal), nummeriert.
--   • tt_tyre_item_damages liefert die Position auf der Skizze (pos_x/pos_y, 0 … 1) mit.
--   • tt_tyre_damage nimmt die Position entgegen (p_pos_x, p_pos_y); die Stelle (zone) kommt aus der Skizze.
-- Braucht Update 70. Kann beliebig oft ausgeführt werden.

create or replace function public.tt_tyre_item_damages(p_vehicle uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'zone', d.zone, 'category', d.category, 'description', d.description, 'status', d.status,
                                               'created_at', d.created_at, 'reporter_name', d.reporter_name, 'source', d.source, 'stage', d.stage,
                                               'pos_x', d.pos_x, 'pos_y', d.pos_y,
                                               'photo_paths', case when d.photo_path <> '' then array_prepend(d.photo_path, d.photo_paths) else d.photo_paths end)
                            order by d.created_at asc), '[]'::jsonb)
    from public.tt_damages d where d.vehicle_id = p_vehicle and d.status <> 'erledigt';
$$;

drop function if exists public.tt_tyre_damage(text, uuid, text, text, text, text, text, text[]);
create or replace function public.tt_tyre_damage(p_token text, p_item uuid, p_stage text, p_zone text default '', p_category text default '',
                                                 p_description text default '', p_by text default '', p_photos text[] default '{}',
                                                 p_pos_x real default null, p_pos_y real default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_c public.tt_tyre_campaigns;
  v_i public.tt_tyre_items;
  v_by text;
  v_d public.tt_damages;
  v_photo text;
begin
  select * into v_c from public.tt_tyre_campaigns where token = p_token and active and char_length(coalesce(p_token, '')) >= 20;
  if v_c.id is null then raise exception 'Dieser Link ist nicht (mehr) gültig.'; end if;
  select * into v_i from public.tt_tyre_items where id = p_item and campaign_id = v_c.id;
  if v_i.id is null then raise exception 'Dieses Fahrzeug steht nicht (mehr) auf der Liste.'; end if;
  if v_i.vehicle_id is null then raise exception 'Dieses Fahrzeug ist nicht mit dem Fuhrpark verknüpft.'; end if;
  if p_stage not in ('abholung', 'rueckgabe') then raise exception 'Bitte angeben: bei Abholung oder bei Rückgabe.'; end if;
  if coalesce(btrim(p_description), '') = '' and coalesce(btrim(p_category), '') = '' then raise exception 'Bitte den Schaden kurz beschreiben.'; end if;
  foreach v_photo in array coalesce(p_photos, '{}'::text[]) loop
    if v_photo not like 'werkstatt/' || p_token || '/%' then raise exception 'Ein Foto gehört nicht zu diesem Link.'; end if;
  end loop;
  v_by := left(coalesce(nullif(btrim(p_by), ''), 'Werkstatt'), 80);
  insert into public.tt_damages (vehicle_id, reporter_id, reporter_name, description, photo_path, photo_paths, zone, category, status, source, stage, pos_x, pos_y)
  values (v_i.vehicle_id, null, 'Werkstatt · ' || v_by, left(coalesce(btrim(p_description), ''), 500), '', coalesce(p_photos, '{}'::text[]),
          left(coalesce(btrim(p_zone), ''), 80), left(coalesce(btrim(p_category), ''), 60), 'bekannt', 'werkstatt', p_stage,
          case when p_pos_x between 0 and 1 then p_pos_x else null end, case when p_pos_y between 0 and 1 then p_pos_y else null end)
  returning * into v_d;
  return jsonb_build_object('id', v_d.id, 'zone', v_d.zone, 'category', v_d.category, 'description', v_d.description, 'status', v_d.status,
                            'created_at', v_d.created_at, 'reporter_name', v_d.reporter_name, 'source', v_d.source, 'stage', v_d.stage,
                            'pos_x', v_d.pos_x, 'pos_y', v_d.pos_y, 'photo_paths', v_d.photo_paths);
end;
$$;
revoke execute on function public.tt_tyre_damage(text, uuid, text, text, text, text, text, text[], real, real) from public;
grant execute on function public.tt_tyre_damage(text, uuid, text, text, text, text, text, text[], real, real) to anon, authenticated;
