-- Hourly run of the site-alerts Edge Function.
-- The job authenticates with a random secret that lives only in the vault; the function checks it through
-- check_alerts_cron_secret (callable by the service role only), so the secret never leaves the database.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'site_alerts_cron_secret', 'Shared secret for the hourly site-alerts job');

create or replace function public.check_alerts_cron_secret(s text)
returns boolean language sql security definer set search_path = '' stable as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'site_alerts_cron_secret' and decrypted_secret = s);
$$;
revoke all on function public.check_alerts_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_alerts_cron_secret(text) to service_role;

select cron.schedule('site-alerts-hourly', '5 * * * *', $$
  select net.http_post(
    url := 'https://chdtjqdqvbyxvnbxcisz.supabase.co/functions/v1/site-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'site_alerts_cron_secret')),
    body := '{"trigger":"cron"}'::jsonb,
    timeout_milliseconds := 120000);
$$);
