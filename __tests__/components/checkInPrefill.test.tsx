/**
 * Home: a prefilled check-in opens the existing Safe Check-In form already
 * filled in. Nothing starts, and nothing is replaced, until the user presses
 * the form's own button.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import HomeScreen from '../../app/(tabs)/index';
import { clearPrefills, setPrefill } from '../../src/lib/prefill';
import { customAlert } from '../../src/utils/customAlert';
import { showToast } from '../../src/utils/toast';

jest.setTimeout(30000);

const NOTICE =
  'Keep Safen open on screen. If your phone is locked or Safen is closed, nobody is alerted until you open it again.';

const mockStartCheckIn = jest.fn();
const mockCancelCheckIn = jest.fn();
const mockConfirmSafe = jest.fn();
let mockCheckIn: { isActive: boolean; isRestored: boolean; restoreFailed?: boolean };
let mockFocused = true;

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(() => (mockFocused ? callback() : undefined), [callback, mockFocused]),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('../../src/hooks/useSafeCheckIn', () => ({
  useSafeCheckIn: () => ({
    session: mockCheckIn.isActive ? { destination: 'Old Place', notifyContacts: true } : null,
    timeLeftStr: '20m left',
    isExpired: false,
    isActive: mockCheckIn.isActive,
    isRestored: mockCheckIn.isRestored,
    restoreFailed: mockCheckIn.restoreFailed ?? false,
    startCheckIn: mockStartCheckIn,
    confirmSafe: mockConfirmSafe,
    cancelCheckIn: mockCancelCheckIn,
  }),
}));
jest.mock('../../src/components/SafeCheckInCard', () => {
  const { TouchableOpacity } = jest.requireActual('react-native');
  return {
    SafeCheckInCard: ({ onStart }: { onStart: () => void }) => (
      <TouchableOpacity accessibilityLabel="Open check-in" onPress={onStart} />
    ),
  };
});
jest.mock('../../src/components/Header', () => ({ Header: () => null }));
jest.mock('../../src/components/WelcomeCard', () => ({ WelcomeCard: () => null }));
jest.mock('../../src/components/SOSButton', () => ({ SOSButton: () => null }));
jest.mock('../../src/components/SafetyNetworkRow', () => ({ SafetyNetworkRow: () => null }));
jest.mock('../../src/components/QuickActions', () => ({ QuickActions: () => null }));
jest.mock('../../src/components/mike/MikeHomeCard', () => ({
  __esModule: true,
  default: () => null,
  MIKE_BUTTON_SIZE: 64,
}));
jest.mock('../../src/components/ProtectionStatusCard', () => ({ ProtectionStatusCard: () => null }));
jest.mock('../../src/components/LocationCard', () => ({ LocationCard: () => null }));
jest.mock('../../src/components/PermissionWarningBanner', () => ({ PermissionWarningBanner: () => null }));
jest.mock('../../src/components/CommunityAlertBanner', () => ({ CommunityAlertBanner: () => null }));
jest.mock('@react-native-community/datetimepicker', () => () => null);
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn(), toastRef: { current: null } }));
jest.mock('../../src/utils/customAlert', () => ({ customAlert: jest.fn(), customAlertRef: { current: null } }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const START = 'Start Check-In';
const isOpen = () => screen.queryByLabelText('Close Safe Check-In') !== null;
const destination = () => screen.getByLabelText('Enter destination').props.value;
const pressStart = () => fireEvent.press(screen.getByLabelText(START));
/** The alert's buttons, as the user would see them. */
const alertButtons = () => (customAlert as jest.Mock).mock.calls[0][2] as { text: string; style?: string; onPress?: () => void }[];

beforeEach(() => {
  jest.clearAllMocks();
  clearPrefills();
  mockCheckIn = { isActive: false, isRestored: true };
  mockFocused = true;
  mockStartCheckIn.mockReset();
});

const FINISH_FIRST = 'Finish this form first, then ask Mike again.';
const NOT_STARTED = 'Your check-in did not start. Please try again.';
const EARLIER_ON = 'Your earlier check-in is still on.';

