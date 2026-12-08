import { Linking } from 'react-native';
import { POLICE_PRO_NUMBERS } from '../../src/data/policeNumbers';
import {
  dialEmergencyNumber,
  filterPoliceNumbers,
  findPoliceContactByStateCode,
  formatDisplayPhone,
} from '../../src/utils/emergencyDial';

describe('POLICE_PRO_NUMBERS dataset integrity', () => {
  it('contains all 36 states plus FCT Abuja with valid 11-digit Nigerian numbers', () => {
    expect(POLICE_PRO_NUMBERS).toHaveLength(37);
    const seenStates = new Set<string>();

    for (const entry of POLICE_PRO_NUMBERS) {
      expect(seenStates.has(entry.stateCode)).toBe(false);
      seenStates.add(entry.stateCode);
      expect(entry.phone).toMatch(/^0\d{10}$/);
    }
  });
});

describe('emergencyDial helpers', () => {
  it('filters case-insensitively by state name, alias, and digits', () => {
    expect(filterPoliceNumbers(POLICE_PRO_NUMBERS, '')).toHaveLength(37);
    expect(filterPoliceNumbers(POLICE_PRO_NUMBERS, 'lagos').map((s) => s.state)).toEqual(['Lagos']);
    expect(filterPoliceNumbers(POLICE_PRO_NUMBERS, 'abuja').map((s) => s.state)).toEqual(['FCT Abuja']);
    expect(filterPoliceNumbers(POLICE_PRO_NUMBERS, 'akwa-ibom').map((s) => s.state)).toEqual(['Akwa Ibom']);
    expect(filterPoliceNumbers(POLICE_PRO_NUMBERS, 'nassarawa').map((s) => s.state)).toEqual(['Nasarawa']);
    expect(filterPoliceNumbers(POLICE_PRO_NUMBERS, '0905539').map((s) => s.state)).toEqual(['Lagos']);
  });

  it('finds the matching entry for a resolved user state code', () => {
    expect(findPoliceContactByStateCode(POLICE_PRO_NUMBERS, 'la')?.state).toBe('Lagos');
    expect(findPoliceContactByStateCode(POLICE_PRO_NUMBERS, 'FC')?.state).toBe('FCT Abuja');
    expect(findPoliceContactByStateCode(POLICE_PRO_NUMBERS, null)).toBeNull();
  });

  it('formats 11-digit phone numbers into scannable groups while preserving short codes', () => {
    expect(formatDisplayPhone('09055390070')).toBe('0905 539 0070');
    expect(formatDisplayPhone('112')).toBe('112');
  });

  it('sanitizes and opens the native dialer via Linking', async () => {
    const canSpy = jest.spyOn(Linking, 'canOpenURL').mockResolvedValueOnce(true);
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);

    const ok = await dialEmergencyNumber('0905 539 0070', 'Lagos Police PRO');
    expect(ok).toBe(true);
    expect(canSpy).toHaveBeenCalledWith('tel:09055390070');
    expect(openSpy).toHaveBeenCalledWith('tel:09055390070');

    canSpy.mockRestore();
    openSpy.mockRestore();
  });
});
