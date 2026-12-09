-- ════════════════════════════════════════════════════════════════════
-- news_push_trigger
--
-- Calls the notify-news Edge Function (via pg_net) for every INSERT into
-- public.news_items that is severe (warning/critical) and tagged to an LGA.
-- Freshness is not checked here: notify-news owns that rule.
-- Best-effort: any pg_net/Vault error is downgraded to a warning so the
-- news_items insert never aborts.
-- The webhook secret is read from Supabase Vault at runtime.
-- ════════════════════════════════════════════════════════════════════

create extension if not exists pg_net with schema extensions;

create or replace function public.trigger_notify_news()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
begin
  begin
    select decrypted_secret into v_secret
    from vault.decrypted_secrets
    where name = 'news_webhook_secret'
    limit 1;

    perform net.http_post(
      url     := 'https://ujbknxfvatvtwthxtytu.supabase.co/functions/v1/notify-news',
      body    := jsonb_build_object(
                   'record', jsonb_build_object('id', NEW.id)
                 ),
      headers := jsonb_build_object(
                   'Content-Type',     'application/json',
                   'x-webhook-secret', coalesce(v_secret, '')
                 ),
      timeout_milliseconds := 60000
    );
  exception when others then
    raise warning 'trigger_notify_news failed: %', sqlerrm;
  end;
  return NEW;
end;
$$;

revoke execute on function public.trigger_notify_news() from public, anon, authenticated;

drop trigger if exists on_news_item_insert on public.news_items;

create trigger on_news_item_insert
  after insert on public.news_items
  for each row
  when (NEW.severity in ('warning', 'critical') and NEW.lga_code is not null)
  execute function public.trigger_notify_news();
