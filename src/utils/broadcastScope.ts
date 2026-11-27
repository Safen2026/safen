import AsyncStorage from '@react-native-async-storage/async-storage';

export const COMMUNITY_RADIUS_METERS = 3000;
export const COMMUNITY_RADIUS_KM = COMMUNITY_RADIUS_METERS / 1000;

export type BroadcastScope = 'both' | 'contacts_only';
export type BroadcastScopeContext = 'home' | 'report' | 'settings';

export const BROADCAST_SCOPE_STORAGE_KEY = '@safen_sos_broadcast_scope';

export interface ScopeOptionMeta {
  scope: BroadcastScope;
  title: string;
  badge: string;
  description: string;
  icon: 'shield-checkmark' | 'lock-closed';
  accentColor: string;
}

export interface ScopeModalCopy {
  title: string;
  subtitle: string;
  footerNote?: string;
  descriptions: Record<BroadcastScope, string>;
}

export const SCOPE_OPTIONS: Record<BroadcastScope, ScopeOptionMeta> = {
  both: {
    scope: 'both',
    title: 'Contacts & Nearby Community',
    badge: `Contacts & Community (${COMMUNITY_RADIUS_KM}km)`,
    description: `Alerts your emergency contacts and notifies verified Safen users within ~${COMMUNITY_RADIUS_KM}km for immediate first response.`,
    icon: 'shield-checkmark',
    accentColor: '#10B981', // emerald
  },
  contacts_only: {
    scope: 'contacts_only',
    title: 'Contacts Only (Discreet)',
    badge: 'Contacts Only (Discreet)',
    description: 'Only alerts your trusted emergency contacts. Keeps all alerts completely private from neighbors.',
    icon: 'lock-closed',
    accentColor: '#F59E0B', // amber
  },
};

const SCOPE_CONTEXT_COPY: Record<BroadcastScopeContext, ScopeModalCopy> = {
  home: {
    title: 'SOS Broadcast Audience',
    subtitle: 'Choose who receives your SOS alerts',
    descriptions: {
      both: SCOPE_OPTIONS.both.description,
      contacts_only: SCOPE_OPTIONS.contacts_only.description,
    },
  },
  report: {
    title: 'Report Audience',
    subtitle: 'Choose who receives this safety report',
    descriptions: {
      both: `Notifies your emergency contacts and alerts verified Safen users within ~${COMMUNITY_RADIUS_KM}km for community awareness.`,
      contacts_only: 'Only notifies your trusted emergency contacts. Keeps this report private from neighbors.',
    },
  },
  settings: {
    title: 'Default Broadcast Audience',
    subtitle: 'Applies to both SOS alerts & safety reports',
    footerNote:
      'Used as your default for both SOS alerts and incident reports. You can still switch it right before triggering an SOS or submitting a report.',
    descriptions: {
      both: `Notifies your emergency contacts and verified Safen users within ~${COMMUNITY_RADIUS_KM}km when you trigger an SOS or submit a report.`,
      contacts_only: 'Only notifies your trusted emergency contacts for SOS alerts and reports. Keeps activity private from neighbors.',
    },
  },
};

export function getScopeModalCopy(context: BroadcastScopeContext): ScopeModalCopy {
  return SCOPE_CONTEXT_COPY[context];
}

/**
 * Reads the user's saved broadcast scope preference from local storage.
 * Defaults to 'both' (community first-responder network).
 */
export async function getStoredBroadcastScope(): Promise<BroadcastScope> {
  try {
    const stored = await AsyncStorage.getItem(BROADCAST_SCOPE_STORAGE_KEY);
    if (stored === 'contacts_only' || stored === 'both') {
      return stored;
    }
  } catch (err) {
    console.warn('[broadcastScope] Failed to read stored scope:', err);
  }
  return 'both';
}

/**
 * Persists the user's broadcast scope preference to local storage.
 */
export async function setStoredBroadcastScope(scope: BroadcastScope): Promise<void> {
  try {
    await AsyncStorage.setItem(BROADCAST_SCOPE_STORAGE_KEY, scope);
  } catch (err) {
    console.warn('[broadcastScope] Failed to write stored scope:', err);
  }
}
