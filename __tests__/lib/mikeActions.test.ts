/**
 * Mike's suggestions only run when the user presses the card's button. runAction is the
 * one place a suggestion turns into a form, a dial or the SOS sheet.
 */
import { describeAction, runAction } from '../../src/lib/mikeActions';
import type { MikeAction } from '../../src/lib/mike';
import { dialEmergencyNumber } from '../../src/utils/emergencyDial';
import { clearPrefills, takePrefill } from '../../src/lib/prefill';
import { POLICE_PRO_NUMBERS } from '../../src/data/policeNumbers';

jest.mock('../../src/utils/emergencyDial', () => ({
  ...jest.requireActual('../../src/utils/emergencyDial'),
  dialEmergencyNumber: jest.fn().mockResolvedValue(true),
}));

const makeRouter = () => ({
  push: jest.fn(),
  navigate: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  dismissTo: jest.fn(),
});
type FakeRouter = ReturnType<typeof makeRouter>;
const asRouter = (r: FakeRouter) => r as unknown as Parameters<typeof runAction>[1];

const LAGOS = POLICE_PRO_NUMBERS.find((p) => p.stateCode === 'LA')!;

beforeEach(() => {
  jest.clearAllMocks();
  clearPrefills();
});

describe('describeAction', () => {
  it('labels a state helpline "Police public relations" with that state\'s number', () => {
    const d = describeAction({ type: 'show_helpline', state_code: 'LA' });
    expect(d.title).toBe('Police public relations');
    expect(d.detail).toContain('Lagos');
    expect(d.detail.replace(/\s/g, '')).toContain(LAGOS.phone);
  });

  it('labels the null helpline as 112', () => {
    const d = describeAction({ type: 'show_helpline', state_code: null });
    expect(d.button).toBe('Call 112');
  });

  it('describes a contact with name and relationship', () => {
    const d = describeAction({ type: 'add_contact', name: 'Sister', relationship: 'Sibling', phone: null });
    expect(d.title).toBe('Add emergency contact');
    expect(d.detail).toBe('Sister · Sibling');
    expect(d.button).toBe('Open form');
  });

  it('describes every action type with a title and a button', () => {
    const all: MikeAction[] = [
      { type: 'add_contact', name: 'Ada', relationship: null, phone: '08012345678' },
      { type: 'start_check_in', destination: 'Ikeja', minutes: 45 },
      { type: 'share_trip', contact_name: null },
      { type: 'draft_report', category: 'fire', details: 'Smoke', last_seen_at: null, police_reference: null },
      { type: 'show_helpline', state_code: null },
      { type: 'show_helpline', state_code: 'LA' },
      { type: 'open_screen', screen: 'medical_profile' },
      { type: 'show_sos' },
    ];
    for (const a of all) {
      const d = describeAction(a);
      expect(d.title).not.toBe('');
      expect(d.button).not.toBe('');
    }
  });
});

describe('runAction', () => {
  it('dials 112 for the null helpline', async () => {
    const r = makeRouter();
    await runAction({ type: 'show_helpline', state_code: null }, asRouter(r));
    expect(dialEmergencyNumber).toHaveBeenCalledWith('112', expect.any(String));
  });

  it('dials the Lagos police public relations number from POLICE_PRO_NUMBERS', async () => {
    const r = makeRouter();
    await runAction({ type: 'show_helpline', state_code: 'LA' }, asRouter(r));
    expect(dialEmergencyNumber).toHaveBeenCalledWith(LAGOS.phone, expect.stringContaining('Police'));
  });

  it('prefills a contact and goes back to the Contacts tab', async () => {
    const r = makeRouter();
    await runAction({ type: 'add_contact', name: 'Ada', relationship: 'Friend', phone: null }, asRouter(r));
    expect(takePrefill('contact')).toEqual({ name: 'Ada', relationship: 'Friend', phone: '' });
    expect(r.dismissTo).toHaveBeenCalledWith('/(tabs)/contacts');
    expect(r.push).not.toHaveBeenCalled();
  });

  it('prefills a check-in and goes back to Home', async () => {
    const r = makeRouter();
    await runAction({ type: 'start_check_in', destination: 'Ikeja', minutes: null }, asRouter(r));
    expect(takePrefill('checkIn')).toEqual({ destination: 'Ikeja', minutes: null });
    expect(r.dismissTo).toHaveBeenCalledWith('/(tabs)');
  });

  it('prefills a trip share and goes to Contacts', async () => {
    const r = makeRouter();
    await runAction({ type: 'share_trip', contact_name: 'Tunde' }, asRouter(r));
    expect(takePrefill('shareTrip')).toEqual({ contactName: 'Tunde' });
    expect(r.dismissTo).toHaveBeenCalledWith('/(tabs)/contacts');
  });

  it('prefills a report and goes to Report', async () => {
    const r = makeRouter();
    await runAction(
      { type: 'draft_report', category: 'missing_person', details: 'Gone', last_seen_at: '2026-12-20T10:00:00Z', police_reference: 'AB/1' },
      asRouter(r),
    );
    expect(takePrefill('report')).toEqual({
      category: 'missing_person', details: 'Gone', lastSeenAt: '2026-12-20T10:00:00Z', policeReference: 'AB/1',
    });
    expect(r.dismissTo).toHaveBeenCalledWith('/(tabs)/report');
  });

  it('opens tab screens by going back to the tabs, and other screens on top of the chat', async () => {
    const r = makeRouter();
    await runAction({ type: 'open_screen', screen: 'helplines' }, asRouter(r));
    expect(r.dismissTo).toHaveBeenCalledWith('/(tabs)/helplines');
    await runAction({ type: 'open_screen', screen: 'medical_profile' }, asRouter(r));
    expect(r.push).toHaveBeenCalledWith('/medical-profile');
    await runAction({ type: 'open_screen', screen: 'safety_guidelines' }, asRouter(r));
    expect(r.push).toHaveBeenCalledWith('/safety-guidelines');
    // Permissions knows it came from Mike, so it finishes by going back instead of opening new tabs.
    await runAction({ type: 'open_screen', screen: 'permissions' }, asRouter(r));
    expect(r.push).toHaveBeenCalledWith('/permissions?from=mike');
  });

  it('show_sos opens the SOS sheet and never triggers anything itself', async () => {
    const r = makeRouter();
    const openSos = jest.fn();
    await runAction({ type: 'show_sos' }, asRouter(r), { openSos });
    expect(openSos).toHaveBeenCalledTimes(1);
    expect(dialEmergencyNumber).not.toHaveBeenCalled();
    expect(r.push).not.toHaveBeenCalled();
  });
});
