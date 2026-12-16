-- One shared grocery list per trip for the first-day supermarket run.
-- Everyone on the trip sees the same items and ticks; any member can add, tick or remove.

create table public.grocery_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  qty text check (char_length(qty) <= 40),
  position integer not null default 0,
  checked boolean not null default false,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (trip_id, name)
);
create index grocery_items_trip_idx on public.grocery_items (trip_id, position);

alter table public.grocery_items enable row level security;

create policy "trip groceries: read" on public.grocery_items for select to authenticated
  using (private.is_trip_member(trip_id));
create policy "trip groceries: add" on public.grocery_items for insert to authenticated
  with check (private.is_trip_member(trip_id));
create policy "trip groceries: change" on public.grocery_items for update to authenticated
  using (private.is_trip_member(trip_id)) with check (private.is_trip_member(trip_id));
create policy "trip groceries: remove" on public.grocery_items for delete to authenticated
  using (private.is_trip_member(trip_id));

grant select, insert, update, delete on public.grocery_items to authenticated;

alter publication supabase_realtime add table public.grocery_items;

-- Starting list for every existing trip.
insert into public.grocery_items (trip_id, name, qty, position, created_by)
select t.id, v.name, v.qty, v.pos, null
from public.trips t
cross join (values
  ('Eggs','18–24',1),
  ('Cheese','3 kinds',2),
  ('Prosciutto / cured ham','2 kinds',3),
  ('Tomatoes',null,4),
  ('Cucumbers',null,5),
  ('Peppers',null,6),
  ('Onions',null,7),
  ('Bananas',null,8),
  ('Greek yogurt',null,9),
  ('Bread',null,10),
  ('Salt',null,11),
  ('Black pepper',null,12),
  ('Oregano / dried herbs',null,13),
  ('Olive oil',null,14),
  ('Toilet paper',null,15)
) as v(name, qty, pos)
on conflict (trip_id, name) do nothing;
