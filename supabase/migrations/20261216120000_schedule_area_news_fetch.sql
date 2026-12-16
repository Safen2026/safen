-- Schedule background area-news ingestion every 2 hours so new warning/critical
-- local stories trigger Daniel's notify-news push pipeline even when no user
-- has the app open. Reuses the Vault secret `news_cron_secret` at runtime.

SELECT cron.unschedule('news-area-fetch')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'news-area-fetch');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'news-area-fetch',
      '0 */2 * * *',
      $job$
      SELECT net.http_post(
        url     := 'https://ujbknxfvatvtwthxtytu.supabase.co/functions/v1/fetch-area-news',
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
