const mockGetEnrolledLevelAsync = jest.fn();
const mockAuthenticateAsync = jest.fn();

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

import { confirmDeviceOwner } from '../../src/lib/deviceAuth';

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
