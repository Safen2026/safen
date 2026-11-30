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
--   * Distances are measured to the centroid snapped to a 0.01° grid, so
--     probing from many points cannot triangulate a reporter below the cell.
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

-- Reporter counts are computed per cluster from reports.cluster_id.
create index if not exists reports_cluster_id_idx on public.reports (cluster_id);

create or replace function public.get_area_community_items(
  p_lat double precision, p_lng double precision,
  p_limit integer, p_before timestamptz
) returns setof public.feed_row
language sql stable security definer set search_path = public as $$
  with near as (
    -- COMMUNITY_RADIUS_METRES = 25000, measured to the snapped centroid.
    select c.id, c.category, g.metres
    from public.incident_clusters c
    cross join lateral (
      select public.haversine_meters(
               p_lat, p_lng,
               round(c.centroid_lat::numeric, 2)::double precision,
               round(c.centroid_lng::numeric, 2)::double precision) as metres
    ) g
    where p_lat is not null
      and p_lng is not null
      and g.metres <= 25000
  ),
  counted as (
    -- n = distinct qualifying reporters: not rejected and not the viewer's
    -- own. Anonymous reports (user_id null) count one each.
    --
    -- last_at comes from the SAME qualifying reports. It deliberately does
    -- not use incident_clusters.last_reported_at: cluster_report() bumps that
    -- for every joining report, so a viewer filing their own same-category
    -- reports at chosen points could watch the card time jump and locate
    -- another reporter's cluster to within dupe_radius_meters, defeating the
    -- grid. It would also let rejected reports keep a cluster in the window.
    select near.*, k.n, k.last_at
    from near
    cross join lateral (
      select (count(distinct r.user_id)
              + count(*) filter (where r.user_id is null))::integer as n,
             max(r.created_at) as last_at
      from public.reports r
      where r.cluster_id = near.id
        and r.verification_status <> 'rejected'
        and (r.user_id is null or r.user_id is distinct from auth.uid())
    ) k
    where k.n > 0
      -- COMMUNITY_MAX_AGE = 3 days.
      and k.last_at > now() - interval '3 days'
      and (p_before is null or date_trunc('minute', k.last_at) < p_before)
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
      * public.feed_recency_decay(s.last_at)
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