describe('check-in prefill', () => {
  it('opens the form with the destination, the Start Check-In button and the keep-open notice', async () => {
    setPrefill('checkIn', { destination: 'Ikeja City Mall', minutes: 30 });
    await render(<HomeScreen />);
    expect(isOpen()).toBe(true);
    expect(destination()).toBe('Ikeja City Mall');
    expect(screen.getByLabelText(START)).toBeTruthy();
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  it('starts nothing until the user presses the button, then starts exactly what the form shows', async () => {
    setPrefill('checkIn', { destination: '  Ikeja City Mall ', minutes: 30 });
    await render(<HomeScreen />);
    expect(mockStartCheckIn).not.toHaveBeenCalled();
    await pressStart();
    expect(mockStartCheckIn).toHaveBeenCalledTimes(1);
    expect(mockStartCheckIn).toHaveBeenCalledWith({ destination: 'Ikeja City Mall', durationMinutes: 30, notifyContacts: true });
  });

  it('uses the custom duration for minutes other than 30', async () => {
    setPrefill('checkIn', { destination: 'Airport', minutes: 75 });
    await render(<HomeScreen />);
    await pressStart();
    expect(mockStartCheckIn).toHaveBeenCalledWith({ destination: 'Airport', durationMinutes: 75, notifyContacts: true });
  });

  it.each([[null], [0], [-10], [43201], [12.5]])('falls back to 30 minutes for %p', async (minutes) => {
    setPrefill('checkIn', { destination: 'Airport', minutes });
    await render(<HomeScreen />);
    await pressStart();
    expect(mockStartCheckIn).toHaveBeenCalledWith({ destination: 'Airport', durationMinutes: 30, notifyContacts: true });
  });

  it('limits an over-long destination', async () => {
    setPrefill('checkIn', { destination: 'x'.repeat(400), minutes: 30 });
    await render(<HomeScreen />);
    expect(destination()).toHaveLength(100);
  });

  it('opens when the prefill arrives while Home is already mounted and focused', async () => {
    await render(<HomeScreen />);
    expect(isOpen()).toBe(false);
    await act(async () => setPrefill('checkIn', { destination: 'Lekki', minutes: 45 }));
    expect(isOpen()).toBe(true);
    expect(destination()).toBe('Lekki');
  });

  it('opens once with the latest values when set twice, and does not reopen after closing', async () => {
    await render(<HomeScreen />);
    await act(async () => {
      setPrefill('checkIn', { destination: 'First', minutes: 30 });
      setPrefill('checkIn', { destination: 'Second', minutes: 30 });
    });
    expect(destination()).toBe('Second');
    await fireEvent.press(screen.getByLabelText('Close Safe Check-In'));
    expect(isOpen()).toBe(false);
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    expect(destination()).toBe('');
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('does not replace a form the user already has open', async () => {
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    await fireEvent.changeText(screen.getByLabelText('Enter destination'), 'Mine');
    await act(async () => setPrefill('checkIn', { destination: 'From Mike', minutes: 30 }));
    expect(destination()).toBe('Mine');
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: FINISH_FIRST }));
  });

  it('opens only while Home is focused, and holds a waiting form until it is focused again', async () => {
    mockCheckIn = { isActive: false, isRestored: false };
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    const view = await render(<HomeScreen />);
    mockFocused = false;
    await view.rerender(<HomeScreen />);
    mockCheckIn = { isActive: false, isRestored: true };
    await view.rerender(<HomeScreen />);
    expect(isOpen()).toBe(false);
    mockFocused = true;
    await view.rerender(<HomeScreen />);
    expect(isOpen()).toBe(true);
    expect(destination()).toBe('Lekki');
  });

  it('asks the replacement question when the saved check-in could not be read', async () => {
    mockCheckIn = { isActive: false, isRestored: true, restoreFailed: true };
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    await render(<HomeScreen />);
    expect(customAlert).toHaveBeenCalledWith('Replace your current check-in?', expect.any(String), expect.any(Array));
    expect(isOpen()).toBe(false);
  });

  it('waits until the saved check-in has been looked up', async () => {
    mockCheckIn = { isActive: true, isRestored: false };
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    const view = await render(<HomeScreen />);
    expect(isOpen()).toBe(false);
    expect(customAlert).not.toHaveBeenCalled();
    mockCheckIn = { isActive: true, isRestored: true };
    await view.rerender(<HomeScreen />);
    expect(customAlert).toHaveBeenCalledWith('Replace your current check-in?', expect.any(String), expect.any(Array));
  });
});

describe('check-in prefill with a check-in already running', () => {
  beforeEach(() => {
    mockCheckIn = { isActive: true, isRestored: true };
    setPrefill('checkIn', { destination: 'Lekki', minutes: 60 });
  });

  it('asks "Replace your current check-in?" first, and opens no form yet', async () => {
    await render(<HomeScreen />);
    expect(customAlert).toHaveBeenCalledWith('Replace your current check-in?', expect.any(String), expect.any(Array));
    expect(isOpen()).toBe(false);
    expect(mockStartCheckIn).not.toHaveBeenCalled();
    expect(mockCancelCheckIn).not.toHaveBeenCalled();
  });

  it('keeps the current check-in untouched and drops the prefill when the user declines', async () => {
    const view = await render(<HomeScreen />);
    const decline = alertButtons().find((b) => b.style === 'cancel')!;
    await act(async () => decline.onPress?.());
    await view.rerender(<HomeScreen />);
    expect(isOpen()).toBe(false);
    expect(mockStartCheckIn).not.toHaveBeenCalled();
    expect(mockCancelCheckIn).not.toHaveBeenCalled();
    expect(mockConfirmSafe).not.toHaveBeenCalled();
    // Dropped for good: opening the form by hand shows nothing from Mike.
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    expect(destination()).toBe('Old Place');
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(customAlert).toHaveBeenCalledTimes(1);
  });

  it('opens the prefilled form after Replace, and still starts nothing until the button is pressed', async () => {
    await render(<HomeScreen />);
    const replace = alertButtons().find((b) => b.style !== 'cancel')!;
    await act(async () => replace.onPress?.());
    expect(isOpen()).toBe(true);
    expect(destination()).toBe('Lekki');
    expect(screen.getByLabelText(START)).toBeTruthy();
    expect(screen.queryByLabelText('Update Timer')).toBeNull();
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(mockStartCheckIn).not.toHaveBeenCalled();
    await pressStart();
    expect(mockStartCheckIn).toHaveBeenCalledWith({ destination: 'Lekki', durationMinutes: 60, notifyContacts: true });
  });
});

describe('a check-in that fails to start', () => {
  it('keeps the form open with its values and says the check-in did not start', async () => {
    mockStartCheckIn.mockRejectedValue(new Error('schedule failed'));
    setPrefill('checkIn', { destination: 'Lekki', minutes: 75 });
    await render(<HomeScreen />);
    await pressStart();
    expect(isOpen()).toBe(true);
    expect(destination()).toBe('Lekki');
    expect(screen.getByText(NOT_STARTED)).toBeTruthy();
    expect(screen.queryByText(EARLIER_ON)).toBeNull();
  });

  it('adds that the earlier check-in is still on when one is running', async () => {
    mockCheckIn = { isActive: true, isRestored: true };
    mockStartCheckIn.mockRejectedValue(new Error('schedule failed'));
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    await fireEvent.press(screen.getByLabelText('Update Timer'));
    expect(isOpen()).toBe(true);
    expect(screen.getByText(`${NOT_STARTED} ${EARLIER_ON}`)).toBeTruthy();
  });

  it('lets the user press the button again after a failure, and closes on success', async () => {
    mockStartCheckIn.mockRejectedValueOnce(new Error('schedule failed')).mockResolvedValue(undefined);
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    await render(<HomeScreen />);
    await pressStart();
    expect(screen.getByText(NOT_STARTED)).toBeTruthy();
    await pressStart();
    expect(isOpen()).toBe(false);
    expect(mockStartCheckIn).toHaveBeenCalledTimes(2);
  });

  it('closes the form with no message when the check-in starts', async () => {
    mockStartCheckIn.mockResolvedValue(undefined);
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    await fireEvent.changeText(screen.getByLabelText('Enter destination'), 'Yaba');
    await pressStart();
    expect(isOpen()).toBe(false);
    expect(screen.queryByText(NOT_STARTED)).toBeNull();
  });
});

describe('a check-in that is still starting', () => {
  const deferred = () => {
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  it('shows the start button as busy and disabled, so it cannot be pressed twice', async () => {
    const start = deferred();
    mockStartCheckIn.mockReturnValue(start.promise);
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    await render(<HomeScreen />);
    await act(() => { void screen.getByLabelText(START).props.onClick({}); });
    const busy = screen.getByLabelText(START);
    expect(busy.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true, busy: true }));
    expect(screen.getByText('Starting...')).toBeTruthy();
    await act(() => { void screen.getByLabelText(START).props.onClick({}); });
    expect(mockStartCheckIn).toHaveBeenCalledTimes(1);
    await act(async () => { start.resolve(); await start.promise; });
    expect(isOpen()).toBe(false);
  });

  it('still closes the form when the start succeeds and the running check-in changes under it', async () => {
    const start = deferred();
    mockStartCheckIn.mockReturnValue(start.promise);
    const view = await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    await fireEvent.changeText(screen.getByLabelText('Enter destination'), 'Yaba');
    await act(() => { void screen.getByLabelText(START).props.onClick({}); });
    mockCheckIn = { isActive: true, isRestored: true }; // the hook has made the new check-in current
    await view.rerender(<HomeScreen />);
    await act(async () => { start.resolve(); await start.promise; });
    expect(isOpen()).toBe(false);
  });

  it('shows a late failure as a toast, and leaves a form opened meanwhile alone', async () => {
    const start = deferred();
    mockStartCheckIn.mockReturnValue(start.promise);
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    await render(<HomeScreen />);
    await act(() => { void screen.getByLabelText(START).props.onClick({}); });
    await fireEvent.press(screen.getByLabelText('Close Safe Check-In'));
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    await fireEvent.changeText(screen.getByLabelText('Enter destination'), 'Mine');

    await act(async () => { start.reject(new Error('schedule failed')); await start.promise.catch(() => {}); });
    expect(isOpen()).toBe(true);
    expect(destination()).toBe('Mine');
    expect(screen.queryByText(NOT_STARTED)).toBeNull();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: NOT_STARTED }));
    // The new form is not stuck busy either.
    expect(screen.getByLabelText(START).props.accessibilityState).toEqual(expect.objectContaining({ disabled: false, busy: false }));
  });

  it('never closes a form opened meanwhile when the late start succeeds', async () => {
    const start = deferred();
    mockStartCheckIn.mockReturnValue(start.promise);
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    await render(<HomeScreen />);
    await act(() => { void screen.getByLabelText(START).props.onClick({}); });
    await fireEvent.press(screen.getByLabelText('Close Safe Check-In'));
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    await fireEvent.changeText(screen.getByLabelText('Enter destination'), 'Mine');
    await act(async () => { start.resolve(); await start.promise; });
    expect(isOpen()).toBe(true);
    expect(destination()).toBe('Mine');
    expect(screen.getByLabelText(START).props.accessibilityState).toEqual(expect.objectContaining({ busy: false }));
  });
});

