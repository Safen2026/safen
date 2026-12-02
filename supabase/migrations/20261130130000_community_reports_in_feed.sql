-- ════════════════════════════════════════════════════════════════════
-- community_reports_in_feed
--
-- The community half of the feed showed only clusters confirmed by 5+
-- distinct reporters, so it was almost always empty. Every nearby report
-- from ANOTHER user now appears at once as "Unverified · 1 report" and
-- upgrades as more people report the same incident.
--
-- Privacy is the point of this migration:
--   * reports rows stay private (owner + emergency contacts under RLS). This
--     function is security definer and is the only thing reading across
--     users, so it returns category, an approximate distance, a time and a
--     badge, and nothing else: no description, media, address, exact pin or
--     reporter identity.
--   * Distances are measured to the centroid of the viewer's qualifying
--     reports, snapped to a 0.01° grid, so probing from many points cannot
--     triangulate a reporter below the cell, and the viewer's own or rejected
--     reports cannot move it.
--   * Item ids are opaque per viewer (HMAC under a server-only key), so they
--     cannot be matched against reports.cluster_id on the viewer's own rows.
--   * incident_clusters was readable by every signed-in user, exposing each
--     report's exact centroid. Its read policy and table grant are removed;
--     nothing in the client or edge functions reads it directly.
-- ════════════════════════════════════════════════════════════════════

create or replace function public.feed_distance_label(p_metres double precision)
returns text language sql immutable as $$
  select case
    when p_metres < 1000 then 'under 1 km from you'
    else 'about ' || round(p_metres / 1000) || ' km from you'
  end;
$$;

-- Ensure public.feed_row carries the 15th column (score) on older remote schemas
-- and keep get_area_news_items aligned with all 15 columns.
do $$
begin
  if not exists (
    select 1 from pg_attribute
    where attrelid = 'public.feed_row'::regtype
      and attname = 'score'
      and not attisdropped
  ) then
    alter type public.feed_row add attribute score double precision;
  end if;
end $$;

create or replace function public.get_area_news_items(
  p_state_code text, p_lga_code text, p_limit integer, p_before timestamptz
) returns setof public.feed_row
language sql stable security invoker as $$
  select
    'news'::text,
    n.id,
    n.headline,
    n.summary,
    n.advice,
    n.category,
    n.severity,
    n.published_at,
    n.state_code,
    n.lga_code,
    n.lat,
    n.lng,
    n.source_name,
    n.source_url,
    public.feed_severity_weight(n.severity)
      * public.feed_recency_decay(n.published_at)
      * public.feed_proximity_weight(n.state_code, n.lga_code, p_state_code, p_lga_code)
  from public.news_items n
  where n.unpublished_at is null
    and (p_before is null or n.published_at < p_before)
    and (n.is_national or p_state_code is null or n.state_code = p_state_code)
  order by n.published_at desc
  limit greatest(p_limit, 0);
$$;

-- Reporter counts are computed per cluster from reports.cluster_id.
create index if not exists reports_cluster_id_idx on public.reports (cluster_id);

create extension if not exists pgcrypto with schema extensions;

