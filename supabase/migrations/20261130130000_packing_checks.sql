-- Packing list ticks. The item list lives in the page; a row here means "this person packed this item".
-- Each person sees and changes only their own ticks.
create table public.packing_checks (
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_id text not null check (char_length(item_id) between 1 and 80),
  checked_at timestamptz not null default now(),
  primary key (trip_id, user_id, item_id)
);
create index packing_checks_user_idx on public.packing_checks (user_id);

alter table public.packing_checks enable row level security;

create policy "own packing: read" on public.packing_checks for select to authenticated
  using (user_id = (select auth.uid()) and private.is_trip_member(trip_id));
create policy "own packing: add" on public.packing_checks for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_trip_member(trip_id));
create policy "own packing: remove" on public.packing_checks for delete to authenticated
  using (user_id = (select auth.uid()) and private.is_trip_member(trip_id));

grant select, insert, delete on public.packing_checks to authenticated;
