import * as Location from 'expo-location';
import { matchLga, matchState } from '../lib/area';
import { supabase } from '../lib/supabase';
import { getDistanceMeters } from './location';

export interface ResolvedAreaCodes {
  stateCode: string | null;
  lgaCode: string | null;
  reason?: string;
}

const PRESENCE_SYNC_MIN_MOVE_METERS = 200;
const PRESENCE_SYNC_MAX_AGE_MS = 5 * 60 * 1000;

let lastSyncedPresence: { userId: string; lat: number; lng: number; syncedAt: number } | null = null;
let syncInFlight: Promise<void> | null = null;

/**
 * Syncs the current user's coarse coordinates (~110m precision) to the
 * RLS-locked `user_presence_locations` table so radius-based community alerts
 * work across LGA borders without exposing location on `profiles`.
 * Throttled by movement (>= 200m) and time (>= 5 min) unless `force` is true.
 */
export async function syncPresenceLocation(
  latitude: number,
  longitude: number,
  options?: { force?: boolean },
): Promise<void> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return;

  if (syncInFlight) {
    await syncInFlight;
    return;
  }

  const runSync = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) return;

      const coarseLat = Math.round(latitude * 1000) / 1000;
      const coarseLng = Math.round(longitude * 1000) / 1000;
      const now = Date.now();

      if (!options?.force && lastSyncedPresence && lastSyncedPresence.userId === userId) {
        const moved = getDistanceMeters(lastSyncedPresence.lat, lastSyncedPresence.lng, coarseLat, coarseLng);
        const age = now - lastSyncedPresence.syncedAt;
        if (moved < PRESENCE_SYNC_MIN_MOVE_METERS && age < PRESENCE_SYNC_MAX_AGE_MS) {
          return;
        }
      }

      const { error } = await supabase
        .from('user_presence_locations')
        .upsert(
          { user_id: userId, coarse_lat: coarseLat, coarse_lng: coarseLng },
          { onConflict: 'user_id' },
        );

      if (error) {
        console.warn('[presence] could not sync coarse location:', error.message);
      } else {
        lastSyncedPresence = { userId, lat: coarseLat, lng: coarseLng, syncedAt: now };
      }
    } catch (err) {
      console.warn('[presence] sync exception:', err);
    } finally {
      syncInFlight = null;
    }
  };

  syncInFlight = runSync();
  await syncInFlight;
}

type GazetteerRow = { code: string; name: string };

let cachedStates: GazetteerRow[] | null = null;
const cachedLgasByState = new Map<string, GazetteerRow[]>();

async function getStates(): Promise<GazetteerRow[] | null> {
  if (cachedStates) return cachedStates;
  const { data: states, error: statesErr } = await supabase
    .from('ng_states')
    .select('code, name');
  if (statesErr || !states) return null;
  cachedStates = states;
  return states;
}

async function getLgas(stateCode: string): Promise<GazetteerRow[]> {
  const cached = cachedLgasByState.get(stateCode);
  if (cached) return cached;
  const { data: lgas } = await supabase
    .from('ng_lgas')
    .select('code, name')
    .eq('state_code', stateCode);
  const rows = lgas ?? [];
  if (rows.length > 0) {
    cachedLgasByState.set(stateCode, rows);
  }
  return rows;
}

/**
 * Resolves Nigerian state and LGA codes from a coordinate pair using device
 * reverse-geocoding matched against the gazetteer tables.
 */
export async function resolveAreaFromCoords(
  latitude: number,
  longitude: number,
): Promise<ResolvedAreaCodes> {
  try {
    const [place] = await Location.reverseGeocodeAsync({ latitude, longitude });
    if (!place) {
      return { stateCode: null, lgaCode: null, reason: 'no geocode result' };
    }

    const states = await getStates();
    if (!states) {
      return { stateCode: null, lgaCode: null, reason: 'state list' };
    }

    const stateCode = matchState(place.region, states) ?? matchState(place.city, states);
    if (!stateCode) {
      return { stateCode: null, lgaCode: null, reason: 'unmatched region' };
    }

    let lgaCode: string | null = null;
    if (place.subregion) {
      const lgas = await getLgas(stateCode);
      lgaCode = matchLga(place.subregion, lgas);
    }

    return { stateCode, lgaCode };
  } catch {
    return { stateCode: null, lgaCode: null, reason: 'exception' };
  }
}

/**
 * Persists the user's last resolved state/LGA on their profile so area-targeted
 * notifications and feeds know which LGA they belong to.
 */
export async function syncProfileArea(
  userId: string,
  stateCode: string | null,
  lgaCode: string | null,
): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({
      last_state_code: stateCode,
      last_lga_code: lgaCode,
      area_updated_at: new Date().toISOString(),
    })
    .eq('id', userId);

  if (error) {
    console.warn('[area] could not save area to profile', error);
  }
}
