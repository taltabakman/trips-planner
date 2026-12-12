-- The alerts agent runs every 6 hours instead of every hour (00:05, 06:05, 12:05, 18:05 UTC), to cut model spend.
-- Same call and the same vault secret as site-alerts-hourly; only the job name and schedule change.
select cron.unschedule('site-alerts-hourly');

select cron.schedule('site-alerts-6h', '5 */6 * * *', $$
  select net.http_post(
    url := 'https://chdtjqdqvbyxvnbxcisz.supabase.co/functions/v1/site-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'site_alerts_cron_secret')),
    body := '{"trigger":"cron"}'::jsonb,
    timeout_milliseconds := 120000);
$$);