describe('a check-in form that is waiting', () => {
  it('is dropped after 2 minutes', async () => {
    mockCheckIn = { isActive: false, isRestored: false };
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1_000);
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    const view = await render(<HomeScreen />);
    now.mockReturnValue(1_000 + 3 * 60 * 1000);
    mockCheckIn = { isActive: false, isRestored: true };
    await view.rerender(<HomeScreen />);
    expect(isOpen()).toBe(false);
    now.mockRestore();
  });

  it('is dropped when the user signs out', async () => {
    mockCheckIn = { isActive: false, isRestored: false };
    setPrefill('checkIn', { destination: 'Lekki', minutes: 30 });
    const view = await render(<HomeScreen />);
    clearPrefills(); // what the root layout does on SIGNED_OUT
    mockCheckIn = { isActive: false, isRestored: true };
    await view.rerender(<HomeScreen />);
    expect(isOpen()).toBe(false);
  });
});

describe('opening the check-in form normally', () => {
  it('shows an empty form, the Start Check-In button and no notice', async () => {
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    expect(destination()).toBe('');
    expect(screen.getByLabelText(START)).toBeTruthy();
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(customAlert).not.toHaveBeenCalled();
  });

  it('still shows Update Timer for a running check-in', async () => {
    mockCheckIn = { isActive: true, isRestored: true };
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Open check-in'));
    expect(screen.getByLabelText('Update Timer')).toBeTruthy();
    expect(destination()).toBe('Old Place');
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});