-- Server-only key for the opaque per-viewer community item ids. RLS on with
-- no policies and no client grants: only security definer code reads it.
create table if not exists public.feed_secrets (
  singleton        boolean primary key default true check (singleton),
  community_id_key text    not null
);
alter table public.feed_secrets enable row level security;
revoke all on public.feed_secrets from public, anon, authenticated;
insert into public.feed_secrets (community_id_key)
values (encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (singleton) do nothing;

create or replace function public.get_area_community_items(
  p_lat double precision, p_lng double precision,
  p_limit integer, p_before timestamptz
) returns setof public.feed_row
language sql stable security definer set search_path = public as $$
  with qualified as (
    -- Everything a viewer sees is derived ONLY from qualifying reports: not
    -- rejected, not the viewer's own, with coordinates. Anonymous reports
    -- (user_id null) qualify and count one each.
    --
    -- incident_clusters' own columns are deliberately not used. cluster_report()
    -- bumps last_reported_at and averages centroid_lat/lng over EVERY joining
    -- report, including the viewer's own and rejected ones. A viewer filing
    -- their own same-category reports at chosen points could then watch the
    -- card time or snapped cell move and locate another reporter to within
    -- dupe_radius_meters, defeating the grid; rejected reports could also keep
    -- a cluster in the window or move it.
    select c.id, c.category, k.n, k.last_at, k.lat, k.lng
    from public.incident_clusters c
    cross join lateral (
      select (count(distinct r.user_id)
              + count(*) filter (where r.user_id is null))::integer as n,
             max(r.created_at)  as last_at,
             avg(r.latitude)    as lat,
             avg(r.longitude)   as lng
      from public.reports r
      where r.cluster_id = c.id
        and r.verification_status <> 'rejected'
        and (r.user_id is null or r.user_id is distinct from auth.uid())
        and r.latitude  is not null
        and r.longitude is not null
    ) k
    where p_lat is not null
      and p_lng is not null
      -- Prefilter before the per-cluster aggregate so old clusters are never
      -- scanned. Safe: cluster_report() sets last_reported_at whenever a report
      -- joins, so it is always at or after the newest qualifying report's
      -- created_at, and no cluster passing the k.last_at check below is lost.
      -- It only narrows the candidate set; nothing viewer-visible reads it.
      and c.last_reported_at >= now() - interval '3 days'
      and k.n > 0
      -- COMMUNITY_MAX_AGE = 3 days.
      and k.last_at > now() - interval '3 days'
      and (p_before is null or date_trunc('minute', k.last_at) < p_before)
  ),
  counted as (
    -- COMMUNITY_RADIUS_METRES = 25000, measured to the qualifying centroid
    -- snapped to the 0.01° grid.
    select q.category, q.n, q.last_at, g.metres,
      -- Opaque per-viewer id. The cluster uuid is visible to a report's owner
      -- through reports.cluster_id, so returning it would let a viewer test
      -- "did my report join card X?" and place the other reporter within the
      -- dupe radius. An HMAC under a server-only key cannot be matched back.
      (substr(encode(extensions.hmac(
          q.id::text || ':' || coalesce(auth.uid()::text, 'anon'),
          (select fs.community_id_key from public.feed_secrets fs),
          'sha256'), 'hex'), 1, 32))::uuid as id
    from qualified q
    cross join lateral (
      select public.haversine_meters(
               p_lat, p_lng,
               round(q.lat::numeric, 2)::double precision,
               round(q.lng::numeric, 2)::double precision) as metres
    ) g
    where g.metres <= 25000
  ),
  shaped as (
    select counted.*,
      case
        when counted.n >= 5 then 'warning'
        when counted.n >= 2 then 'caution'
        else 'info'
      end as sev,
      case counted.category
        when 'security'       then 'Security incident'
        when 'medical'        then 'Medical emergency'
        when 'fire'           then 'Fire'
        when 'missing_person' then 'Missing person'
        else initcap(replace(counted.category, '_', ' '))
      end as label,
      public.feed_distance_label(counted.metres) as distance_label
    from counted
  )
  select
    'community'::text,
    s.id,
    s.label || ' reported nearby',
    case
      when s.n = 1 then 'Reported by a Safen user ' || s.distance_label
      else 'Reported by ' || s.n || ' Safen users ' || s.distance_label
    end,
    null::text,
    s.category,
    s.sev,
    date_trunc('minute', s.last_at),
    null::text,
    null::text,
    null::double precision,
    null::double precision,
    case
      when s.n >= cfg.cluster_confirm_count then 'Confirmed by ' || s.n || ' reports'
      else 'Unverified · ' || s.n || ' report' || (case when s.n = 1 then '' else 's' end)
    end,
    null::text,
    public.feed_severity_weight(s.sev)
      -- Minute-truncated like occurred_at, so the score cannot leak the exact time.
      * public.feed_recency_decay(date_trunc('minute', s.last_at))
      * public.feed_distance_weight(s.metres)
  from shaped s
  cross join public.current_settings() cfg
  order by date_trunc('minute', s.last_at) desc, s.id
  limit greatest(p_limit, 0);
$$;

revoke all on function public.get_area_community_items(double precision, double precision, integer, timestamptz) from public, anon;
grant execute on function public.get_area_community_items(double precision, double precision, integer, timestamptz) to authenticated, service_role;

drop policy if exists incident_clusters_read on public.incident_clusters;
revoke select on public.incident_clusters from anon, authenticated;
