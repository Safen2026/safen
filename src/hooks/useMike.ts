import { useSyncExternalStore } from 'react';
import { mikeSession, type SessionState } from '../lib/mikeSession';

/** The current chat, or null when none is open. Re-renders when it changes. */
export function useMike(): SessionState | null {
  return useSyncExternalStore(mikeSession.subscribe, mikeSession.getState, mikeSession.getState);
}
