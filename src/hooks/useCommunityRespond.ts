import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { getMediaType } from '../utils/mediaUtils';

// ── Types ─────────────────────────────────────────────────────────────────────

/** Strict union matching the CHECK constraint in the alerts table. */
export type AlertType = 'sos' | 'medical' | 'police' | 'fire';

/** Strict union matching the alerts.status column values. */
export type AlertStatus = 'active' | 'cancelled' | 'resolved';

/** Strict union matching the community_responders.status CHECK constraint. */
export type ResponderStatus = 'on_the_way' | 'arrived' | 'cancelled';

/**
 * Details returned by get_community_alert_details().
 *
 * Phase 1 (pre-respond):  firstName is set; all other sensitive fields are null.
 * Phase 2 (post-respond): fullName, latitude, longitude, description, audioUrls are populated.
 *
 * `isResponder` is the single source of truth — derived strictly from the server.
 */
export type AlertDetails = {
  firstName:      string;
  fullName:       string | null;   // null until confirmed responder or owner
  latitude:       number | null;   // null until confirmed responder or owner
  longitude:      number | null;   // null until confirmed responder or owner
  description:    string | null;   // null until confirmed responder or owner
  type:           AlertType;
  status:         AlertStatus;
  isResponder:    boolean;         // server-authoritative; drives Phase 1/2 UI
  responderCount: number;
  /** All audio chunk URLs recorded during the SOS, ordered oldest→newest. Phase 2 only. */
  audioUrls:      string[];
  /** Latest single audio clip URL (for backward compatibility). */
  audioUrl?:      string | null;
};

/**
 * Result codes from the respond_to_community_alert() atomic RPC.
 * Mirrors the DB function's return values exactly.
 */
export type RespondResult =
  | 'ok'                // registered successfully
  | 'already_responded' // was already registered (re-fetched successfully)
  | 'alert_inactive'    // alert was cancelled/resolved before the tap
  | 'self_respond'      // caller is the alert owner — not permitted
  | 'error';            // unexpected error

// ── Hook ──────────────────────────────────────────────────────────────────────

/**
 * Manages the Responder-Gated Disclosure flow for community alerts.
 *
 * Flow:
 *   1. On mount: call fetchDetails(alertId)  →  Phase 1 data (first name, count, etc.)
 *   2. User taps "I'm Responding": call respond(alertId)  →  re-fetches, Phase 2 unlocked
 *   3. User taps "Cancel": call updateStatus(alertId, 'cancelled')  →  revokes access
 */
