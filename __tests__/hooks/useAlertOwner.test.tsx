/**
 * The real useAlert in the real root layout, against a fake Supabase that, like
 * row-level security, only lets the signed-in user see or update their own rows.
 */
import React from 'react';
import { Animated } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import RootLayout from '../../app/_layout';
import { notifySosCancelled } from '../../src/lib/notifications';
import { startBackgroundLocationTracking } from '../../src/services/backgroundLocation';
import { customAlert } from '../../src/utils/customAlert';
import { showToast } from '../../src/utils/toast';

jest.setTimeout(30000);

type Row = { id: string; user_id: string; type: string; status: string; broadcast_scope: string };

const mockServer = {
  userId: null as string | null,
  alerts: [] as Row[],
  fetches: 0,
  updates: 0,
  /** When set, alert fetches read the row at once but only answer when this resolves. */
  holdFetch: null as Promise<void> | null,
};
let mockAuthChange: (event: string, session: unknown) => void;
const mockReplace = jest.fn();
const mockStartRecording = jest.fn();
const mockStopRecording = jest.fn();
const mockRecorderUnmounted = jest.fn();

const mockSession = () => (mockServer.userId ? { user: { id: mockServer.userId } } : null);

jest.mock('../../src/lib/supabase', () => {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let values: Partial<Row> | null = null;
    let inserted: Row | null = null;
    let returning = false;
    const own = () => mockServer.alerts.filter((row) =>
      row.user_id === mockServer.userId
      && Object.entries(filters).every(([key, value]) => row[key as keyof Row] === value));
    const run = async () => {
      if (table !== 'alerts') return { data: null, error: null };
      if (inserted) { mockServer.alerts.push(inserted); return { data: inserted, error: null }; }
      const rows = own();
      if (values) { mockServer.updates += 1; rows.forEach((row) => Object.assign(row, values)); }
      return { data: returning ? rows : null, error: null };
    };
    const query = {
      select: () => { returning = true; return query; },
      eq: (key: string, value: unknown) => { filters[key] = value; return query; },
      gte: () => query, order: () => query, limit: () => query,
      update: (next: Partial<Row>) => { values = next; return query; },
      insert: (row: Row) => { inserted = { ...row, id: 'alert-new' }; return query; },
      single: run,
      maybeSingle: async () => {
        mockServer.fetches += 1;
        const found = own()[0] ?? null;
        const data = found && { ...found };
        await mockServer.holdFetch;
        return { data, error: null };
      },
      then: (done: (result: unknown) => unknown, failed?: (reason: unknown) => unknown) => run().then(done, failed),
    };
    return query;
  };
  return {
    getAuthSessionWithOfflineFallback: async () => mockSession(),
    supabase: {
      from,
      channel: () => ({ send: async () => 'ok' }),
      auth: {
        getSession: async () => ({ data: { session: mockSession() } }),
        onAuthStateChange: (callback: typeof mockAuthChange) => {
          mockAuthChange = callback;
          return { data: { subscription: { unsubscribe: jest.fn() } } };
        },
      },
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
  notifySosCancelled: jest.fn(async () => {}),
  notifyCommunityNearby: jest.fn(),
}));
jest.mock('../../src/services/backgroundLocation', () => ({
  startBackgroundLocationTracking: jest.fn(),
  stopBackgroundLocationTracking: jest.fn(),
  isBackgroundLocationTrackingActive: jest.fn(),
}));
jest.mock('../../src/hooks/useEmergencyRecording', () => ({
  useEmergencyRecording: () => {
    // The real hook stops everything when it unmounts.
    jest.requireActual('react').useEffect(() => mockRecorderUnmounted, []);
    return {
      phase: 'recording_video_audio',
      durationSeconds: 0,
      startRecording: mockStartRecording,
      stopRecording: mockStopRecording,
      bindCameraRef: jest.fn(),
      onCameraReady: jest.fn(),
    };
  },
}));
jest.mock('../../src/components/SOSFeed', () => ({ SOSFeed: () => null }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn(), toastRef: { current: null } }));
jest.mock('../../src/utils/customAlert', () => ({ customAlert: jest.fn(), customAlertRef: { current: null } }));
jest.mock('expo-camera', () => ({ CameraView: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => {
  const { SOSButton } = jest.requireActual('../../src/components/SOSButton');
  const Stack = () => <SOSButton />;
  Stack.Screen = () => null;
  return { Stack, router: { replace: (href: string) => mockReplace(href) } };
});
jest.mock('@react-navigation/native', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
  DefaultTheme: { colors: {} },
  DarkTheme: { colors: {} },
}));
jest.mock('../../src/context/NotificationsContext', () => ({
  NotificationsProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../../src/hooks/usePushNotifications', () => ({ usePushNotifications: jest.fn() }));
jest.mock('../../src/hooks/useAppUpdates', () => ({
  useAppUpdates: () => ({ isUpdateReady: false, applyUpdate: jest.fn(), dismissUpdate: jest.fn() }),
}));

const EMERGENCY_SCREEN = 'EMERGENCY SOS';
const USER_1_ALERT: Row = {
  id: 'alert-1', user_id: 'user-1', type: 'sos', status: 'active', broadcast_scope: 'both',
};

const isOpen = () => screen.queryAllByText(EMERGENCY_SCREEN).length === 1;
/** Waits in short steps, because React only renders when each act() ends. */
async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, Math.min(left, 50))));
  }
}

