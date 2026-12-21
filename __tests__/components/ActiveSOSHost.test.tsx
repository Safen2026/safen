/**
 * One active-SOS modal for the whole app: the host owns the emergency screen,
 * so any number of SOSButtons can be mounted without a second modal or a
 * second recording.
 */
import React from 'react';
import { Animated, Dimensions } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Session } from '@supabase/supabase-js';
import { ActiveSOSHost } from '../../src/components/ActiveSOSHost';
import { SOSButton } from '../../src/components/SOSButton';
import { AlertProvider } from '../../src/context/AlertContext';
import { SessionContext } from '../../src/context/SessionContext';
import { HapticsProvider } from '../../src/context/HapticsContext';
import { useAlert, type ActiveAlert, type AlertResult } from '../../src/hooks/useAlert';
import { getAuthSessionWithOfflineFallback } from '../../src/lib/supabase';
import { showToast } from '../../src/utils/toast';
import { customAlert } from '../../src/utils/customAlert';
import RootLayout from '../../app/_layout';

jest.setTimeout(30000);

const mockStartRecording = jest.fn();
const mockStopRecording = jest.fn();
const mockRecorderMounted = jest.fn();
const mockRecorderUnmounted = jest.fn();
let mockAuthChange: (event: string, session: unknown) => void;

