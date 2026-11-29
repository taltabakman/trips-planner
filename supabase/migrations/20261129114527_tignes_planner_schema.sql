-- Tignes Table Planner: schema, access rules and live updates.
-- Applied to Supabase project resturants-planner on 2026-11-29.

create schema if not exists private;
grant usage on schema private to authenticated;

create table public.restaurants (
  id text primary key,
  name text not null,
  village text,
  lat double precision not null,
  lng double precision not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  start_date date not null,
  end_date date not null,
  resort jsonb check (resort is null or jsonb_typeof(resort) = 'object'),
  max_walk smallint not null default 15 check (max_walk between 5 and 30),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.trip_members (
  trip_id uuid not null references public.trips on delete cascade,
  email text not null check (email = lower(email)),
  role text not null default 'editor' check (role in ('owner','editor')),
  added_at timestamptz not null default now(),
  primary key (trip_id, email)
);

create table public.plan_nights (
  trip_id uuid not null references public.trips on delete cascade,
  night date not null,
  restaurant_id text not null references public.restaurants,
  booked boolean not null default false,
  pending boolean not null default false,
  card_given boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (trip_id, night),
  check (not (booked and pending))
);
create index on public.plan_nights (restaurant_id);

create table public.favourites (
  trip_id uuid not null references public.trips on delete cascade,
  restaurant_id text not null references public.restaurants,
  added_at timestamptz not null default now(),
  primary key (trip_id, restaurant_id)
);
create index on public.favourites (restaurant_id);

-- Membership checks live in the private schema, which the API does not expose.
create function private.is_trip_member(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trip_members m
                 where m.trip_id = t and m.email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
create function private.is_any_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trip_members m
                 where m.email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function private.is_trip_member(uuid), private.is_any_member() from public, anon;
grant execute on function private.is_trip_member(uuid), private.is_any_member() to authenticated;

create function private.touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger trips_touch before update on public.trips for each row execute function private.touch();
create trigger plan_touch before insert or update on public.plan_nights for each row execute function private.touch();

-- Dinners only on trip nights (start_date up to the night before end_date).
create function private.check_night() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trips t where t.id = new.trip_id
                 and new.night >= t.start_date and new.night < t.end_date) then
    raise exception 'night % is outside the trip dinners', new.night;
  end if;
  new.updated_by := auth.uid();
  return new;
end $$;
create trigger plan_night_range before insert or update on public.plan_nights for each row execute function private.check_night();

alter table public.restaurants  enable row level security;
alter table public.trips        enable row level security;
alter table public.trip_members enable row level security;
alter table public.plan_nights  enable row level security;
alter table public.favourites   enable row level security;

revoke all on public.restaurants, public.trips, public.trip_members, public.plan_nights, public.favourites from anon;
revoke all on public.restaurants, public.trips, public.trip_members, public.plan_nights, public.favourites from authenticated;
grant select on public.restaurants, public.trips, public.trip_members to authenticated;
grant update (resort, max_walk) on public.trips to authenticated;
grant select, insert, update, delete on public.plan_nights to authenticated;
grant select, insert, delete on public.favourites to authenticated;

create policy "members read restaurants" on public.restaurants
  for select to authenticated using ((select private.is_any_member()));
create policy "members read their trip" on public.trips
  for select to authenticated using ((select private.is_trip_member(id)));
create policy "members update their trip" on public.trips
  for update to authenticated using ((select private.is_trip_member(id))) with check ((select private.is_trip_member(id)));
create policy "members see co-members" on public.trip_members
  for select to authenticated using ((select private.is_trip_member(trip_id)));
create policy "members read plan" on public.plan_nights
  for select to authenticated using ((select private.is_trip_member(trip_id)));
create policy "members add plan" on public.plan_nights
  for insert to authenticated with check ((select private.is_trip_member(trip_id)));
create policy "members change plan" on public.plan_nights
  for update to authenticated using ((select private.is_trip_member(trip_id))) with check ((select private.is_trip_member(trip_id)));
create policy "members remove plan" on public.plan_nights
  for delete to authenticated using ((select private.is_trip_member(trip_id)));
create policy "members read favourites" on public.favourites
  for select to authenticated using ((select private.is_trip_member(trip_id)));
create policy "members add favourites" on public.favourites
  for insert to authenticated with check ((select private.is_trip_member(trip_id)));
create policy "members remove favourites" on public.favourites
  for delete to authenticated using ((select private.is_trip_member(trip_id)));

alter publication supabase_realtime add table public.trips, public.plan_nights, public.favourites;
