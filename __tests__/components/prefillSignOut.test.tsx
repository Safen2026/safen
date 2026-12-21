/**
 * Whatever Mike prepared for one person must not reach the next. The root
 * layout hears every sign-out, so it clears waiting prefills there.
 */
import React from 'react';
import { act, render } from '@testing-library/react-native';
import RootLayout from '../../app/_layout';
import { setPrefill, takePrefill } from '../../src/lib/prefill';
import { getAuthSessionWithOfflineFallback } from '../../src/lib/supabase';

jest.setTimeout(30000);

let mockAuthChange: (event: string, session: unknown) => void;

jest.mock('expo-router', () => {
  const Stack = Object.assign(() => null, { Screen: () => null });
  return { Stack, router: { replace: jest.fn() } };
});
jest.mock('@react-navigation/native', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
  DefaultTheme: { colors: {} },
  DarkTheme: { colors: {} },
}));
jest.mock('../../src/lib/supabase', () => ({
  getAuthSessionWithOfflineFallback: jest.fn(),
  supabase: {
    auth: {
      onAuthStateChange: (callback: typeof mockAuthChange) => {
        mockAuthChange = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      },
    },
  },
}));
jest.mock('../../src/hooks/useAlert', () => ({
  useAlert: () => ({ activeAlert: null, loading: false, forgetActiveAlert: jest.fn() }),
}));
jest.mock('../../src/components/ActiveSOSHost', () => ({ ActiveSOSHost: () => null }));
jest.mock('../../src/context/NotificationsContext', () => ({
  NotificationsProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../../src/hooks/usePushNotifications', () => ({ usePushNotifications: jest.fn() }));
jest.mock('../../src/hooks/useAppUpdates', () => ({
  useAppUpdates: () => ({ isUpdateReady: false, applyUpdate: jest.fn(), dismissUpdate: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }));
jest.mock('../../src/services/backgroundLocation', () => ({}));

const USER = { user: { id: 'user-1' } };

beforeEach(async () => {
  jest.clearAllMocks();
  (getAuthSessionWithOfflineFallback as jest.Mock).mockResolvedValue(USER);
  await render(<RootLayout />);
  await act(async () => {});
});

describe('prefills and sign-out', () => {
  it('clears every waiting prefill when the user signs out', async () => {
    setPrefill('contact', { name: 'Ada', phone: '08012345678', relationship: '' });
    setPrefill('checkIn', { destination: 'Home', minutes: 30 });
    await act(async () => mockAuthChange('SIGNED_OUT', null));
    expect(takePrefill('contact')).toBeNull();
    expect(takePrefill('checkIn')).toBeNull();
  });

  it('keeps a waiting prefill through an ordinary token refresh', async () => {
    setPrefill('checkIn', { destination: 'Home', minutes: 30 });
    await act(async () => mockAuthChange('TOKEN_REFRESHED', USER));
    expect(takePrefill('checkIn')).toEqual({ destination: 'Home', minutes: 30 });
  });
});
