import { Linking } from 'react-native';
import type { PoliceProContact } from '../data/policeNumbers';
import { customAlert } from './customAlert';

function normaliseSearch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[-_.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formats an 11-digit Nigerian GSM number into readable 4-3-4 groups
 * while leaving short emergency codes (e.g. "112") untouched.
 */
export function formatDisplayPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11) {
    return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return digits || phone;
}

/**
 * Filters Police PRO contacts by state name, alias (e.g. "abuja", "akwa-ibom"),
 * or phone digits.
 */
export function filterPoliceNumbers(
  entries: readonly PoliceProContact[],
  query: string,
): PoliceProContact[] {
  const clean = normaliseSearch(query);
  if (!clean) return [...entries];

  const digitsQuery = clean.replace(/\s+/g, '');

  return entries.filter((entry) => {
    if (normaliseSearch(entry.state).includes(clean)) return true;
    if (entry.stateCode.toLowerCase() === clean) return true;
    if (entry.aliases?.some((alias) => normaliseSearch(alias).includes(clean))) return true;
    if (digitsQuery.length >= 3 && entry.phone.includes(digitsQuery)) return true;
    return false;
  });
}

/**
 * Finds the Police PRO entry matching the user's resolved state code (e.g. "LA", "FC").
 */
export function findPoliceContactByStateCode(
  entries: readonly PoliceProContact[],
  stateCode?: string | null,
): PoliceProContact | null {
  if (!stateCode) return null;
  const target = stateCode.trim().toUpperCase();
  return entries.find((entry) => entry.stateCode === target) ?? null;
}

/**
 * Opens the device's native phone dialer with strict digit-only sanitization.
 */
export async function dialEmergencyNumber(
  rawPhone: string,
  label = 'Emergency Contact',
): Promise<boolean> {
  const sanitized = rawPhone.replace(/[^\d+]/g, '');
  if (!sanitized) return false;

  const telUrl = `tel:${sanitized}`;
  try {
    const supported = await Linking.canOpenURL(telUrl);
    if (!supported) {
      customAlert(
        'Cannot open dialer',
        `Please dial ${formatDisplayPhone(sanitized)} directly for ${label}.`,
      );
      return false;
    }
    await Linking.openURL(telUrl);
    return true;
  } catch {
    customAlert(
      'Unable to place call',
      `Please dial ${formatDisplayPhone(sanitized)} directly for ${label}.`,
    );
    return false;
  }
}
