/**
 * The real useAlert when the signed-in user changes while an alert is in memory.
 */
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { Session } from '@supabase/supabase-js';
import { SessionContext } from '../../src/context/SessionContext';
import { useAlert } from '../../src/hooks/useAlert';

jest.setTimeout(30000);

const mockSavedAlert = { id: 'alert-1', type: 'sos', broadcast_scope: 'both' };
let mockUserId = 'user-1';

jest.mock('../../src/lib/supabase', () => {
  const query: Record<string, unknown> = {};
  for (const step of ['select', 'eq', 'gte', 'order', 'limit']) query[step] = () => query;
  query.maybeSingle = async () => ({ data: mockSavedAlert, error: null });
  query.insert = () => ({
    select: () => ({ single: async () => ({ data: { id: 'alert-2' }, error: null }) }),
    then: (done: (result: unknown) => void) => Promise.resolve({ error: null }).then(done),
  });
  const session = () => ({ user: { id: mockUserId } });
  return {
    getAuthSessionWithOfflineFallback: async () => session(),
    supabase: {
      auth: { getSession: async () => ({ data: { session: session() } }) },
      from: () => query,
      channel: () => ({ send: async () => 'ok' }),
    },
  };
});
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: async () => ({ status: 'denied' }),
}));
jest.mock('../../src/lib/emergencySms', () => ({ isOnline: async () => true, sendEmergencySms: jest.fn() }));
jest.mock('../../src/lib/contactCache', () => ({ getCachedAcceptedContacts: jest.fn() }));
jest.mock('../../src/lib/notifications', () => ({
  notifyEmergencyContacts: jest.fn(),
  notifySosCancelled: jest.fn(),
  notifyCommunityNearby: jest.fn(),
}));
jest.mock('../../src/services/backgroundLocation', () => ({
  startBackgroundLocationTracking: jest.fn(),
  stopBackgroundLocationTracking: jest.fn(),
  isBackgroundLocationTrackingActive: jest.fn(),
}));

let signIn: (userId: string | null) => void;

function Providers({ children }: { children: React.ReactNode }) {
  const [userId, setUserId] = React.useState<string | null>('user-1');
  signIn = setUserId;
  const session = userId ? ({ user: { id: userId } } as Session) : null;
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

async function switchTo(userId: string | null) {
  if (userId) mockUserId = userId;
  await act(async () => signIn(userId));
}

beforeEach(() => { mockUserId = 'user-1'; });

it('keeps the alert when the session is lost and the same user returns', async () => {
  const { result } = await renderHook(() => useAlert(), { wrapper: Providers });
  await waitFor(() => expect(result.current.activeAlert?.id).toBe('alert-1'));

  await switchTo(null);
  expect(result.current.activeAlert?.id).toBe('alert-1');
  await switchTo('user-1');
  expect(result.current.activeAlert?.id).toBe('alert-1');
});

it("drops another user's alert, so the new user's own SOS is sent", async () => {
  const { result } = await renderHook(() => useAlert(), { wrapper: Providers });
  await waitFor(() => expect(result.current.activeAlert?.id).toBe('alert-1'));

  await switchTo('user-2');
  expect(result.current.activeAlert).toBeNull();

  await act(async () => { await result.current.triggerAlert('sos'); });
  expect(result.current.activeAlert).toMatchObject({ id: 'alert-2', userId: 'user-2' });
});
