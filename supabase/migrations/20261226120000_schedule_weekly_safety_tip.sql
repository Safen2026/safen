-- Schedule weekly Monday 07:00 AM WAT (06:00 UTC) safety tip push notification.
-- Reuses `news_cron_secret` from Supabase Vault at runtime (zero hardcoded secrets).

SELECT cron.unschedule('weekly-safety-tip')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'weekly-safety-tip');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'weekly-safety-tip',
      '0 6 * * 1',
      $job$
      SELECT net.http_post(
        url     := 'https://ujbknxfvatvtwthxtytu.supabase.co/functions/v1/send-weekly-tip',
        headers := jsonb_build_object(
          'Content-Type',  'application/json',
          'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets
                            WHERE name = 'news_cron_secret' LIMIT 1)
        ),
        body    := '{}'::jsonb,
        timeout_milliseconds := 60000
      );
      $job$
    );
  END IF;
END $$;
