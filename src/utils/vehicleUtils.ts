export const MAX_LICENSE_PLATE_LENGTH = 16;

/**
 * Threshold for the one-time low-battery heads-up during an active live trip.
 * 8% balances urgency (avoids noisy 10%+ pings) with reliability (gives Android
 * radios time to send last known coordinates before abrupt shutdown at <= 5%).
 */
export const LOW_BATTERY_THRESHOLD = 0.08;

/**
 * Strictly sanitizes an optional vehicle license plate input:
 * uppercases, strips characters outside [A-Z0-9- ], collapses spaces,
 * and caps length to MAX_LICENSE_PLATE_LENGTH.
 */
export function sanitizeLicensePlate(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9\- ]/g, '')
    .replace(/\s+/g, ' ')
    .trimStart()
    .slice(0, MAX_LICENSE_PLATE_LENGTH);
}

/**
 * Normalizes a license plate before saving/sending, returning null when blank.
 */
export function normalizeLicensePlate(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = sanitizeLicensePlate(raw).trim();
  return cleaned.length > 0 ? cleaned : null;
}

export interface LowBatteryCheckInput {
  isActive: boolean;
  alreadySent: boolean;
  batteryLevel: number | null;
  isCharging: boolean;
}

/**
 * Returns true strictly once per active trip when battery drops to <= 8%
 * while unplugged. Ignores invalid/unknown readings (<= 0 or > 1).
 */
export function shouldTriggerLowBatteryPing(input: LowBatteryCheckInput): boolean {
  if (!input.isActive || input.alreadySent || input.isCharging) return false;
  if (
    input.batteryLevel === null ||
    !Number.isFinite(input.batteryLevel) ||
    input.batteryLevel <= 0 ||
    input.batteryLevel > 1
  ) {
    return false;
  }
  return input.batteryLevel <= LOW_BATTERY_THRESHOLD;
}
