-- Mountain alerts board. An hourly agent (Edge Function site-alerts) reads the forecast and the plan
-- and posts, updates or clears alerts here. Members can only read; only the function writes.

create table public.trip_alerts (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  key text not null check (char_length(key) between 1 and 80),
  severity text not null check (severity in ('info', 'heads_up', 'warning')),
  category text not null check (category in ('snow', 'wind', 'cold', 'sun', 'visibility', 'avalanche', 'travel', 'plan', 'other')),
  title text not null check (char_length(title) between 1 and 100),
  body text not null check (char_length(body) between 1 and 700),
  valid_until timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trip_id, key)
);
create index trip_alerts_trip_idx on public.trip_alerts (trip_id, active, updated_at desc);

-- One row per hourly check, so the board can say when it last looked and what it decided.
create table public.alert_runs (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  ran_at timestamptz not null default now(),
  trigger text not null check (trigger in ('cron', 'manual')),
  fingerprint text,
  used_model boolean not null default false,
  posted integer not null default 0,
  cleared integer not null default 0,
  summary text,
  error text
);
create index alert_runs_trip_idx on public.alert_runs (trip_id, ran_at desc);

alter table public.trip_alerts enable row level security;
alter table public.alert_runs enable row level security;
create policy "members read alerts" on public.trip_alerts for select to authenticated
  using (private.is_trip_member(trip_id));
create policy "members read alert runs" on public.alert_runs for select to authenticated
  using (private.is_trip_member(trip_id));
grant select on public.trip_alerts, public.alert_runs to authenticated;

alter publication supabase_realtime add table public.trip_alerts;
