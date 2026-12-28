import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';

export const SOS_CANCEL_LOCK_KEY = '@safen_sos_cancel_lock_enabled';

export type DeviceAuthResult =
  | { ok: true; reason: 'authenticated' | 'no_lock_enrolled' }
  | { ok: false; reason: 'cancelled' | 'error' };

/**
 * Reads the user's "Lock to Cancel SOS" preference.
 * Fails secure (defaults to `true`) when unset or if storage read fails.
 */
export async function getSosCancelLockEnabled(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(SOS_CANCEL_LOCK_KEY);
    return raw !== 'false';
  } catch {
    return true;
  }
}

/**
 * Persists the user's "Lock to Cancel SOS" preference on device.
 */
export async function setSosCancelLockEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(SOS_CANCEL_LOCK_KEY, enabled ? 'true' : 'false');
}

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