/** Starts the app and lets it settle, whether or not an alert opens. */
async function startApp() {
  await render(<RootLayout />);
  await waitFor(() => expect(screen.getAllByLabelText('Swipe right to trigger SOS')).toHaveLength(1));
  await wait(20);
}

async function switchTo(userId: string | null, event = userId ? 'SIGNED_IN' : 'SIGNED_OUT') {
  mockServer.userId = userId;
  await act(async () => mockAuthChange(event, mockSession()));
  await wait(20);
}

async function triggerSos() {
  await act(async () => {
    screen.getByLabelText('Swipe right to trigger SOS').props
      .onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
  });
  await wait(20);
}

async function cancelSos(settleMs: number) {
  await fireEvent.press(screen.getByLabelText('Cancel SOS'));
  // Not fireEvent: it waits for the whole async handler, hiding the steps in between.
  await act(async () => { screen.getByLabelText('Confirm Cancel SOS').props.onClick({}); });
  await wait(settleMs);
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockServer, {
    userId: 'user-1', alerts: [{ ...USER_1_ALERT }], fetches: 0, updates: 0, holdFetch: null,
  });
  // The slider and sonar loops never end, which keeps act() from settling.
  jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
});

describe('app start', () => {
  it('fetches the active alert once and starts one recording', async () => {
    await startApp();

    expect(isOpen()).toBe(true);
    expect(mockServer.fetches).toBe(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
    expect(mockRecorderUnmounted).not.toHaveBeenCalled();
  });

  it('never replaces an SOS sent while the fetch was still running', async () => {
    let answerFetch = () => {};
    mockServer.holdFetch = new Promise<void>((resolve) => { answerFetch = resolve; });
    await startApp();
    await triggerSos();
    expect(mockStartRecording).toHaveBeenCalledWith('alert-new');

    answerFetch();
    await wait(20);

    expect(isOpen()).toBe(true);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
  });
});

describe('signed out during an SOS', () => {
  it('closes the screen, says so, goes to sign-in, and brings the SOS back after sign-in', async () => {
    const openWhenTold: boolean[] = [];
    (customAlert as jest.Mock).mockImplementation(() => openWhenTold.push(isOpen()));
    await startApp();
    await switchTo(null);
    expect(isOpen()).toBe(true);

    // The cancel dialog closes first, then the screen, then the message shows.
    await cancelSos(200);
    expect(screen.queryByLabelText('Confirm Cancel SOS')).toBeNull();
    expect(isOpen()).toBe(true);
    await wait(1300);

    expect(isOpen()).toBe(false);
    expect(customAlert).toHaveBeenCalledTimes(1);
    expect(customAlert).toHaveBeenCalledWith(
      "You're signed out", 'Your SOS is still active. Sign in to cancel it.', undefined, { type: 'warning' });
    expect(openWhenTold).toEqual([false]);
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith('/auth');
    // The session check comes first; the recorder then stops by unmounting.
    expect(mockStopRecording).not.toHaveBeenCalled();
    expect(mockRecorderUnmounted).toHaveBeenCalledTimes(1);
    // Nothing on the server or for the contacts changed.
    expect(mockServer.updates).toBe(0);
    expect(mockServer.alerts[0].status).toBe('active');
    expect(notifySosCancelled).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();

    (startBackgroundLocationTracking as jest.Mock).mockClear();
    await switchTo('user-1');
    expect(isOpen()).toBe(true);
    expect(startBackgroundLocationTracking).toHaveBeenCalledWith('alert-1');

    await cancelSos(700);
    expect(isOpen()).toBe(false);
    expect(mockServer.alerts[0].status).toBe('cancelled');
    expect(notifySosCancelled).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith({
      title: 'SOS Cancelled', subtitle: 'Your contacts have been updated.',
    });
  });

  it('gives a new swipe its normal result once the screen is closed', async () => {
    await startApp();
    await switchTo(null);
    await cancelSos(1500);
    (customAlert as jest.Mock).mockClear();

    await triggerSos();
    expect(customAlert).toHaveBeenCalledWith('SOS Failed', 'Could not activate SOS. Please try again.');
  });

  it('stays open, and says nothing, if the session returns while closing', async () => {
    await startApp();
    await switchTo(null);
    await cancelSos(100);
    await switchTo('user-1');
    await wait(1500);

    expect(isOpen()).toBe(true);
    expect(customAlert).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
  });
});

describe('changing user', () => {
  it("hides user 1's alert from user 2, whose own SOS works, and restores it for user 1", async () => {
    await startApp();
    await switchTo(null);
    await switchTo('user-2');
    expect(isOpen()).toBe(false);
    expect(mockRecorderUnmounted).toHaveBeenCalledTimes(1);

    await triggerSos();
    expect(isOpen()).toBe(true);
    expect(mockStartRecording).toHaveBeenLastCalledWith('alert-new');
    await cancelSos(700);
    expect(mockServer.alerts.map((row) => row.status)).toEqual(['active', 'cancelled']);

    await switchTo(null);
    await switchTo('user-1');
    expect(isOpen()).toBe(true);
    expect(mockStartRecording).toHaveBeenLastCalledWith('alert-1');
  });

  it('ignores a late fetch for the previous user', async () => {
    let answerFetch = () => {};
    mockServer.holdFetch = new Promise<void>((resolve) => { answerFetch = resolve; });
    await startApp();
    mockServer.holdFetch = null;
    await switchTo(null);
    await switchTo('user-2');
    answerFetch();
    await wait(20);

    expect(isOpen()).toBe(false);
    expect(startBackgroundLocationTracking).not.toHaveBeenCalled();
    expect(mockStartRecording).not.toHaveBeenCalled();
  });

  it('leaves the screen and recording alone when the token refreshes', async () => {
    await startApp();
    await switchTo('user-1', 'TOKEN_REFRESHED');

    expect(isOpen()).toBe(true);
    expect(mockServer.fetches).toBe(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
    expect(mockRecorderUnmounted).not.toHaveBeenCalled();
  });
});

it('reports a failed cancel when the update matches no row and returns no error', async () => {
  await startApp();
  mockServer.alerts = [];
  await cancelSos(700);

  expect(mockServer.updates).toBe(1);
  expect(customAlert).toHaveBeenCalledWith('Error', 'Could not cancel SOS. Please try again.');
  expect(isOpen()).toBe(true);
  expect(notifySosCancelled).not.toHaveBeenCalled();
  expect(showToast).not.toHaveBeenCalled();
});
