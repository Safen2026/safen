const mockGetEnrolledLevelAsync = jest.fn();
const mockAuthenticateAsync = jest.fn();
const mockGetItem = jest.fn();
const mockSetItem = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: (key: string) => mockGetItem(key),
  setItem: (key: string, value: string) => mockSetItem(key, value),
}));

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: {
    NONE: 0,
    SECRET: 1,
    BIOMETRIC_WEAK: 2,
    BIOMETRIC_STRONG: 3,
  },
  getEnrolledLevelAsync: () => mockGetEnrolledLevelAsync(),
  authenticateAsync: (opts: unknown) => mockAuthenticateAsync(opts),
}));

import {
  confirmDeviceOwner,
  getSosCancelLockEnabled,
  setSosCancelLockEnabled,
  SOS_CANCEL_LOCK_KEY,
} from '../../src/lib/deviceAuth';

describe('confirmDeviceOwner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allows cancelling without prompting when no device lock is enrolled', async () => {
    mockGetEnrolledLevelAsync.mockResolvedValue(0);

    const res = await confirmDeviceOwner('Confirm your identity to cancel SOS');

    expect(res).toEqual({ ok: true, reason: 'no_lock_enrolled' });
    expect(mockAuthenticateAsync).not.toHaveBeenCalled();
  });

  it('prompts with device fallback enabled and returns authenticated on success', async () => {
    mockGetEnrolledLevelAsync.mockResolvedValue(3);
    mockAuthenticateAsync.mockResolvedValue({ success: true });

    const res = await confirmDeviceOwner('Confirm your identity to cancel SOS');

    expect(mockAuthenticateAsync).toHaveBeenCalledWith({
      promptMessage: 'Confirm your identity to cancel SOS',
      cancelLabel: 'Keep Active',
      disableDeviceFallback: false,
    });
    expect(res).toEqual({ ok: true, reason: 'authenticated' });
  });

  it('returns cancelled when the user cancels or fails verification', async () => {
    mockGetEnrolledLevelAsync.mockResolvedValue(1);
    mockAuthenticateAsync.mockResolvedValue({ success: false, error: 'user_cancel' });

    const res = await confirmDeviceOwner('Confirm your identity to cancel SOS');

    expect(res).toEqual({ ok: false, reason: 'cancelled' });
  });

  it('returns error when local authentication throws unexpectedly', async () => {
    mockGetEnrolledLevelAsync.mockRejectedValue(new Error('hardware error'));

    const res = await confirmDeviceOwner('Confirm your identity to cancel SOS');

    expect(res).toEqual({ ok: false, reason: 'error' });
  });
});

describe('SOS cancel lock preference', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('defaults to true when unset or when storage read fails (fail-secure)', async () => {
    mockGetItem.mockResolvedValue(null);
    expect(await getSosCancelLockEnabled()).toBe(true);

    mockGetItem.mockRejectedValue(new Error('read error'));
    expect(await getSosCancelLockEnabled()).toBe(true);
  });

  it('returns false only when explicitly disabled', async () => {
    mockGetItem.mockResolvedValue('false');
    expect(await getSosCancelLockEnabled()).toBe(false);

    mockGetItem.mockResolvedValue('true');
    expect(await getSosCancelLockEnabled()).toBe(true);
  });

  it('persists boolean preferences under SOS_CANCEL_LOCK_KEY', async () => {
    await setSosCancelLockEnabled(false);
    expect(mockSetItem).toHaveBeenCalledWith(SOS_CANCEL_LOCK_KEY, 'false');

    await setSosCancelLockEnabled(true);
    expect(mockSetItem).toHaveBeenCalledWith(SOS_CANCEL_LOCK_KEY, 'true');
  });
});
