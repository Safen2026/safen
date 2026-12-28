import {
  LOW_BATTERY_THRESHOLD,
  MAX_LICENSE_PLATE_LENGTH,
  normalizeLicensePlate,
  sanitizeLicensePlate,
  shouldTriggerLowBatteryPing,
} from '../../src/utils/vehicleUtils';

describe('license plate helpers', () => {
  it('uppercases, strips invalid characters, and preserves Nigerian plate format', () => {
    expect(sanitizeLicensePlate('kja-123ab')).toBe('KJA-123AB');
    expect(sanitizeLicensePlate('abj!@# 456cd')).toBe('ABJ 456CD');
    expect(sanitizeLicensePlate('lag   789xy')).toBe('LAG 789XY');
  });

  it('caps length at MAX_LICENSE_PLATE_LENGTH', () => {
    const long = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456';
    expect(sanitizeLicensePlate(long)).toHaveLength(MAX_LICENSE_PLATE_LENGTH);
  });

  it('normalizes blank inputs to null and trims valid plates', () => {
    expect(normalizeLicensePlate('')).toBeNull();
    expect(normalizeLicensePlate('   ')).toBeNull();
    expect(normalizeLicensePlate(null)).toBeNull();
    expect(normalizeLicensePlate('  kja-123ab  ')).toBe('KJA-123AB');
  });
});

describe('shouldTriggerLowBatteryPing', () => {
  it('triggers strictly once at or below 8% when active and unplugged', () => {
    expect(LOW_BATTERY_THRESHOLD).toBe(0.08);
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: false,
        batteryLevel: 0.08,
        isCharging: false,
      }),
    ).toBe(true);
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: false,
        batteryLevel: 0.05,
        isCharging: false,
      }),
    ).toBe(true);
  });

  it('does not trigger above 8%, when charging, when already sent, or when inactive', () => {
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: false,
        batteryLevel: 0.09,
        isCharging: false,
      }),
    ).toBe(false);
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: false,
        batteryLevel: 0.05,
        isCharging: true,
      }),
    ).toBe(false);
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: true,
        batteryLevel: 0.05,
        isCharging: false,
      }),
    ).toBe(false);
    expect(
      shouldTriggerLowBatteryPing({
        isActive: false,
        alreadySent: false,
        batteryLevel: 0.05,
        isCharging: false,
      }),
    ).toBe(false);
  });

  it('ignores unknown or invalid battery readings', () => {
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: false,
        batteryLevel: -1,
        isCharging: false,
      }),
    ).toBe(false);
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: false,
        batteryLevel: 0,
        isCharging: false,
      }),
    ).toBe(false);
    expect(
      shouldTriggerLowBatteryPing({
        isActive: true,
        alreadySent: false,
        batteryLevel: null,
        isCharging: false,
      }),
    ).toBe(false);
  });
});