export function useCommunityRespond() {
  const [loading, setLoading]               = useState(false);
  const [respondLoading, setRespondLoading] = useState(false);
  const [details, setDetails]               = useState<AlertDetails | null>(null);
  const [error, setError]                   = useState<string | null>(null);

  const mountedRef = useRef(true);
  const inFlightPromiseRef = useRef<Promise<AlertDetails | null> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /**
   * Fetch alert details (gated by whether the caller is a confirmed responder).
   * Safe to call multiple times — always reflects current server state.
   */
  const fetchDetails = useCallback(async (alertId: string, options?: { silent?: boolean }): Promise<AlertDetails | null> => {
    if (!alertId) return null;

    // Drop overlapping background polls to conserve bandwidth on slow connections
    if (options?.silent && inFlightPromiseRef.current) {
      return null;
    }

    // If an earlier foreground fetch is currently in-flight, wait for it to finish
    if (inFlightPromiseRef.current) {
      try {
        await inFlightPromiseRef.current;
      } catch {
        // Continue to fresh fetch even if previous one errored
      }
    }

    const executeFetch = async (): Promise<AlertDetails | null> => {
      if (!options?.silent && mountedRef.current) {
        setLoading(true);
        setError(null);
      }
      try {
        const { data, error: rpcErr } = await supabase.rpc('get_community_alert_details', {
          p_alert_id: alertId,
        });

        if (!rpcErr && data) {
          const row = Array.isArray(data) ? data[0] : data;
          if (row) {
            let lat = typeof row.latitude === 'number' ? row.latitude : null;
            let lng = typeof row.longitude === 'number' ? row.longitude : null;
            const isResp = Boolean(row.is_responder);
            const rpcAudio = typeof row.audio_url === 'string' && row.audio_url.trim() ? row.audio_url.trim() : null;

            // Coordinate hydration: if alert row lacks coords, hydrate from
            // the user's own notification row (or breadcrumb if responder)
            if (lat == null || lng == null) {
              const { data: notif } = await supabase
                .from('notifications')
                .select('latitude, longitude')
                .eq('alert_id', alertId)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (notif?.latitude != null && notif?.longitude != null) {
                lat = notif.latitude;
                lng = notif.longitude;
              } else if (isResp) {
                const { data: loc } = await supabase
                  .from('locations')
                  .select('latitude, longitude')
                  .eq('alert_id', alertId)
                  .order('recorded_at', { ascending: false })
                  .limit(1)
                  .maybeSingle();
                if (loc?.latitude != null && loc?.longitude != null) {
                  lat = loc.latitude;
                  lng = loc.longitude;
                }
              }
            }

            // Prefer server-returned audio_urls array; fall back cleanly if unavailable
            let audioUrls: string[] = [];
            if (isResp) {
              if (Array.isArray(row.audio_urls)) {
                audioUrls = (row.audio_urls as string[])
                  .filter((p) => typeof p === 'string' && p.trim().length > 0)
                  .sort();
              } else if (row.audio_urls === undefined) {
                const { data: alertMedia } = await supabase
                  .from('alerts')
                  .select('media_paths')
                  .eq('id', alertId)
                  .maybeSingle();

                if (Array.isArray(alertMedia?.media_paths)) {
                  audioUrls = (alertMedia.media_paths as string[])
                    .filter((p: string) => typeof p === 'string' && getMediaType(p) === 'audio')
                    .sort();
                }
              }

              if (audioUrls.length === 0 && rpcAudio) {
                audioUrls = [rpcAudio];
              }
            }

            const latestAudio = audioUrls.length > 0 ? audioUrls[audioUrls.length - 1] : rpcAudio;

            const result: AlertDetails = {
              firstName:      coerceName(row.first_name),
              fullName:       row.full_name   ?? null,
              latitude:       lat,
              longitude:      lng,
              description:    row.description ?? null,
              type:           (row.type   as AlertType)   ?? 'sos',
              status:         (row.status as AlertStatus) ?? 'active',
              isResponder:    isResp,
              responderCount: Number(row.responder_count ?? 0),
              audioUrls:      isResp ? audioUrls : [],
              audioUrl:       isResp ? latestAudio : null,
            };

            if (mountedRef.current) {
              setDetails(result);
            }
            return result;
          }
        }

        if (mountedRef.current && !options?.silent) {
          setError('This alert could not be found or is no longer accessible.');
        }
        return null;
      } catch (err) {
        console.warn('[useCommunityRespond] fetchDetails unexpected error:', err);
        if (mountedRef.current && !options?.silent) {
          setError('Something went wrong. Please check your connection.');
        }
        return null;
      } finally {
        inFlightPromiseRef.current = null;
        if (mountedRef.current && !options?.silent) {
          setLoading(false);
        }
      }
    };

    const promise = executeFetch();
    inFlightPromiseRef.current = promise;
    return promise;
  }, []);

  /**
   * Register the current user as a confirmed community responder for this alert.
   * Server RPC atomically registers the responder and emits the `sos_events` row.
   */
  const respond = useCallback(async (alertId: string): Promise<RespondResult> => {
    if (!alertId) return 'error';
    if (mountedRef.current) {
      setRespondLoading(true);
      setError(null);
    }
    try {
      const { data: rpcResult, error: rpcErr } = await supabase.rpc(
        'respond_to_community_alert',
        { p_alert_id: alertId },
      );

      if (rpcErr || !rpcResult) {
        if (rpcErr) {
          console.warn('[useCommunityRespond] respond RPC failed:', rpcErr.message);
        }
        return 'error';
      }

      const result = rpcResult as RespondResult;
      if (result === 'ok' || result === 'already_responded') {
        await fetchDetails(alertId);
      }
      return result;
    } catch (err) {
      console.warn('[useCommunityRespond] respond unexpected error:', err);
      return 'error';
    } finally {
      if (mountedRef.current) {
        setRespondLoading(false);
      }
    }
  }, [fetchDetails]);

  /**
   * Update the responder's status.
   * Cancelling immediately revokes gated fields (coords, audioUrl, full name).
   */
  const updateStatus = useCallback(async (
    alertId: string,
    newStatus: ResponderStatus,
  ): Promise<boolean> => {
    if (!alertId) return false;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) return false;

      const { error: updateErr } = await supabase
        .from('community_responders')
        .update({ status: newStatus })
        .eq('alert_id', alertId)
        .eq('responder_id', session.user.id);

      if (updateErr) {
        console.warn('[useCommunityRespond] updateStatus DB error:', updateErr.message);
        return false;
      }

      if (newStatus === 'cancelled') {
        const { data: profile } = await supabase
          .from('profiles')
          .select('full_name')
          .eq('id', session.user.id)
          .maybeSingle();
        const responderName = profile?.full_name?.trim() || 'A community member';

        const { error: eventErr } = await supabase.from('sos_events').insert({
          alert_id: alertId,
          event_type: 'responder_cancelled',
          message: `${responderName} had to cancel their response.`,
          actor_id: session.user.id,
        });
        if (eventErr) {
          console.warn('[useCommunityRespond] responder_cancelled event error:', eventErr.message);
        }
      }

      if (mountedRef.current) {
        setDetails((prev) => {
          if (!prev) return prev;
          if (newStatus === 'cancelled') {
            return {
              ...prev,
              isResponder:    false,
              fullName:       null,
              latitude:       null,
              longitude:      null,
              description:    null,
              audioUrls:      [],
              audioUrl:       null,
              responderCount: Math.max(0, prev.responderCount - 1),
            };
          }
          return { ...prev, isResponder: true };
        });
      }

      return true;
    } catch (err) {
      console.warn('[useCommunityRespond] updateStatus unexpected error:', err);
      return false;
    }
  }, []);

  return useMemo(() => ({
    loading,
    respondLoading,
    details,
    error,
    fetchDetails,
    respond,
    updateStatus,
  }), [loading, respondLoading, details, error, fetchDetails, respond, updateStatus]);
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/** Safely coerces a DB first_name to a non-empty string. */
function coerceName(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return 'Someone';
}
