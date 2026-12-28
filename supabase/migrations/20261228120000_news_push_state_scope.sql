-- ════════════════════════════════════════════════════════════════════
-- news_push_state_scope
--
-- Severe news pushes now go to everyone in the story's state, not only
-- its LGA (notify-news matches profiles.last_state_code). The insert
-- trigger follows: it fires for warning/critical rows tagged to a state,
-- with or without an LGA. trigger_notify_news() itself is unchanged.
-- ════════════════════════════════════════════════════════════════════

drop trigger if exists on_news_item_insert on public.news_items;

create trigger on_news_item_insert
  after insert on public.news_items
  for each row
  when (NEW.severity in ('warning', 'critical') and NEW.state_code is not null)
  execute function public.trigger_notify_news();
