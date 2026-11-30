-- On-demand news: dedup key, per-area fetch claims, retired cron jobs.
begin;

-- claim_news_fetch: first claim wins, repeats within the TTL lose, expired claims can be retaken.
do $$
begin
  if not public.claim_news_fetch('area:test', 900) then
    raise exception 'first claim must return true';
  end if;
  if public.claim_news_fetch('area:test', 900) then
    raise exception 'second claim within ttl must return false';
  end if;
  update public.news_fetch_claims set claimed_at = now() - interval '20 minutes'
    where key = 'area:test';
  if not public.claim_news_fetch('area:test', 900) then
    raise exception 'claim after ttl must return true';
  end if;
end $$;

-- dedup_key is unique; null keys never collide; raw_id and confidence are optional.
do $$
declare
  dup boolean := false;
begin
  insert into public.news_items (headline, summary, category, severity, published_at,
    source_name, source_url, dedup_key)
  values ('h', 's', 'other', 'info', now(), 'P', 'https://p.ng/a', 'dk-1');

  begin
    insert into public.news_items (headline, summary, category, severity, published_at,
      source_name, source_url, dedup_key)
    values ('h2', 's2', 'other', 'info', now(), 'P', 'https://p.ng/b', 'dk-1');
  exception when unique_violation then
    dup := true;
  end;
  if not dup then raise exception 'duplicate dedup_key must raise unique_violation'; end if;

  -- The upsert PostgREST emits for onConflict=dedup_key must be inferable.
  insert into public.news_items (headline, summary, category, severity, published_at,
    source_name, source_url, dedup_key)
  values ('h3', 's3', 'other', 'info', now(), 'P', 'https://p.ng/e', 'dk-1')
  on conflict (dedup_key) do nothing;
  if (select count(*) from public.news_items where dedup_key = 'dk-1') <> 1 then
    raise exception 'on conflict (dedup_key) do nothing must leave exactly one dk-1 row';
  end if;

  insert into public.news_items (raw_id, headline, summary, category, severity, confidence,
    published_at, source_name, source_url)
  values (null, 'n1', 's', 'other', 'info', null, now(), 'P', 'https://p.ng/c');
  insert into public.news_items (raw_id, headline, summary, category, severity, confidence,
    published_at, source_name, source_url)
  values (null, 'n2', 's', 'other', 'info', null, now(), 'P', 'https://p.ng/d');
end $$;

-- Service-role only.
do $$
declare
  denied boolean := false;
  n integer;
begin
  set local role authenticated;
  begin
    perform public.claim_news_fetch('x', 900);
  exception when insufficient_privilege then
    denied := true;
  end;
  if not denied then
    reset role;
    raise exception 'authenticated must get insufficient_privilege on claim_news_fetch';
  end if;

  begin
    select count(*) into n from public.news_fetch_claims;
    if n <> 0 then
      reset role;
      raise exception 'authenticated must not read news_fetch_claims';
    end if;
  exception when insufficient_privilege then
    null;
  end;
  reset role;
end $$;

-- Old cron pipeline is gone.
do $$
declare n integer;
begin
  select count(*) into n from cron.job where jobname like 'news-%';
  if n <> 0 then raise exception 'news cron jobs must be unscheduled, found %', n; end if;
end $$;

rollback;
