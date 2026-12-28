import { supabase } from './supabase';
import type { MedicalProfile } from '../types/medical';

export interface AlertIceEligibilityInput {
  type: string;
  sender_id?: string | null;
  is_community_broadcast?: boolean | null;
  reportCategory?: string | null;
}

/**
 * Returns true only when an accepted emergency contact should see the
 * "Medical ICE Card" button on an incoming alert or report notification:
 * - Never shown on community broadcasts (strangers must never see medical data)
 * - Never shown when sender_id is missing
 * - Shown strictly for: SOS, Medical quick-pick, and Medical incident reports
 */
export function shouldShowAlertIceCard(input: AlertIceEligibilityInput): boolean {
  if (input.is_community_broadcast) return false;
  if (!input.sender_id) return false;

  if (input.type === 'sos' || input.type === 'medical') {
    return true;
  }

  if (input.type === 'report') {
    return input.reportCategory?.trim().toLowerCase() === 'medical';
  }

  return false;
}

/**
 * Checks whether a mapped MedicalProfile has at least one meaningful ICE field.
 */
export function hasMedicalIceData(profile: MedicalProfile): boolean {
  return Boolean(
    profile.blood_type ||
    profile.is_organ_donor ||
    profile.allergies.length > 0 ||
    profile.conditions.length > 0 ||
    profile.medications.length > 0 ||
    profile.doctor_name
  );
}

export type FetchMedicalIceResult =
  | { status: 'ok'; profile: MedicalProfile }
  | { status: 'empty' }
  | { status: 'error' };

/**
 * Loads an accepted contact's Medical ICE profile via Supabase RLS.
 */
export async function fetchMedicalIceProfile(targetUserId: string): Promise<FetchMedicalIceResult> {
  try {
    const { data, error } = await supabase
      .from('medical_profiles')
      .select(
        'blood_type, height_cm, weight_kg, is_organ_donor, allergies, conditions, medications, doctor_name, doctor_phone, doctor_hospital',
      )
      .eq('user_id', targetUserId)
      .maybeSingle();

    if (error || !data) {
      return { status: 'error' };
    }

    const mapped: MedicalProfile = {
      blood_type: data.blood_type ?? null,
      height_cm: data.height_cm ?? null,
      weight_kg: data.weight_kg ?? null,
      is_organ_donor: Boolean(data.is_organ_donor),
      allergies: Array.isArray(data.allergies) ? data.allergies : [],
      conditions: Array.isArray(data.conditions) ? data.conditions : [],
      medications: Array.isArray(data.medications) ? data.medications : [],
      doctor_name: data.doctor_name ?? null,
      doctor_phone: data.doctor_phone ?? null,
      doctor_hospital: data.doctor_hospital ?? null,
    };

    if (!hasMedicalIceData(mapped)) {
      return { status: 'empty' };
    }

    return { status: 'ok', profile: mapped };
  } catch {
    return { status: 'error' };
  }
}
