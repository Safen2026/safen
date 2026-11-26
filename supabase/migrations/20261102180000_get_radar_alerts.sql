-- ════════════════════════════════════════════════════════════════════════════
-- get_radar_alerts
--
-- Purpose:
--   Unified, high-performance, server-side function to return active
--   incidents for the Safety Radar map.
--
-- Features:
--   1. Strict 24-hour time window (no stale/old test alerts).
--   2. Strict liveness check (status = 'active' only).
--   3. Returns caller's own active alert with 'YOU' badge.
--   4. Bidirectional emergency contact resolution (exact GPS + full name).
--   5. Returns nearby active alerts within radius (coarse coordinates
--      and first name for non-responders; exact coordinates for confirmed responders).
--   6. Fallbacks for alerts whose GPS coords were initially null when triggered.
--   7. Uses haversine_meters() for distance filtering server-side.
--
-- Safe to re-run: CREATE OR REPLACE throughout.
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.get_radar_alerts(
  p_lat            double precision,
  p_lng            double precision,
  p_radius_meters  double precision DEFAULT 5000
)
RETURNS TABLE (
  id              uuid,
  type            text,
  latitude        double precision,
  longitude       double precision,
  distance_meters double precision,
  created_at      timestamptz,
  sender_name     text,
  is_own          boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_cutoff timestamptz := now() - interval '24 hours';
BEGIN
  IF v_caller IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH candidate_alerts AS (
    -- Gather all active alerts created within 24 hours
    SELECT
      a.id,
      a.user_id,
      a.type,
      a.created_at,
      -- Coordinate fallback cascade:
      -- 1. alerts.latitude / longitude
      -- 2. latest public.locations entry
      -- 3. notification coordinate
      -- 4. if own alert, caller's provided p_lat / p_lng
      COALESCE(
        a.latitude,
        (SELECT loc.latitude FROM public.locations loc WHERE loc.alert_id = a.id ORDER BY loc.recorded_at DESC LIMIT 1),
        (SELECT notif.latitude FROM public.notifications notif WHERE notif.alert_id = a.id AND notif.latitude IS NOT NULL LIMIT 1),
        CASE WHEN a.user_id = v_caller THEN p_lat ELSE NULL END
      ) AS raw_lat,
      COALESCE(
        a.longitude,
        (SELECT loc.longitude FROM public.locations loc WHERE loc.alert_id = a.id ORDER BY loc.recorded_at DESC LIMIT 1),
        (SELECT notif.longitude FROM public.notifications notif WHERE notif.alert_id = a.id AND notif.longitude IS NOT NULL LIMIT 1),
        CASE WHEN a.user_id = v_caller THEN p_lng ELSE NULL END
      ) AS raw_lng,
      (a.user_id = v_caller) AS is_own,
      EXISTS (
        SELECT 1 FROM public.emergency_contacts ec
        WHERE (
          (ec.user_id = a.user_id AND ec.contact_user_id = v_caller)
          OR
          (ec.user_id = v_caller AND ec.contact_user_id = a.user_id)
        )
        AND (ec.status = 'accepted' OR ec.status IS NULL)
      ) AS is_contact,
      EXISTS (
        SELECT 1 FROM public.community_responders cr
        WHERE cr.alert_id = a.id
          AND cr.responder_id = v_caller
          AND cr.status != 'cancelled'
      ) AS is_responder
    FROM public.alerts a
    WHERE a.status = 'active'
      AND a.created_at >= v_cutoff
  ),
  filtered_alerts AS (
    SELECT
      ca.id,
      ca.user_id,
      ca.type,
      ca.created_at,
      ca.is_own,
      ca.is_contact,
      ca.is_responder,
      -- Privacy gating for coordinates:
      -- Exact coords if: own alert, contact, or confirmed responder
      -- Coarse coords (4 decimals / ~11m) if community member pre-respond
      CASE
        WHEN ca.is_own OR ca.is_contact OR ca.is_responder THEN ca.raw_lat
        ELSE round(ca.raw_lat::numeric, 4)::double precision
      END AS final_lat,
      CASE
        WHEN ca.is_own OR ca.is_contact OR ca.is_responder THEN ca.raw_lng
        ELSE round(ca.raw_lng::numeric, 4)::double precision
      END AS final_lng
    FROM candidate_alerts ca
    WHERE ca.raw_lat IS NOT NULL
      AND ca.raw_lng IS NOT NULL
  )
  SELECT
    fa.id,
    fa.type,
    fa.final_lat AS latitude,
    fa.final_lng AS longitude,
    CASE
      WHEN fa.is_own THEN 0.0::double precision
      WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL THEN
        public.haversine_meters(p_lat, p_lng, fa.final_lat, fa.final_lng)
      ELSE 0.0::double precision
    END AS distance_meters,
    fa.created_at,
    -- Sender name gating:
    CASE
      WHEN fa.is_own THEN 'You'
      WHEN fa.is_contact OR fa.is_responder THEN COALESCE(pr.full_name, 'Contact in Need')
      ELSE COALESCE(NULLIF(split_part(pr.full_name, ' ', 1), ''), 'Someone in Need')
    END AS sender_name,
    fa.is_own
  FROM filtered_alerts fa
  LEFT JOIN public.profiles pr ON pr.id = fa.user_id
  WHERE (
    fa.is_own
    OR (
      p_lat IS NOT NULL
      AND p_lng IS NOT NULL
      AND public.haversine_meters(p_lat, p_lng, fa.final_lat, fa.final_lng) <= p_radius_meters
    )
  )
  ORDER BY
    fa.is_own DESC,
    distance_meters ASC;
END;
$$;

COMMENT ON FUNCTION public.get_radar_alerts IS
  'Returns active alerts visible on the Safety Radar within radius. '
  'Combines user own SOS, contact alerts, and community broadcasts. '
  'Enforces 24h cutoff, status=active, and privacy-gated coordinates.';

-- Grant execute permissions to authenticated users
GRANT EXECUTE ON FUNCTION public.get_radar_alerts(double precision, double precision, double precision) TO authenticated;

-- Also allow confirmed responders to read location breadcrumbs for active alerts
DROP POLICY IF EXISTS "Responders can view active alert locations" ON public.locations;
CREATE POLICY "Responders can view active alert locations"
  ON public.locations
  FOR SELECT
  TO authenticated
  USING (
    public.is_community_responder(alert_id, auth.uid())
  );
