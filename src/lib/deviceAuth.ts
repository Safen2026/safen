import * as LocalAuthentication from 'expo-local-authentication';

export type DeviceAuthResult =
  | { ok: true; reason: 'authenticated' | 'no_lock_enrolled' }
  | { ok: false; reason: 'cancelled' | 'error' };

/**
 * Verifies the device owner using biometrics (Face ID / fingerprint) or the
 * OS screen-lock PIN/pattern/passcode (`disableDeviceFallback: false`).
 *
 * If no screen lock is configured on the device, returns `no_lock_enrolled`
 * so a user is never permanently locked out of cancelling an active SOS.
 */
export async function confirmDeviceOwner(promptMessage: string): Promise<DeviceAuthResult> {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) {
      return { ok: true, reason: 'no_lock_enrolled' };
    }

    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Keep Active',
      disableDeviceFallback: false,
    });

    if (result.success === true) {
      return { ok: true, reason: 'authenticated' };
    }

    return { ok: false, reason: 'cancelled' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}
