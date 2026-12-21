import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, getAuthSessionWithOfflineFallback } from '../lib/supabase';
import { getCachedAcceptedContacts } from '../lib/contactCache';
import type { PostgrestError } from '@supabase/supabase-js';
import {
  notifyEmergencyContacts,
  notifySosCancelled,
  notifyCommunityNearby,
} from '../lib/notifications';
import {
  isOnline,
  sendEmergencySms,
} from '../lib/emergencySms';
import { useSession } from '../context/SessionContext';
import { getUserDisplayName } from '../utils/userUtils';
import {
  type BroadcastScope,
  getStoredBroadcastScope,
  setStoredBroadcastScope,
  COMMUNITY_RADIUS_KM,
} from '../utils/broadcastScope';
import {
  startBackgroundLocationTracking,
  stopBackgroundLocationTracking,
  isBackgroundLocationTrackingActive,
} from '../services/backgroundLocation';

export type AlertType = 'sos' | 'medical' | 'police' | 'fire';

/** 'ok' = online flow succeeded; 'sms' = offline fallback fired; 'no_contacts' = offline but no contacts cached; false = hard failure */
export type AlertResult = 'ok' | 'sms' | 'no_contacts' | false;

export type ActiveAlert = {
  id: string;
  /** Who raised it. The alert outlives a lost session, so the next user may be someone else. */
  userId: string;
  type: AlertType;
  scope: BroadcastScope;
};

/**
 * How often (ms) to push a fresh location update to the alerts row
 * while an SOS is active and the app is in the foreground.
 */
const LOCATION_UPDATE_INTERVAL_MS = 30_000;

