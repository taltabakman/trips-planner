-- Each person keeps their own packing list: their own items and their own ticks.
-- The page fills a new person's list from the group template on first visit.
-- Replaces packing_checks (ticks only), which the page no longer uses; that table was left in place, empty.

create table public.packing_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category text not null check (char_length(category) between 1 and 60),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  position integer not null default 0,
  checked boolean not null default false,
  created_at timestamptz not null default now(),
  unique (trip_id, user_id, category, name)
);
create index packing_items_user_idx on public.packing_items (user_id, trip_id);

alter table public.packing_items enable row level security;

create policy "own packing items: read" on public.packing_items for select to authenticated
  using (user_id = (select auth.uid()) and private.is_trip_member(trip_id));
create policy "own packing items: add" on public.packing_items for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_trip_member(trip_id));
create policy "own packing items: change" on public.packing_items for update to authenticated
  using (user_id = (select auth.uid()) and private.is_trip_member(trip_id))
  with check (user_id = (select auth.uid()) and private.is_trip_member(trip_id));
create policy "own packing items: remove" on public.packing_items for delete to authenticated
  using (user_id = (select auth.uid()) and private.is_trip_member(trip_id));

grant select, insert, update, delete on public.packing_items to authenticated;
