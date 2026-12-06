-- Flight risk from Israel–Iran fighting. site-alerts records one estimate per hourly run (from Polymarket
-- prices) until the trip ends; the alerts panel shows the latest one with a trend line.
create table public.trip_flight_risk (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  taken_at timestamptz not null default now(),
  war_pct numeric(4,1) not null,      -- fighting resumes before the return flight
  outbound_pct numeric(4,1) not null, -- outbound flight cancelled
  return_pct numeric(4,1) not null,   -- fighting starts during the trip: return disrupted
  total_pct numeric(4,1) not null,    -- either flight
  -- Set when a rise from this estimate went to the judge: true = sent to phones, false = held.
  -- The next notification is measured from the latest such row.
  notified boolean,
  inputs jsonb not null
);
create index trip_flight_risk_trip_idx on public.trip_flight_risk (trip_id, taken_at desc);
alter table public.trip_flight_risk enable row level security;
create policy "members read flight risk" on public.trip_flight_risk for select to authenticated
  using (private.is_trip_member(trip_id));
grant select on public.trip_flight_risk to authenticated;

-- Board alerts about it use their own category.
alter table public.trip_alerts drop constraint trip_alerts_category_check;
alter table public.trip_alerts add constraint trip_alerts_category_check
  check (category in ('snow', 'wind', 'cold', 'sun', 'visibility', 'avalanche', 'travel', 'plan', 'flights', 'other'));
