-- ════════════════════════════════════════════════════════════════════════════
-- daily_safety_updates_push
--
-- Adds a dedicated `profiles.news_push_enabled` opt-out preference so users
-- can disable daily morning safety news pushes without muting emergency SOS
-- or Safe Check-In alerts, and schedules `send-daily-news-push` at 06:00 UTC
-- (07:00 AM WAT across Nigeria).
-- ════════════════════════════════════════════════════════════════════════════

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS news_push_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updates_channel_ready boolean NOT NULL DEFAULT false;

-- Unschedule safely if re-applied
SELECT cron.unschedule('news-daily-push')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'news-daily-push');

-- Schedule daily morning update push at 06:00 UTC (07:00 AM WAT, Nigeria time).
-- Reuses the Vault secret `news_cron_secret` read dynamically at runtime.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'news-daily-push',
      '0 6 * * *',
      $job$
      SELECT net.http_post(
        url     := 'https://ujbknxfvatvtwthxtytu.supabase.co/functions/v1/send-daily-news-push',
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
