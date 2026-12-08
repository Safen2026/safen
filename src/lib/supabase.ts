import 'react-native-url-polyfill/auto';
import { AppState } from 'react-native';
import { secureStorage } from './secureStorage';
import { createClient, type Session } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase env vars. Make sure EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY are set in your .env file.'
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: secureStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Tells Supabase to automatically start/stop the background refresh timer based on AppState.
// This prevents Supabase from keeping the app awake in the background and draining battery.
AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
});

function getSupabaseStorageKey(): string | null {
  try {
    const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
    return projectRef ? `sb-${projectRef}-auth-token` : null;
  } catch {
    return null;
  }
}

/**
 * Returns the active Supabase session, falling back to the persisted session in
 * SecureStore if the device is offline and Supabase could not refresh an expired JWT.
 * Returns null after an explicit sign-out or server-side token revocation.
 */
export async function getAuthSessionWithOfflineFallback(): Promise<Session | null> {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (session) return session;
  if (!error) return null;

  const storageKey = getSupabaseStorageKey();
  if (!storageKey) return null;

  try {
    const raw = await secureStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Session> | null;
    if (parsed && typeof parsed.refresh_token === 'string' && parsed.user?.id) {
      return parsed as Session;
    }
  } catch {
    // Corrupted cache — treat as signed out.
  }
  return null;
}