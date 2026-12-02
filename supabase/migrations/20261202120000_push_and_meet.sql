-- Push notifications, meeting points and opt-in location sharing.
-- Users write their own rows directly (RLS + column grants keep user_id/email honest);
-- the push Edge Function reads subscriptions with the service role to send notifications.

-- ---------- Push subscriptions (one row per phone/browser) ----------
create table public.push_subscriptions (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 60 and 120),
  auth text not null check (char_length(auth) between 16 and 40),
  prefs jsonb not null default '{"warn": true, "heads": true, "meet": true, "quiet": true}'
    check (jsonb_typeof(prefs) = 'object'),
  user_agent text check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fail_count integer not null default 0
);
create index push_subscriptions_trip_idx on public.push_subscriptions (trip_id);
alter table public.push_subscriptions enable row level security;
create policy "own push subscriptions" on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()) and (select private.is_trip_member(trip_id)))
  with check (user_id = (select auth.uid()) and (select private.is_trip_member(trip_id)));
grant select, delete on public.push_subscriptions to authenticated;
grant insert (trip_id, endpoint, p256dh, auth, prefs, user_agent) on public.push_subscriptions to authenticated;
grant update (p256dh, auth, prefs, user_agent, updated_at) on public.push_subscriptions to authenticated;

-- ---------- Meeting points ----------
create table public.meet_points (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_email text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  note text check (char_length(note) <= 200),
  lat double precision not null check (lat between 45.2 and 45.7),   -- Tignes / Val d'Isère area
  lng double precision not null check (lng between 6.6 and 7.3),
  meet_at timestamptz not null,
  cancelled boolean not null default false,
  notified_at timestamptz,
  created_at timestamptz not null default now()
);
create index meet_points_trip_idx on public.meet_points (trip_id, meet_at desc);
alter table public.meet_points enable row level security;
create policy "members read meets" on public.meet_points for select to authenticated
  using ((select private.is_trip_member(trip_id)));
create policy "members add meets" on public.meet_points for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.is_trip_member(trip_id)));
create policy "creator edits meet" on public.meet_points for update to authenticated
  using (created_by = (select auth.uid())) with check (created_by = (select auth.uid()));
create policy "creator deletes meet" on public.meet_points for delete to authenticated
  using (created_by = (select auth.uid()));
grant select, delete on public.meet_points to authenticated;
grant insert (trip_id, title, note, lat, lng, meet_at) on public.meet_points to authenticated;
grant update (title, note, lat, lng, meet_at, cancelled) on public.meet_points to authenticated;

create table public.meet_replies (
  meet_id uuid not null references public.meet_points(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  status text not null check (status in ('coming', 'late', 'skip')),
  updated_at timestamptz not null default now(),
  primary key (meet_id, user_id)
);
alter table public.meet_replies enable row level security;
create policy "members read replies" on public.meet_replies for select to authenticated
  using (exists (select 1 from public.meet_points m where m.id = meet_id and (select private.is_trip_member(m.trip_id))));
create policy "own reply" on public.meet_replies for insert to authenticated
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.meet_points m where m.id = meet_id and (select private.is_trip_member(m.trip_id))));
create policy "own reply update" on public.meet_replies for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own reply delete" on public.meet_replies for delete to authenticated
  using (user_id = (select auth.uid()));
grant select, delete on public.meet_replies to authenticated;
grant insert (meet_id, status) on public.meet_replies to authenticated;
grant update (status, updated_at) on public.meet_replies to authenticated;

-- ---------- Opt-in live location: only the latest point, visible only while sharing ----------
create table public.member_locations (
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m real check (accuracy_m >= 0),
  updated_at timestamptz not null default now(),
  share_until timestamptz not null,
  primary key (trip_id, user_id)
);
alter table public.member_locations enable row level security;
create policy "members see live locations" on public.member_locations for select to authenticated
  using ((select private.is_trip_member(trip_id)) and (share_until > now() or user_id = (select auth.uid())));
create policy "own location insert" on public.member_locations for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_trip_member(trip_id)));
create policy "own location update" on public.member_locations for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own location delete" on public.member_locations for delete to authenticated
  using (user_id = (select auth.uid()));
grant select, delete on public.member_locations to authenticated;
grant insert (trip_id, lat, lng, accuracy_m, updated_at, share_until) on public.member_locations to authenticated;
grant update (lat, lng, accuracy_m, updated_at, share_until) on public.member_locations to authenticated;

alter publication supabase_realtime add table public.meet_points, public.meet_replies, public.member_locations;

-- Expired locations are deleted, not kept as a trail.
select cron.schedule('member-locations-cleanup', '*/10 * * * *',
  $$ delete from public.member_locations where share_until < now() $$);

-- ---------- VAPID key pair for Web Push, generated once by the push function and kept in the vault ----------
create or replace function public.push_vapid_get()
returns table (public_key text, private_jwk text) language sql security definer set search_path = '' stable as $$
  select (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_public'),
         (select decrypted_secret from vault.decrypted_secrets where name = 'push_vapid_private');
$$;
create or replace function public.push_vapid_init(p_public text, p_private_jwk text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('push_vapid_init'));
  if exists (select 1 from vault.secrets where name = 'push_vapid_private') then return false; end if;
  perform vault.create_secret(p_public, 'push_vapid_public', 'Web Push VAPID public key');
  perform vault.create_secret(p_private_jwk, 'push_vapid_private', 'Web Push VAPID private key (JWK)');
  return true;
end $$;
revoke all on function public.push_vapid_get() from public, anon, authenticated;
revoke all on function public.push_vapid_init(text, text) from public, anon, authenticated;
grant execute on function public.push_vapid_get() to service_role;
grant execute on function public.push_vapid_init(text, text) to service_role;
