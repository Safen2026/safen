-- ════════════════════════════════════════════════════════════════════
-- news_on_demand
--
-- Replaces the cron + Claude pipeline with the on-demand fetch-area-news
-- edge function (service role). That function:
--   * calls claim_news_fetch(key, 900) so each area is fetched at most
--     once per 15 minutes, and
--   * upserts into news_items with onConflict 'dedup_key', ignoreDuplicates.
--
-- Existing rows keep dedup_key null: a TS hash cannot be reproduced in SQL.
-- ════════════════════════════════════════════════════════════════════

alter table public.news_items add column if not exists dedup_key text;

-- Deliberately NOT partial: PostgREST's onConflict=dedup_key emits
-- ON CONFLICT (dedup_key), which cannot infer a partial index (42P10).
-- NULLs stay distinct, so legacy rows with a null key never collide.
drop index if exists public.news_items_dedup_key_idx;
create unique index news_items_dedup_key_idx
  on public.news_items (dedup_key);

-- Rows built from parsed items have no raw row and no model confidence.
-- The confidence check constraint passes on null already.
alter table public.news_items alter column raw_id drop not null;
alter table public.news_items alter column confidence drop not null;

-- One row per fetched area; service-role only.
create table if not exists public.news_fetch_claims (
  key        text primary key,
  claimed_at timestamptz not null
);

alter table public.news_fetch_claims enable row level security;
revoke all on public.news_fetch_claims from anon, authenticated;

-- True when this call took the claim: no row yet, or the row is older than the TTL.
create or replace function public.claim_news_fetch(p_key text, p_ttl_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed text;
begin
  insert into public.news_fetch_claims as c (key, claimed_at)
  values (p_key, now())
  on conflict (key) do update set claimed_at = now()
    where c.claimed_at < now() - make_interval(secs => p_ttl_seconds)
  returning c.key into claimed;

  return claimed is not null;
end;
$$;

revoke execute on function public.claim_news_fetch(text, integer) from public, anon, authenticated;
grant  execute on function public.claim_news_fetch(text, integer) to service_role;

-- Retire the cron pipeline. No-op when the jobs are absent.
select cron.unschedule(jobname) from cron.job
  where jobname in ('news-ingest', 'news-enrich', 'news-ingest-daily', 'news-enrich-daily');