export function useAlert() {
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [activeAlert, setActiveAlert] = useState<ActiveAlert | null>(null);
  const [broadcastScope, setBroadcastScopeState] = useState<BroadcastScope>('both');
  const [isEscalating, setIsEscalating] = useState(false);
  const isTriggeringRef = useRef(false);
  const activeAlertRef = useRef(activeAlert);
  activeAlertRef.current = activeAlert;
  const sessionUserId = useSession()?.user?.id;

  // Load user's default broadcast scope preference from storage
  useEffect(() => {
    let isMounted = true;
    getStoredBroadcastScope().then((scope) => {
      if (isMounted) setBroadcastScopeState(scope);
    });
    return () => { isMounted = false; };
  }, []);

  const setBroadcastScope = useCallback(async (scope: BroadcastScope) => {
    setBroadcastScopeState(scope);
    await setStoredBroadcastScope(scope);
  }, []);

  // Re-hydrate any active alert from the DB at app start and whenever a user signs in.
  useEffect(() => {
    if (!sessionUserId || activeAlertRef.current?.userId === sessionUserId) return;
    let isMounted = true;
    const fetchActiveAlert = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (user?.id !== sessionUserId) return;

      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

      let { data, error: fetchErr } = await supabase
        .from('alerts')
        .select('id, type, broadcast_scope')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .gte('created_at', twentyFourHoursAgo)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      // Fallback if remote schema lacks broadcast_scope during partial rollout
      if (fetchErr && isMissingColumnError(fetchErr, 'broadcast_scope')) {
        const legacyRes = await supabase
          .from('alerts')
          .select('id, type')
          .eq('user_id', user.id)
          .eq('status', 'active')
          .gte('created_at', twentyFourHoursAgo)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        data = legacyRes.data ? { ...legacyRes.data, broadcast_scope: null } : null;
      }

      if (isMounted && data) {
        const storedScope = (await AsyncStorage.getItem(`@safen_active_alert_scope_${data.id}`)) as BroadcastScope | null;
        const dbScope = data.broadcast_scope === 'contacts_only' || data.broadcast_scope === 'both'
          ? data.broadcast_scope
          : null;
        const resolvedScope: BroadcastScope = dbScope ?? (storedScope === 'contacts_only' ? 'contacts_only' : 'both');
        // Too late if the user changed, or an SOS was sent or is being sent.
        if (!isMounted || isTriggeringRef.current) return;
        const { id, type } = data;
        setActiveAlert((prev) => prev ?? { id, userId: user.id, type: type as AlertType, scope: resolvedScope });
      }
    };
    fetchActiveAlert();
    return () => { isMounted = false; };
  }, [sessionUserId]);

  // Drop an alert left in memory by another user, or triggerAlert would treat
  // the new user's SOS as already active and send nothing.
  useEffect(() => {
    if (activeAlert && sessionUserId && sessionUserId !== activeAlert.userId) setActiveAlert(null);
  }, [activeAlert, sessionUserId]);

  // ── Live location tracking (foreground & background) ─────────────────────
  // While an SOS is active, continuously push coordinates and log breadcrumbs
  // via expo-task-manager background service even if the app is backgrounded.
  useEffect(() => {
    if (!activeAlert) {
      stopBackgroundLocationTracking();
      return;
    }

    startBackgroundLocationTracking(activeAlert.id);

    // Foreground fallback: push a fresh location reading every 30s.
    // We skip the DB write if the background task is already running to avoid
    // writing the same coordinates twice (background fires every 15s).
    const intervalId = setInterval(async () => {
      try {
        const bgActive = await isBackgroundLocationTrackingActive();
        if (bgActive) return; // background task handles it — nothing to do

        const position = await Location.getLastKnownPositionAsync();
        if (!position) return;

        supabase
          .from('alerts')
          .update({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          })
          .eq('id', activeAlert.id)
          .then(({ error }) => {
            if (error) console.warn('[useAlert] location update failed:', error.message);
          });
      } catch (err) {
        console.warn('[useAlert] location refresh error:', err);
      }
    }, LOCATION_UPDATE_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [activeAlert]);

  // ── Location helper ──────────────────────────────────────────────────────
  const getLocation = useCallback(async (): Promise<{ latitude: number; longitude: number } | null> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return null;

      let location = await Location.getLastKnownPositionAsync({ maxAge: 20000 }).catch(() => null);
      if (!location) {
        // Fast timeout (4s) for offline SOS so it doesn't hang before routing to SMS
        const fetchPromise = Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000));
        const freshLocation = await Promise.race([fetchPromise, timeoutPromise]);

        if (freshLocation) location = freshLocation;
      }
      if (!location) return null;

      return {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      };
    } catch (e) {
      console.warn('Location fetch failed:', e);
      return null;
    }
  }, []);

  // ── Main trigger ─────────────────────────────────────────────────────────
  const triggerAlert = useCallback(async (
    type: AlertType,
    description?: string,
    customScope?: BroadcastScope,
  ): Promise<AlertResult> => {
    // Idempotency guard: if an alert is already active (either from a fresh trigger
    // or restored from the DB after a force-close / restart), do NOT create a new
    // alert row or re-notify contacts. Just surface the existing session.
    // This prevents the "5 force-closes = 5 notifications" bug.
    if (activeAlert || isTriggeringRef.current) return 'ok';
    isTriggeringRef.current = true;

    const effectiveScope = customScope ?? broadcastScope;

    setLoading(true);
    setLoadingMessage('Checking connectivity and location...');

    try {
      const session = await getAuthSessionWithOfflineFallback();
      const user = session?.user;
      if (!user) {
        return false;
      }

      // 1. FAST LOCATION + CONNECTIVITY CHECK (Run in parallel for speed)
      const [coords, online] = await Promise.all([
        getLocation(),
        isOnline()
      ]);

      // ── OFFLINE PATH (Zero Supabase Network Calls) ──────────────────────
      if (!online) {
        setLoadingMessage('Network unavailable. Preparing SMS fallback...');

        // Read from the local contact cache. Written by useContacts every time
        // the contacts list is fetched successfully while online.
        const smsContacts = await getCachedAcceptedContacts(user.id);

        if (smsContacts.length === 0) {
          console.warn('[useAlert] Offline SMS skipped: no accepted contacts found in cache.');
          return 'no_contacts';
        }

      // Use cached user metadata for sender name to avoid any network call.
      const senderName = getUserDisplayName(user, null);

      await new Promise(r => setTimeout(r, 400)); // Brief UI feedback before SMS composer opens
      setLoading(false);
      setLoadingMessage(null);

      const result = await sendEmergencySms(smsContacts, senderName, coords, type, description);
      if (!result.success) {
        console.warn('[useAlert] sendEmergencySms failed:', result.reason);
      }
      return result.success ? 'sms' : false;
    }

    // ── ONLINE PATH ──────────────────────────────────────────────────────
    setLoadingMessage('Activating SOS protocol...');

    const corePayload: AlertInsertPayload = {
      user_id: user.id,
      type,
      status: 'active',
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
    };
    const trimmedDesc = description?.trim();

    let res = await insertAlertRow({
      ...corePayload,
      broadcast_scope: effectiveScope,
      ...(trimmedDesc ? { description: trimmedDesc } : {}),
    });

    // Retry without description if an optional description insert fails
    if (!res.data && trimmedDesc) {
      if (res.error) {
        console.warn('[useAlert] Description insert failed, retrying without description:', res.error.message);
      }
      res = await insertAlertRow({
        ...corePayload,
        broadcast_scope: effectiveScope,
      });
    }

    // Emergency resilience: never block SOS if broadcast_scope column is missing
    if (!res.data && res.error && isMissingColumnError(res.error, 'broadcast_scope')) {
      console.warn('[useAlert] broadcast_scope column missing in DB, retrying core SOS insert:', res.error.message);
      res = await insertAlertRow({
        ...corePayload,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
      });
      if (!res.data && trimmedDesc) {
        res = await insertAlertRow(corePayload);
      }
    }

    const { data, error } = res;

    setLoading(false);
    setLoadingMessage(null);
    if (error || !data) {
      if (error) {
        console.error('[useAlert] Failed to activate SOS in DB:', error.message, error.details, error.hint);
      }
      return false;
    }

    // Store active alert scope for session continuity across app restarts
    await AsyncStorage.setItem(`@safen_active_alert_scope_${data.id}`, effectiveScope).catch((err) => {
      console.warn('[useAlert] Failed to persist alert scope to storage:', err);
    });
    setActiveAlert({ id: data.id, userId: user.id, type, scope: effectiveScope });

    // Insert initial event into the feed (fire-and-forget)
    supabase.from('sos_events').insert({
      alert_id: data.id,
      event_type: 'system',
      message: effectiveScope === 'both'
        ? `Emergency triggered. Alerting contacts and nearby community (~${COMMUNITY_RADIUS_KM}km)...`
        : 'Emergency triggered in discreet mode. Alerting trusted contacts only...',
      actor_id: user.id,
    }).then(({ error: insertErr }) => {
      if (insertErr) console.warn('Failed to insert initial SOS event:', insertErr);
    });

    // Fan out in-app notifications to contacts (fire-and-forget)
    notifyEmergencyContacts({
      type,
      alertId: data.id,
      latitude: coords?.latitude ?? undefined,
      longitude: coords?.longitude ?? undefined,
      detailsSnippet: description?.trim() ?? undefined,
    });

    // Fan out to nearby community if broadcast scope includes community
    if (effectiveScope === 'both') {
      void notifyCommunityNearby({
        alertId: data.id,
        type,
        latitude: coords?.latitude ?? undefined,
        longitude: coords?.longitude ?? undefined,
        detailsSnippet: description?.trim() ?? undefined,
      });
    }

    // Broadcast instant ping to all nearby devices
    supabase.channel('safety-radar-channel').send({
      type: 'broadcast',
      event: 'radar_ping',
      payload: { alertId: data.id, action: 'created' },
    }).catch(() => {});

      return 'ok';
    } finally {
      isTriggeringRef.current = false;
      setLoading(false);
      setLoadingMessage(null);
    }
  }, [getLocation, activeAlert, broadcastScope]);

  // ── Cancel ───────────────────────────────────────────────────────────────
  const cancelAlert = useCallback(async (): Promise<boolean> => {
    if (!activeAlert) return false;
    setLoading(true);

    const cancelledAlertId = activeAlert.id;
    const hadCommunityBroadcast = activeAlert.scope === 'both';
    const { data: { session } } = await supabase.auth.getSession();
    const actorId = session?.user?.id ?? null;

    const { data: cancelledRows, error } = await supabase
      .from('alerts')
      .update({
        status: 'cancelled',
        resolved_at: new Date().toISOString(),
      })
      .eq('id', cancelledAlertId)
      .select('id');

    setLoading(false);
    // Row-level security hides a row it won't update, without returning an error.
    if (error || !cancelledRows?.length) return false;

    await stopBackgroundLocationTracking();

    // Notify contacts (and nearby community if broadcast) that the emergency has been resolved
    notifySosCancelled({ alertId: cancelledAlertId, hadCommunityBroadcast }).catch(
      (err) => console.warn('[useAlert] cancel notification failed:', err)
    );
    await AsyncStorage.removeItem(`@safen_active_alert_scope_${cancelledAlertId}`).catch((err) => {
      console.warn('[useAlert] Failed to remove alert scope from storage:', err);
    });
    setActiveAlert(null);

    // Insert cancellation event into the feed (fire-and-forget)
    supabase.from('sos_events').insert({
      alert_id: cancelledAlertId,
      event_type: 'system',
      message: 'Emergency resolved and cancelled by user.',
      actor_id: actorId,
    }).then(({ error: insertErr }) => {
      if (insertErr) console.warn('Failed to insert cancellation event:', insertErr);
    });

    // Broadcast instant ping to all nearby devices
    supabase.channel('safety-radar-channel').send({
      type: 'broadcast',
      event: 'radar_ping',
      payload: { alertId: cancelledAlertId, action: 'cancelled' },
    }).catch(() => {});

    return true;
  }, [activeAlert]);

  /** Clears the alert on this device only. It stays active on the server and loads again after sign-in. */
  const forgetActiveAlert = useCallback(() => setActiveAlert(null), []);

  // ── Layer 3: Escalate to Community ──────────────────────────────────────
  const escalateToCommunity = useCallback(async (): Promise<boolean> => {
    if (!activeAlert || activeAlert.scope === 'both') return false;
    setIsEscalating(true);
    try {
      const coords = await getLocation();
      const { error: scopeErr } = await supabase
        .from('alerts')
        .update({
          broadcast_scope: 'both',
          ...(coords ? { latitude: coords.latitude, longitude: coords.longitude } : {}),
        })
        .eq('id', activeAlert.id);

      if (scopeErr) {
        console.warn('[useAlert] Failed to update alert broadcast_scope:', scopeErr.message);
        return false;
      }

      const broadcastRes = await notifyCommunityNearby({
        alertId: activeAlert.id,
        type: activeAlert.type,
        latitude: coords?.latitude ?? undefined,
        longitude: coords?.longitude ?? undefined,
      });
      if (!broadcastRes.ok) {
        return false;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        void supabase.from('sos_events').insert({
          alert_id: activeAlert.id,
          event_type: 'system',
          message: `Alert escalated: Nearby community notified within ~${COMMUNITY_RADIUS_KM}km.`,
          actor_id: session.user.id,
        });
      }

      await AsyncStorage.setItem(`@safen_active_alert_scope_${activeAlert.id}`, 'both').catch((err) => {
        console.warn('[useAlert] Failed to persist escalated scope to storage:', err);
      });
      setActiveAlert((prev) => (prev ? { ...prev, scope: 'both' } : null));

      supabase.channel('safety-radar-channel').send({
        type: 'broadcast',
        event: 'radar_ping',
        payload: { alertId: activeAlert.id, action: 'escalated' },
      }).catch(() => {});

      return true;
    } catch (err) {
      console.warn('[useAlert] escalateToCommunity failed:', err);
      return false;
    } finally {
      setIsEscalating(false);
    }
  }, [activeAlert, getLocation]);

  return useMemo(() => ({
    loading,
    loadingMessage,
    activeAlert,
    broadcastScope,
    setBroadcastScope,
    isEscalating,
    escalateToCommunity,
    triggerAlert,
    cancelAlert,
    forgetActiveAlert,
  }), [
    loading,
    loadingMessage,
    activeAlert,
    broadcastScope,
    setBroadcastScope,
    isEscalating,
    escalateToCommunity,
    triggerAlert,
    cancelAlert,
    forgetActiveAlert,
  ]);
}

type AlertInsertPayload = {
  user_id: string;
  type: AlertType;
  status: string;
  latitude: number | null;
  longitude: number | null;
  broadcast_scope?: BroadcastScope;
  description?: string;
};

async function insertAlertRow(payload: AlertInsertPayload): Promise<{ data: { id: string } | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .from('alerts')
    .insert(payload)
    .select('id')
    .single();
  return { data, error };
}

function isMissingColumnError(err: PostgrestError, column: string): boolean {
  const msg = (err.message ?? '').toLowerCase();
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    (msg.includes(column.toLowerCase()) && (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}
