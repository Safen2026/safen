-- news_items insert trigger: queues a notify-news call for severe, state-tagged rows only.
begin;

do $$
declare
  before_n bigint;
  new_id   uuid;
  queued   jsonb;
begin
  select count(*) into before_n from net.http_request_queue;

  -- warning + state + LGA: queues exactly one request carrying record.id.
  insert into public.news_items (headline, summary, category, severity, published_at,
    source_name, source_url, dedup_key, state_code, lga_code)
  values ('w', 's', 'other', 'warning', now(), 'P', 'https://p.ng/np1', 'np-1', 'LA', 'LA-ikeja')
  returning id into new_id;

  if (select count(*) from net.http_request_queue) <> before_n + 1 then
    raise exception 'warning row with a state must queue exactly one request';
  end if;

  select convert_from(body, 'utf8')::jsonb into queued
  from net.http_request_queue order by id desc limit 1;
  if (queued -> 'record' ->> 'id') is distinct from new_id::text then
    raise exception 'queued body record.id must equal the new row id, got %', queued;
  end if;

  -- critical + state, no LGA: also queues exactly one more request.
  insert into public.news_items (headline, summary, category, severity, published_at,
    source_name, source_url, dedup_key, state_code)
  values ('c', 's', 'other', 'critical', now(), 'P', 'https://p.ng/np4', 'np-4', 'LA');
  if (select count(*) from net.http_request_queue) <> before_n + 2 then
    raise exception 'critical row with a state and no LGA must queue exactly one request';
  end if;

  -- info + state: nothing queued.
  insert into public.news_items (headline, summary, category, severity, published_at,
    source_name, source_url, dedup_key, state_code)
  values ('i', 's', 'other', 'info', now(), 'P', 'https://p.ng/np2', 'np-2', 'LA');

  -- warning without a state: nothing queued.
  insert into public.news_items (headline, summary, category, severity, published_at,
    source_name, source_url, dedup_key)
  values ('n', 's', 'other', 'warning', now(), 'P', 'https://p.ng/np3', 'np-3');

  if (select count(*) from net.http_request_queue) <> before_n + 2 then
    raise exception 'info rows and state-less rows must not queue requests';
  end if;
end $$;

do $$
begin
  if has_function_privilege('authenticated', 'public.trigger_notify_news()', 'execute') then
    raise exception 'authenticated must not execute trigger_notify_news';
  end if;
end $$;

rollback;
