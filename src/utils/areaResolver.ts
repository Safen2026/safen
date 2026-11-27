import * as Location from 'expo-location';
import { matchLga, matchState } from '../lib/area';
import { supabase } from '../lib/supabase';

export interface ResolvedAreaCodes {
  stateCode: string | null;
  lgaCode: string | null;
  reason?: string;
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

    const { data: states, error: statesErr } = await supabase
      .from('ng_states')
      .select('code, name');
    if (statesErr || !states) {
      return { stateCode: null, lgaCode: null, reason: 'state list' };
    }

    const stateCode = matchState(place.region, states) ?? matchState(place.city, states);
    if (!stateCode) {
      return { stateCode: null, lgaCode: null, reason: 'unmatched region' };
    }

    let lgaCode: string | null = null;
    if (place.subregion) {
      const { data: lgas } = await supabase
        .from('ng_lgas')
        .select('code, name')
        .eq('state_code', stateCode);
      lgaCode = matchLga(place.subregion, lgas ?? []);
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
