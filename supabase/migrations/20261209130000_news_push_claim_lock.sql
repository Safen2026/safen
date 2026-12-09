-- claim_news_push counted then inserted with no lock, so concurrent notify-news
-- runs (one fetch inserts several stories, firing one call each) could all see
-- the same count and each pass, breaking the 3-per-24h cap. Serialise claims
-- per user with a transaction-scoped advisory lock. The unique constraint only
-- stops duplicate (user, story) pairs, not the cap.
create or replace function public.claim_news_push(p_user_id uuid, p_news_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  sent_today integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select count(*) into sent_today
  from public.news_push_log
  where user_id = p_user_id and sent_at > now() - interval '24 hours';

  if sent_today >= 3 then
    return false;
  end if;

  begin
    insert into public.news_push_log (user_id, news_id) values (p_user_id, p_news_id);
  exception when unique_violation then
    return false;
  end;

  return true;
end $$;

-- create or replace keeps existing grants; restated so the lockdown is explicit.
revoke all on function public.claim_news_push(uuid, uuid) from public, anon, authenticated;

comment on function public.claim_news_push(uuid, uuid) is
  'Reserves one of the user''s 3 daily news push slots. Concurrent callers are serialised per user by an advisory lock; the unique constraint only prevents duplicate (user, story) pairs.';
