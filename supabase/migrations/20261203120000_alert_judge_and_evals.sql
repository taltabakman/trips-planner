-- Notification judge and test suite for the mountain alerts agent.
-- alert_runs now records which alerts went to phones and which the judge held back (with the reason).
alter table public.alert_runs add column push_sent jsonb, add column push_held jsonb;

-- One row per test-suite run: pass count and, per scenario, what was sent, held and why.
-- No policies: only the Edge Function (service role) and the database owner read or write it.
create table public.alert_evals (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  model text,
  judge_model text,
  passed integer not null,
  total integer not null,
  seconds integer,
  results jsonb not null
);
alter table public.alert_evals enable row level security;

-- Starts a test run: select public.run_alert_evals();  or only some scenarios:
-- select public.run_alert_evals(array['storm-tomorrow','judge-duplicate']);
-- The run takes a minute or two; read the report with:
-- select ran_at, passed, total, results from public.alert_evals order by id desc limit 1;
create or replace function public.run_alert_evals(scenarios text[] default null)
returns bigint language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://chdtjqdqvbyxvnbxcisz.supabase.co/functions/v1/site-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'site_alerts_cron_secret')),
    body := jsonb_build_object('mode', 'eval', 'only', to_jsonb(scenarios)),
    timeout_milliseconds := 60000);
$$;
revoke all on function public.run_alert_evals(text[]) from public, anon, authenticated;
