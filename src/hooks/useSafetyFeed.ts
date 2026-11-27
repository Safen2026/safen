import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import * as Location from 'expo-location';
import { resolveAreaFromCoords, syncProfileArea, syncPresenceLocation } from '../utils/areaResolver';
import { fetchAreaFeed, type AreaRef, type FeedRow } from '../lib/feed';
import { supabase } from '../lib/supabase';

/**
 * Resolves the user's state/LGA from the device, then reads the ranked feed.
 *
 * Denied permission is a normal path, not an error: no location simply means
 * the national feed.
 */
export function useSafetyFeed(limit = 20) {
  const [items, setItems]             = useState<FeedRow[]>([]);
  const [loading, setLoading]         = useState(true);
  const [refreshing, setRefreshing]   = useState(false);
  const [error, setError]             = useState<string | null>(null);
  const [isNationalOnly, setNational] = useState(false);

  const area = useRef<AreaRef>({ stateCode: null, lgaCode: null, lat: null, lng: null });
  const hasMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);

  const resolveArea = useCallback(async () => {
    const national = (reason: string, detail?: unknown) => {
      console.warn(`[feed] national fallback: ${reason}`, detail ?? '');
      setNational(true);
    };

    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== 'granted') { national('permission', status); return; }

      const pos = (await Location.getLastKnownPositionAsync({ maxAge: 60000 }).catch(() => null))
        ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      if (!pos) { national('no position'); return; }

      // Record coordinates before reverse-geocoding: community incidents match
      // by distance, so they still work even if the state lookup fails.
      area.current.lat = pos.coords.latitude;
      area.current.lng = pos.coords.longitude;
      void syncPresenceLocation(pos.coords.latitude, pos.coords.longitude);

      const resolved = await resolveAreaFromCoords(pos.coords.latitude, pos.coords.longitude);
      if (!resolved.stateCode) {
        national(resolved.reason ?? 'unmatched region');
        return;
      }

      area.current.stateCode = resolved.stateCode;
      area.current.lgaCode = resolved.lgaCode;
      setNational(false);

      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        void syncProfileArea(session.user.id, area.current.stateCode, area.current.lgaCode);
      }
    } catch (e) {
      national('exception', e);
    }
  }, []);

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const rows = await fetchAreaFeed(area.current, limit);
      hasMoreRef.current = rows.length >= limit;
      setItems(rows);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the feed');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [limit]);

  const refresh = useCallback(async () => {
    await resolveArea();
    await load('refresh');
  }, [resolveArea, load]);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  const loadMore = useCallback(async () => {
    const currentItems = itemsRef.current;
    if (currentItems.length === 0 || !hasMoreRef.current || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const before = currentItems[currentItems.length - 1].occurred_at;
    try {
      const more = await fetchAreaFeed(area.current, limit, before);
      if (more.length < limit) {
        hasMoreRef.current = false;
      }
      if (more.length > 0) {
        setItems((prev) => {
          const existingIds = new Set(prev.map((row) => `${row.kind}-${row.id}`));
          const unique = more.filter((row) => !existingIds.has(`${row.kind}-${row.id}`));
          return unique.length > 0 ? [...prev, ...unique] : prev;
        });
      }
    } catch {
      // Keep the current page.
    } finally {
      loadingMoreRef.current = false;
    }
  }, [limit]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await resolveArea();
      if (!cancelled) await load('initial');
    })();

    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedReload = () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => { void load('refresh'); }, 2000);
    };

    const channelId = `news_items_feed_${Math.random().toString(36).substring(7)}`;
    const channel = supabase
      .channel(channelId)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'news_items' },
        debouncedReload)
      .subscribe();

    return () => {
      cancelled = true;
      if (reloadTimer) clearTimeout(reloadTimer);
      void supabase.removeChannel(channel);
    };
  }, [resolveArea, load]);

  return useMemo(() => ({
    items,
    loading,
    refreshing,
    isNationalOnly,
    error,
    refresh,
    loadMore,
  }), [items, loading, refreshing, isNationalOnly, error, refresh, loadMore]);
}
