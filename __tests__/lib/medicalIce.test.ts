jest.mock('../../src/lib/supabase', () => ({
  supabase: { from: jest.fn() },
}));

import { hasMedicalIceData, shouldShowAlertIceCard } from '../../src/lib/medicalIce';
import { EMPTY_PROFILE } from '../../src/types/medical';

describe('shouldShowAlertIceCard', () => {
  it('shows for SOS and medical quick-pick from a known sender to accepted contacts', () => {
    expect(
      shouldShowAlertIceCard({ type: 'sos', sender_id: 'u1', is_community_broadcast: false }),
    ).toBe(true);
    expect(
      shouldShowAlertIceCard({ type: 'medical', sender_id: 'u1', is_community_broadcast: false }),
    ).toBe(true);
  });

  it('shows for report only when category is medical', () => {
    expect(
      shouldShowAlertIceCard({
        type: 'report',
        sender_id: 'u1',
        is_community_broadcast: false,
        reportCategory: 'medical',
      }),
    ).toBe(true);
    expect(
      shouldShowAlertIceCard({
        type: 'report',
        sender_id: 'u1',
        is_community_broadcast: false,
        reportCategory: 'Medical',
      }),
    ).toBe(true);
    expect(
      shouldShowAlertIceCard({
        type: 'report',
        sender_id: 'u1',
        is_community_broadcast: false,
        reportCategory: 'fire',
      }),
    ).toBe(false);
    expect(
      shouldShowAlertIceCard({
        type: 'report',
        sender_id: 'u1',
        is_community_broadcast: false,
        reportCategory: null,
      }),
    ).toBe(false);
  });

  it('hides for police, fire, check-ins, and non-emergency notifications', () => {
    expect(shouldShowAlertIceCard({ type: 'police', sender_id: 'u1' })).toBe(false);
    expect(shouldShowAlertIceCard({ type: 'fire', sender_id: 'u1' })).toBe(false);
    expect(shouldShowAlertIceCard({ type: 'check_in_missed', sender_id: 'u1' })).toBe(false);
    expect(shouldShowAlertIceCard({ type: 'ping', sender_id: 'u1' })).toBe(false);
  });

  it('always hides on community broadcasts and when sender_id is missing', () => {
    expect(
      shouldShowAlertIceCard({ type: 'sos', sender_id: 'u1', is_community_broadcast: true }),
    ).toBe(false);
    expect(
      shouldShowAlertIceCard({
        type: 'report',
        sender_id: 'u1',
        is_community_broadcast: true,
        reportCategory: 'medical',
      }),
    ).toBe(false);
    expect(shouldShowAlertIceCard({ type: 'sos', sender_id: null })).toBe(false);
  });
});

describe('hasMedicalIceData', () => {
  it('returns false for an empty profile and true when any ICE field is set', () => {
    expect(hasMedicalIceData(EMPTY_PROFILE)).toBe(false);
    expect(hasMedicalIceData({ ...EMPTY_PROFILE, blood_type: 'O+' })).toBe(true);
    expect(
      hasMedicalIceData({
        ...EMPTY_PROFILE,
        allergies: [{ name: 'Penicillin', severity: 'severe' }],
      }),
    ).toBe(true);
  });
});
