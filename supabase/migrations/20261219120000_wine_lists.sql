-- Restaurant wine helper.
-- wine_lists: each scan of a restaurant's wine list, as extracted by the wine-scan function (service role writes;
--   members read). The newest row per restaurant is the one shown; older rows also count scans for the daily limit.
-- wine_marks: what each member thought of a wine (thumbs up/down) and whether the group ordered it.
--   Keyed by a normalised wine name, so a wine liked in one restaurant shows as "group liked" in another.

create table public.wine_lists (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  restaurant_id text not null check (char_length(restaurant_id) between 1 and 120),
  wines jsonb not null default '[]'::jsonb check (jsonb_typeof(wines) = 'array'),
  pages smallint not null default 1,
  model text,
  scanned_by uuid references auth.users(id) on delete set null,
  scanned_at timestamptz not null default now()
);
create index wine_lists_trip_rest_idx on public.wine_lists (trip_id, restaurant_id, scanned_at desc);
create index wine_lists_user_idx on public.wine_lists (scanned_by, scanned_at desc);

alter table public.wine_lists enable row level security;
create policy "trip wine lists: read" on public.wine_lists for select to authenticated
  using (private.is_trip_member(trip_id));
grant select on public.wine_lists to authenticated;

create table public.wine_marks (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  wine_key text not null check (char_length(wine_key) between 1 and 160),
  wine_name text check (char_length(wine_name) <= 160),
  restaurant_id text check (char_length(restaurant_id) <= 120),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  vote smallint check (vote in (-1, 1)),
  ordered boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (trip_id, wine_key, user_id)
);

alter table public.wine_marks enable row level security;
create policy "trip wine marks: read" on public.wine_marks for select to authenticated
  using (private.is_trip_member(trip_id));
create policy "trip wine marks: add own" on public.wine_marks for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_trip_member(trip_id));
create policy "trip wine marks: change own" on public.wine_marks for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and private.is_trip_member(trip_id));
create policy "trip wine marks: remove own" on public.wine_marks for delete to authenticated
  using (user_id = (select auth.uid()));
grant select, insert, update, delete on public.wine_marks to authenticated;

alter publication supabase_realtime add table public.wine_lists;
alter publication supabase_realtime add table public.wine_marks;
