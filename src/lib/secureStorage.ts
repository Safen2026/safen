import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

/**
 * expo-secure-store enforces a 2,048-byte limit per key on Android/iOS.
 * Supabase auth sessions (JWT + refresh token + user metadata) often exceed
 * that limit, so we split values into 1,800-character chunks in SecureStore.
 */
const CHUNK_SIZE = 1800;
const keyQueues = new Map<string, Promise<unknown>>();

function enqueueKeyOp<T>(safeKey: string, op: () => Promise<T>): Promise<T> {
  const prev = keyQueues.get(safeKey) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(op);
  const tracked = next.finally(() => {
    if (keyQueues.get(safeKey) === tracked) {
      keyQueues.delete(safeKey);
    }
  });
  keyQueues.set(safeKey, tracked);
  return next;
}

function toSafeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function getChunkCountKey(safeKey: string): string {
  return `${safeKey}.__chunks`;
}

function getChunkKey(safeKey: string, index: number): string {
  return `${safeKey}.__chunk_${index}`;
}

async function deleteChunks(safeKey: string, startIndex: number, count: number): Promise<void> {
  const deletions: Promise<void>[] = [];
  for (let i = startIndex; i < count; i += 1) {
    deletions.push(SecureStore.deleteItemAsync(getChunkKey(safeKey, i)).catch(() => {}));
  }
  await Promise.all(deletions);
}

/**
 * Hardware-backed storage adapter compatible with Supabase Auth's SupportedStorage.
 * Automatically migrates any existing unencrypted AsyncStorage session into SecureStore.
 */
export const secureStorage = {
  async getItem(key: string): Promise<string | null> {
    const safeKey = toSafeKey(key);
    const countRaw = await SecureStore.getItemAsync(getChunkCountKey(safeKey));

    if (countRaw !== null) {
      const count = Number.parseInt(countRaw, 10);
      if (!Number.isFinite(count) || count <= 0) return null;

      const chunks = await Promise.all(
        Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(getChunkKey(safeKey, i))),
      );
      if (chunks.some((chunk) => chunk === null)) {
        return null;
      }
      return chunks.join('');
    }

    const singleValue = await SecureStore.getItemAsync(safeKey);
    if (singleValue !== null) {
      return singleValue;
    }

    // One-time seamless migration from plaintext AsyncStorage to SecureStore.
    const legacyValue = await AsyncStorage.getItem(key);
    if (legacyValue !== null) {
      await secureStorage.setItem(key, legacyValue);
      return legacyValue;
    }

    return null;
  },

  async setItem(key: string, value: string): Promise<void> {
    const safeKey = toSafeKey(key);
    return enqueueKeyOp(safeKey, async () => {
      const prevCountRaw = await SecureStore.getItemAsync(getChunkCountKey(safeKey));
      const prevCount = prevCountRaw ? Number.parseInt(prevCountRaw, 10) : 0;

      const chunks: string[] = [];
      for (let i = 0; i < value.length; i += CHUNK_SIZE) {
        chunks.push(value.slice(i, i + CHUNK_SIZE));
      }
      if (chunks.length === 0) {
        chunks.push('');
      }

      await Promise.all(
        chunks.map((chunk, index) => SecureStore.setItemAsync(getChunkKey(safeKey, index), chunk)),
      );
      await SecureStore.setItemAsync(getChunkCountKey(safeKey), String(chunks.length));

      if (Number.isFinite(prevCount) && prevCount > chunks.length) {
        await deleteChunks(safeKey, chunks.length, prevCount);
      }

      // Ensure no plaintext copy remains in AsyncStorage.
      await AsyncStorage.removeItem(key).catch(() => {});
    });
  },

  async removeItem(key: string): Promise<void> {
    const safeKey = toSafeKey(key);
    return enqueueKeyOp(safeKey, async () => {
      const countRaw = await SecureStore.getItemAsync(getChunkCountKey(safeKey));
      const count = countRaw ? Number.parseInt(countRaw, 10) : 0;

      if (Number.isFinite(count) && count > 0) {
        await deleteChunks(safeKey, 0, count);
      }

      await Promise.all([
        SecureStore.deleteItemAsync(getChunkCountKey(safeKey)).catch(() => {}),
        SecureStore.deleteItemAsync(safeKey).catch(() => {}),
        AsyncStorage.removeItem(key).catch(() => {}),
      ]);
    });
  },
};
