-- Unschedule the earlier 7:00 AM daily news digest cron so Daniel's real-time
-- notify-news trigger (feat/news-alerts) is the sole owner of news_push_log slots.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('news-daily-push')
      WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'news-daily-push');
  END IF;
END $$;