jest.mock('../../src/hooks/useAlert', () => ({ useAlert: jest.fn() }));
jest.mock('../../src/hooks/useEmergencyRecording', () => ({
  useEmergencyRecording: () => {
    // The real hook stops everything when it unmounts.
    jest.requireActual('react').useEffect(() => {
      mockRecorderMounted();
      return mockRecorderUnmounted;
    }, []);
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
jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
  MaterialCommunityIcons: () => null,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// Everything else app/_layout.tsx starts up. The Stack stands in for the app's
// screens and shows two SOS buttons, like Home plus the Mike chat.
jest.mock('expo-router', () => {
  const { SOSButton: Button } = jest.requireActual('../../src/components/SOSButton');
  const Stack = () => <><Button /><Button /></>;
  Stack.Screen = () => null;
  return { Stack };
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
jest.mock('../../src/context/NotificationsContext', () => ({
  NotificationsProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../../src/hooks/usePushNotifications', () => ({ usePushNotifications: jest.fn() }));
jest.mock('../../src/hooks/useAppUpdates', () => ({
  useAppUpdates: () => ({ isUpdateReady: false, applyUpdate: jest.fn(), dismissUpdate: jest.fn() }),
}));
jest.mock('../../src/services/backgroundLocation', () => ({}));

const USER_1 = { user: { id: 'user-1' } } as Session;
const USER_2 = { user: { id: 'user-2' } } as Session;
const ALERT: ActiveAlert = { id: 'alert-1', userId: 'user-1', type: 'sos', scope: 'both' };
const SOS_BUTTON = 'Swipe right to trigger SOS';
const EMERGENCY_SCREEN = 'EMERGENCY SOS';

const triggerAlert = jest.fn();
const cancelAlert = jest.fn();

let setAlert: (alert: ActiveAlert | null) => void;
let setSending: (sending: boolean) => void;

/** Stands in for useAlert with real React state, so every consumer sees the same alert. */
function fakeAlert({ initial = null as ActiveAlert | null, result = 'ok' as AlertResult, cancelOk = true, sending = false } = {}) {
  (useAlert as jest.Mock).mockImplementation(() => {
    const [activeAlert, setActiveAlert] = React.useState(initial);
    const [loading, setLoading] = React.useState(sending);
    setAlert = setActiveAlert;
    setSending = setLoading;
    return {
      loading,
      loadingMessage: null,
      activeAlert,
      broadcastScope: 'both',
      setBroadcastScope: jest.fn(),
      isEscalating: false,
      escalateToCommunity: jest.fn(),
      triggerAlert: async (type: string) => {
        triggerAlert(type);
        if (result === 'ok') setActiveAlert(ALERT);
        return result;
      },
      cancelAlert: async () => {
        cancelAlert();
        if (cancelOk) setActiveAlert(null);
        return cancelOk;
      },
    };
  });
}

const renderHostWithTwoButtons = () =>
  render(
    <HapticsProvider>
      <SessionContext.Provider value={USER_1}>
        <AlertProvider>
          <SOSButton />
          <SOSButton />
          <ActiveSOSHost />
        </AlertProvider>
      </SessionContext.Provider>
    </HapticsProvider>
  );

/** Screen-reader activation. fireEvent skips the thumb because its pan responder declines on touch start. */
async function triggerFrom(index: number) {
  const thumb = screen.getAllByLabelText(SOS_BUTTON)[index];
  await act(async () => {
    thumb.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
  });
}

/** A full left-to-right drag through the thumb's real pan responder. */
async function swipe(index: number) {
  const thumb = () => screen.getAllByLabelText(SOS_BUTTON)[index].props;
  const touch = (x: number, time: number) => ({
    nativeEvent: { touches: [{}] },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: time,
      touchBank: [{
        touchActive: true, currentTimeStamp: time,
        currentPageX: x, currentPageY: 0, previousPageX: 0, previousPageY: 0,
      }],
    },
  });
  await act(async () => {
    const start = touch(20, 2);
    const end = touch(Dimensions.get('window').width, 3);
    thumb().onStartShouldSetResponderCapture(touch(0, 1));
    thumb().onMoveShouldSetResponderCapture(start);
    if (!thumb().onMoveShouldSetResponder(start)) return;
    thumb().onResponderGrant(start);
    thumb().onResponderMove(end);
    thumb().onResponderRelease(end);
  });
}

async function cancelSos() {
  await fireEvent.press(screen.getByLabelText('Cancel SOS'));
  await act(async () => {
    await fireEvent.press(screen.getByLabelText('Confirm Cancel SOS'));
    // The modal waits 500 ms for the camera to save its clip before cancelling.
    await new Promise<void>((resolve) => setTimeout(resolve, 600));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  // The slider and sonar loops never end, which keeps act() from settling.
  jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
  // Springs finish at once, so a released swipe triggers without waiting on frames.
  jest.spyOn(Animated, 'spring').mockReturnValue({
    start: (done?: Animated.EndCallback) => done?.({ finished: true }), stop: jest.fn(), reset: jest.fn(),
  });
  fakeAlert();
});

describe('ActiveSOSHost with two SOS buttons', () => {
  it('shows one emergency screen and starts one recording for an active alert', async () => {
    fakeAlert({ initial: ALERT });
    await renderHostWithTwoButtons();

    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
    expect(mockStartRecording).toHaveBeenCalledWith('alert-1');
  });

  it('shows nothing when there is no alert', async () => {
    await renderHostWithTwoButtons();

    expect(screen.getAllByLabelText(SOS_BUTTON)).toHaveLength(2);
    expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();
    expect(mockStartRecording).not.toHaveBeenCalled();
  });

  it.each([0, 1])('opens one emergency screen when button %i triggers', async (index) => {
    await renderHostWithTwoButtons();
    await triggerFrom(index);

    expect(triggerAlert).toHaveBeenCalledTimes(1);
    expect(triggerAlert).toHaveBeenCalledWith('sos');
    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
  });

  it.each(['sms', 'no_contacts', false] as AlertResult[])(
    'opens no emergency screen when the trigger returns %s',
    async (result) => {
      fakeAlert({ result });
      await renderHostWithTwoButtons();
      await triggerFrom(0);

      expect(triggerAlert).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();
      expect(customAlert).toHaveBeenCalledTimes(result === 'sms' ? 0 : 1);
    }
  );

  it('cancels once, shows the toast, and frees both buttons', async () => {
    await renderHostWithTwoButtons();
    await triggerFrom(1);
    expect(screen.queryAllByLabelText(/SOS Broadcast audience/)).toHaveLength(0);

    await cancelSos();

    expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();
    expect(cancelAlert).toHaveBeenCalledTimes(1);
    expect(mockStopRecording).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith({
      title: 'SOS Cancelled',
      subtitle: 'Your contacts have been updated.',
    });
    // The audience pill is hidden during an SOS and returns on both buttons.
    expect(screen.getAllByLabelText(/SOS Broadcast audience/)).toHaveLength(2);
  });

  it('stays open without a toast when cancelling fails', async () => {
    fakeAlert({ initial: ALERT, cancelOk: false });
    await renderHostWithTwoButtons();
    await cancelSos();

    expect(customAlert).toHaveBeenCalledWith('Error', 'Could not cancel SOS. Please try again.');
    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('SOSButton mounted while swipes are blocked', () => {
  it('works after the active alert is cancelled, and not before', async () => {
    fakeAlert({ initial: ALERT });
    await renderHostWithTwoButtons();
    await swipe(1);
    expect(triggerAlert).not.toHaveBeenCalled();

    await cancelSos();
    await swipe(1);

    expect(triggerAlert).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
  });

  it('works after sending fails, and not before', async () => {
    fakeAlert({ sending: true });
    await renderHostWithTwoButtons();
    await swipe(1);
    expect(triggerAlert).not.toHaveBeenCalled();

    await act(async () => setSending(false));
    await swipe(1);

    expect(triggerAlert).toHaveBeenCalledTimes(1);
  });

  it('ignores a swipe on a button mounted before the alert', async () => {
    await renderHostWithTwoButtons();
    await swipe(0);
    expect(triggerAlert).toHaveBeenCalledTimes(1);

    await swipe(1);
    expect(triggerAlert).toHaveBeenCalledTimes(1);
  });
});

describe('RootLayout', () => {
  const changeSession = (event: string, session: Session | null) =>
    act(async () => mockAuthChange(event, session));

  const renderRoot = async (session: unknown) => {
    (getAuthSessionWithOfflineFallback as jest.Mock).mockResolvedValue(session);
    await render(<RootLayout />);
    await act(async () => {});
    await waitFor(() => expect(screen.getAllByLabelText(SOS_BUTTON)).toHaveLength(2));
  };

  it('mounts the emergency screen once for a signed-in user', async () => {
    fakeAlert({ initial: ALERT });
    await renderRoot(USER_1);

    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
  });

  it('shows no emergency screen without a session', async () => {
    fakeAlert({ initial: ALERT });
    await renderRoot(null);

    expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();
    expect(mockRecorderMounted).not.toHaveBeenCalled();
    expect(mockStartRecording).not.toHaveBeenCalled();
  });

  it('keeps the screen open and recording when the session is lost', async () => {
    fakeAlert({ initial: ALERT });
    await renderRoot(USER_1);
    await changeSession('SIGNED_OUT', null);

    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
    expect(mockStopRecording).not.toHaveBeenCalled();
    expect(mockRecorderUnmounted).not.toHaveBeenCalled();
  });

  it('opens nothing for an alert that appears after the session is lost', async () => {
    await renderRoot(USER_1);
    await changeSession('SIGNED_OUT', null);
    await act(async () => setAlert(ALERT));

    expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();
    expect(mockStartRecording).not.toHaveBeenCalled();
  });

  it('needs a session again once the open alert has ended', async () => {
    fakeAlert({ initial: ALERT });
    await renderRoot(USER_1);
    await changeSession('SIGNED_OUT', null);
    await act(async () => setAlert(null));
    expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();

    await act(async () => setAlert({ ...ALERT, id: 'alert-2' }));
    expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();

    await changeSession('SIGNED_IN', USER_1);
    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
  });

  it("closes the screen and stops recording when a different user signs in", async () => {
    fakeAlert({ initial: ALERT });
    await renderRoot(USER_1);
    await changeSession('SIGNED_OUT', null);
    await changeSession('SIGNED_IN', USER_2);

    expect(screen.queryByText(EMERGENCY_SCREEN)).toBeNull();
    expect(mockRecorderUnmounted).toHaveBeenCalledTimes(1);
    expect(cancelAlert).not.toHaveBeenCalled();
  });

  it('reports a failed cancel, not a success, without a session', async () => {
    fakeAlert({ initial: ALERT });
    await renderRoot(USER_1);
    await changeSession('SIGNED_OUT', null);
    await cancelSos();

    expect(customAlert).toHaveBeenCalledWith('Error', 'Could not cancel SOS. Please try again.');
    expect(showToast).not.toHaveBeenCalled();
    expect(screen.getAllByText(EMERGENCY_SCREEN)).toHaveLength(1);
  });
});
