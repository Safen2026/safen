/**
 * useRadarAlerts.ts
 *
 * Fetches active community-broadcast alerts near the user's location and
 * streams real-time updates via Supabase Realtime + fast background heartbeat.
 *
 * Guaranteed Live Updates:
 *  1. Server RPC: calls get_radar_alerts (bidirectional contacts + nearby 5km).
 *  2. Realtime WebSocket: listens on 'safety-radar-channel' broadcast & postgres_changes.
 *  3. In-App Notification Hook: listens to radarEvents bus for instant local wakeups.
 *  4. Heartbeat Poll: 4-second background check ensures pins drop automatically
 *     even if WebSockets temporarily disconnect.
 */

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import { supabase } from '../lib/supabase';
import { radarEvents } from '../lib/events';

// ── Types ──────────────────────────────────────────────────────────────────────

export type AlertType = 'sos' | 'medical' | 'police' | 'fire';

export interface RadarAlert {
  id: string;
  type: AlertType;
  latitude: number;
  longitude: number;
  /** Distance from the current user in metres */
  distanceMeters: number;
  createdAt: string;
  senderName: string | null;
  /** True if this alert was triggered by the logged-in user */
  isOwn: boolean;
}

export interface Breadcrumb {
  latitude: number;
  longitude: number;
  timestamp: string;
}

interface UseRadarAlertsOptions {
  /** User's current latitude. Pass null while location is loading. */
  latitude: number | null;
  /** User's current longitude. Pass null while location is loading. */
  longitude: number | null;
  /** Radius in metres to fetch nearby alerts. Defaults to 5000 (5 km). */
  radiusMeters?: number;
}

interface UseRadarAlertsResult {
  alerts: RadarAlert[];
  loading: boolean;
  error: string | null;
  selectedAlertId: string | null;
  setSelectedAlertId: (id: string | null) => void;
  breadcrumbs: Breadcrumb[];
  breadcrumbsLoading: boolean;
  refresh: () => void;
}

// ── Constants ──────────────────────────────────────────────────────────────────

const DEFAULT_RADIUS_METERS = 5000;
const REALTIME_CHANNEL = 'safety-radar-channel';
const HEARTBEAT_POLL_INTERVAL_MS = 4000;

// ── Hook ───────────────────────────────────────────────────────────────────────

