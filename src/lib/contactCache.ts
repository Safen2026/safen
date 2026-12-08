import { secureStorage } from './secureStorage';

export type CachedContact = {
  name: string;
  phone: string;
  status: string;
};

type CacheEnvelope = {
  cachedAt?: number;
  contacts?: CachedContact[];
};

export const getContactsCacheKey = (userId: string): string => `safen_cached_contacts_${userId}`;

/**
 * Safely parses cached contact JSON supporting both the current `{ cachedAt, contacts }`
 * envelope format and legacy plain-array caches.
 */
export function parseCachedContacts(raw: string | null): CachedContact[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as CachedContact[] | CacheEnvelope | null;
    if (!parsed) return [];
    if (Array.isArray(parsed)) return parsed;
    return Array.isArray(parsed.contacts) ? parsed.contacts : [];
  } catch {
    return [];
  }
}

/**
 * Reads accepted emergency contacts with non-empty phone numbers from SecureStore.
 */
export async function getCachedAcceptedContacts(
  userId: string,
): Promise<{ name: string; phone: string }[]> {
  const raw = await secureStorage.getItem(getContactsCacheKey(userId));
  return parseCachedContacts(raw)
    .filter((c) => c.status === 'accepted' && c.phone?.trim().length > 0)
    .map((c) => ({ name: c.name || 'Contact', phone: c.phone.trim() }));
}
