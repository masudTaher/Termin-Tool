-- Update 70 (R119): Werkstatt / ATU hält Schäden fest – bei der Abholung und bei der Rückgabe, mit Fotos.
--   Die Werkstatt arbeitet weiter über den Link ohne Zugangsdaten (tt_tyre_campaigns, Update 39/53). Sie sieht je Fahrzeug die
--   bekannten Schäden (mit Fotos) und trägt neue ein: Stelle, Art, Beschreibung, Fotos, „bei Abholung“ oder „bei Rückgabe“.
--   Diese Schäden stehen in der Fahrzeugakte wie Altschäden (Stand „bekannt“, Quelle „werkstatt“) – für beide Seiten sichtbar.
--   • tt_damages: source ('' | 'werkstatt'), stage ('' | 'abholung' | 'rueckgabe').
--   • tt_tyre_list: je Fahrzeug die Schäden (ohne Archiv) mit Fotos.
--   • tt_tyre_damage(p_token, p_item, …): die Werkstatt trägt einen Schaden ein.
--   • Fotos der Werkstatt liegen im Bucket „schaeden“ unter werkstatt/<token>/… – hochladen und ansehen nur, solange der Link gilt;
--     die Werkstatt darf außerdem die Fotos der Schäden „ihrer“ Fahrzeuge ansehen (signierte Links).
-- Braucht Update 2, 11, 39 und 53. Kann beliebig oft ausgeführt werden.

alter table public.tt_damages add column if not exists source text not null default '';
alter table public.tt_damages add column if not exists stage text not null default '';
alter table public.tt_damages drop constraint if exists tt_damages_stage_check;
alter table public.tt_damages add constraint tt_damages_stage_check check (stage in ('', 'abholung', 'rueckgabe'));

-- Schäden eines Fahrzeugs für die Werkstatt (ohne Archiv): Stelle, Art, Text, Stand, Fotos, Quelle.
create or replace function public.tt_tyre_item_damages(p_vehicle uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'zone', d.zone, 'category', d.category, 'description', d.description, 'status', d.status,
                                               'created_at', d.created_at, 'reporter_name', d.reporter_name, 'source', d.source, 'stage', d.stage,
                                               'photo_paths', case when d.photo_path <> '' then array_prepend(d.photo_path, d.photo_paths) else d.photo_paths end)
                            order by d.created_at desc), '[]'::jsonb)
    from public.tt_damages d where d.vehicle_id = p_vehicle and d.status <> 'erledigt';
$$;

create or replace function public.tt_tyre_list(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_c public.tt_tyre_campaigns;
begin
  select * into v_c from public.tt_tyre_campaigns where token = p_token and active and char_length(coalesce(p_token, '')) >= 20;
  if v_c.id is null then
    raise exception 'Dieser Link ist nicht (mehr) gültig.';
  end if;
  return jsonb_build_object(
    'title', v_c.title, 'note', v_c.note, 'tyres_to', v_c.tyres_to, 'created_at', v_c.created_at, 'created_by', v_c.created_by_name,
    'items', coalesce((select jsonb_agg(public.tt_tyre_item_json(i) || jsonb_build_object('damages', case when i.vehicle_id is null then '[]'::jsonb else public.tt_tyre_item_damages(i.vehicle_id) end)
                                        order by i.position, i.plate)
                       from public.tt_tyre_items i where i.campaign_id = v_c.id), '[]'::jsonb));
end;
$$;
revoke execute on function public.tt_tyre_list(text) from public;
grant execute on function public.tt_tyre_list(text) to anon, authenticated;

-- Die Werkstatt trägt einen Schaden ein. Fotos müssen unter werkstatt/<token>/ liegen (siehe Bucket-Regel unten).
create or replace function public.tt_tyre_damage(p_token text, p_item uuid, p_stage text, p_zone text default '', p_category text default '',
                                                 p_description text default '', p_by text default '', p_photos text[] default '{}') returns jsonb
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
  insert into public.tt_damages (vehicle_id, reporter_id, reporter_name, description, photo_path, photo_paths, zone, category, status, source, stage)
  values (v_i.vehicle_id, null, 'Werkstatt · ' || v_by, left(coalesce(btrim(p_description), ''), 500), '', coalesce(p_photos, '{}'::text[]),
          left(coalesce(btrim(p_zone), ''), 80), left(coalesce(btrim(p_category), ''), 60), 'bekannt', 'werkstatt', p_stage)
  returning * into v_d;
  return jsonb_build_object('id', v_d.id, 'zone', v_d.zone, 'category', v_d.category, 'description', v_d.description, 'status', v_d.status,
                            'created_at', v_d.created_at, 'reporter_name', v_d.reporter_name, 'source', v_d.source, 'stage', v_d.stage, 'photo_paths', v_d.photo_paths);
end;
$$;
revoke execute on function public.tt_tyre_damage(text, uuid, text, text, text, text, text, text[]) from public;
grant execute on function public.tt_tyre_damage(text, uuid, text, text, text, text, text, text[]) to anon, authenticated;

-- Gilt der Link, zu dem ein Pfad gehört? (werkstatt/<token>/…)
create or replace function public.tt_tyre_path_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_name like 'werkstatt/%/%' and exists (
    select 1 from public.tt_tyre_campaigns c where c.active and char_length(c.token) >= 20 and p_name like 'werkstatt/' || c.token || '/%');
$$;
-- Darf die Werkstatt dieses Foto sehen? Eigene Fotos unter werkstatt/<token>/ – oder Fotos zu Schäden eines Fahrzeugs auf einer offenen Liste.
create or replace function public.tt_tyre_photo_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.tt_tyre_path_ok(p_name) or exists (
    select 1 from public.tt_damages d
      join public.tt_tyre_items i on i.vehicle_id = d.vehicle_id
      join public.tt_tyre_campaigns c on c.id = i.campaign_id and c.active
     where d.status <> 'erledigt' and (p_name = d.photo_path or p_name = any(d.photo_paths)));
$$;
drop policy if exists schaeden_insert_werkstatt on storage.objects;
create policy schaeden_insert_werkstatt on storage.objects for insert to anon
  with check (bucket_id = 'schaeden' and public.tt_tyre_path_ok(name));
drop policy if exists schaeden_select_werkstatt on storage.objects;
create policy schaeden_select_werkstatt on storage.objects for select to anon
  using (bucket_id = 'schaeden' and public.tt_tyre_photo_ok(name));

comment on function public.tt_tyre_damage(text, uuid, text, text, text, text, text, text[]) is 'Update 70: Werkstatt trägt einen Schaden ein (bei Abholung / Rückgabe), mit Fotos';