export function useRadarAlerts({
  latitude,
  longitude,
  radiusMeters = DEFAULT_RADIUS_METERS,
}: UseRadarAlertsOptions): UseRadarAlertsResult {
  const [alerts, setAlerts] = useState<RadarAlert[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([]);
  const [breadcrumbsLoading, setBreadcrumbsLoading] = useState(false);

  // Keep stable ref for selected alert to avoid stale state in callbacks
  const selectedAlertIdRef = useRef(selectedAlertId);
  selectedAlertIdRef.current = selectedAlertId;

  const hasLoadedOnceRef = useRef(false);

  // ── Fetch active nearby alerts via get_radar_alerts RPC ──────────────────────

  const fetchAlerts = useCallback(
    async (isSilent = false) => {
      if (latitude == null || longitude == null) return;

      // Only show full loading spinner on initial cold fetch
      if (!isSilent && !hasLoadedOnceRef.current) {
        setLoading(true);
      }
      setError(null);

      try {
        const { data, error: rpcError } = await supabase.rpc('get_radar_alerts', {
          p_lat: latitude,
          p_lng: longitude,
          p_radius_meters: radiusMeters,
        });

        if (rpcError) {
          console.warn('[useRadarAlerts] get_radar_alerts RPC error:', rpcError.message);
          setError('Could not load nearby alerts.');
          return;
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const parsed: RadarAlert[] = (data ?? []).map((row: any) => ({
          id: row.id,
          type: (row.type ?? 'sos') as AlertType,
          latitude: Number(row.latitude),
          longitude: Number(row.longitude),
          distanceMeters: Math.round(Number(row.distance_meters ?? 0)),
          createdAt: row.created_at,
          senderName: row.sender_name ?? 'Community Member',
          isOwn: Boolean(row.is_own),
        }));

        hasLoadedOnceRef.current = true;

        // If the selected alert was cancelled or resolved, clear selection
        if (selectedAlertIdRef.current && !parsed.some((a) => a.id === selectedAlertIdRef.current)) {
          setSelectedAlertId(null);
        }

        setAlerts(parsed);
      } catch (err) {
        console.warn('[useRadarAlerts] unexpected error:', err);
        setError('Something went wrong loading the radar.');
      } finally {
        setLoading(false);
      }
    },
    [latitude, longitude, radiusMeters]
  );

  // ── Fetch breadcrumbs for selected alert ─────────────────────────────────────

  const fetchBreadcrumbs = useCallback(async (alertId: string) => {
    setBreadcrumbsLoading(true);
    setBreadcrumbs([]);

    try {
      const { data, error: fetchError } = await supabase
        .from('locations')
        .select('latitude, longitude, recorded_at')
        .eq('alert_id', alertId)
        .order('recorded_at', { ascending: true })
        .limit(200);

      if (fetchError) {
        console.warn('[useRadarAlerts] breadcrumbs fetch error:', fetchError.message);
        return;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setBreadcrumbs(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (data ?? []).map((r: any) => ({
          latitude: Number(r.latitude),
          longitude: Number(r.longitude),
          timestamp: r.recorded_at,
        }))
      );
    } catch (err) {
      console.warn('[useRadarAlerts] breadcrumbs unexpected error:', err);
    } finally {
      setBreadcrumbsLoading(false);
    }
  }, []);

  // ── Effect 1: fetch on location change / initial mount ───────────────────────

  useEffect(() => {
    fetchAlerts(false);
  }, [fetchAlerts]);

  // ── Effect 2: In-App Event Bus (fires when local notification arrives) ────────

  useEffect(() => {
    const unsub = radarEvents.onRefresh(() => {
      fetchAlerts(true);
    });
    return unsub;
  }, [fetchAlerts]);

  // ── Effect 3: AppState change (foreground refresh) ───────────────────────────

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        fetchAlerts(true);
      }
    });
    return () => {
      sub.remove();
    };
  }, [fetchAlerts]);

  // ── Effect 4: Fast Heartbeat Poller (guarantees auto-drop within 4s) ──────────

  useEffect(() => {
    if (latitude == null || longitude == null) return;

    const intervalId = setInterval(() => {
      if (AppState.currentState === 'active') {
        fetchAlerts(true);
      }
    }, HEARTBEAT_POLL_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [latitude, longitude, fetchAlerts]);

  // ── Effect 5: Supabase Realtime (WebSocket Broadcast & Postgres Changes) ─────

  useEffect(() => {
    if (latitude == null || longitude == null) return;

    const channel = supabase
      .channel(REALTIME_CHANNEL)
      // Peer-to-peer WebSocket broadcast (instant <200ms)
      .on('broadcast', { event: 'radar_ping' }, () => {
        fetchAlerts(true);
      })
      // Postgres changes on alerts table
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'alerts',
        },
        () => {
          fetchAlerts(true);
        }
      )
      // Postgres changes on notifications table
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
        },
        () => {
          fetchAlerts(true);
        }
      )
      // Postgres changes on responders table
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'community_responders',
        },
        () => {
          fetchAlerts(true);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [latitude, longitude, fetchAlerts]);

  // ── Effect 6: fetch breadcrumbs when selected alert changes ──────────────────

  useEffect(() => {
    if (!selectedAlertId) {
      setBreadcrumbs([]);
      return;
    }
    fetchBreadcrumbs(selectedAlertId);
  }, [selectedAlertId, fetchBreadcrumbs]);

  const refresh = useCallback(() => fetchAlerts(false), [fetchAlerts]);

  return useMemo(() => ({
    alerts,
    loading,
    error,
    selectedAlertId,
    setSelectedAlertId,
    breadcrumbs,
    breadcrumbsLoading,
    refresh,
  }), [alerts, loading, error, selectedAlertId, breadcrumbs, breadcrumbsLoading, refresh]);
}
