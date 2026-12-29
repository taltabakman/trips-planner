-- Daily ski plan: one recommendation, one alternative and the reasons for each ski day.
-- Written only by the ski-plan function (service role); trip members can read it.

create table public.ski_plan (
  trip_id uuid not null references public.trips(id) on delete cascade,
  day date not null,
  plan jsonb not null check (jsonb_typeof(plan) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (trip_id, day)
);
alter table public.ski_plan enable row level security;
revoke all on public.ski_plan from anon, authenticated;
grant select on public.ski_plan to authenticated;
create policy "trip ski plan: read" on public.ski_plan for select to authenticated
  using ((select private.is_trip_member(trip_id)));

create table public.ski_plan_runs (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  ran_at timestamptz not null default now(),
  fingerprint text,
  used_model boolean not null default false,
  cost_usd numeric,
  tokens jsonb,
  error text
);
create index ski_plan_runs_trip_idx on public.ski_plan_runs (trip_id, ran_at desc);
alter table public.ski_plan_runs enable row level security;
revoke all on public.ski_plan_runs from anon, authenticated;
grant select on public.ski_plan_runs to authenticated;
create policy "trip ski plan runs: read" on public.ski_plan_runs for select to authenticated
  using ((select private.is_trip_member(trip_id)));

alter publication supabase_realtime add table public.ski_plan;

-- Runs ten minutes after the alerts, with the same vault secret.
select cron.schedule('ski-plan-6h', '15 */6 * * *', $$
  select net.http_post(
    url := 'https://chdtjqdqvbyxvnbxcisz.supabase.co/functions/v1/ski-plan',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'site_alerts_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000);
$$);
