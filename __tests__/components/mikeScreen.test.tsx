/**
 * Mike's chat screen and the Home button. Mike explains and prepares; nothing runs until
 * the user presses a button. SOS and 112 show at once whenever Mike cannot help.
 */
import React from 'react';
import { AccessibilityInfo, Animated, BackHandler, DeviceEventEmitter, Platform, StyleSheet } from 'react-native';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Session } from '@supabase/supabase-js';
import MikeScreen from '../../app/mike';
import MikeHomeCard from '../../src/components/mike/MikeHomeCard';
import ActionCard from '../../src/components/mike/ActionCard';
import UpdatesCard from '../../src/components/mike/UpdatesCard';
import { SessionContext } from '../../src/context/SessionContext';
import { mikeSession } from '../../src/lib/mikeSession';
import { sendToMike, type ChatResponse, type MikeAction, type UpdateItem, type UpdatesResult } from '../../src/lib/mike';
import { ASSISTANT_NAME, MIKE_ERROR_TEXT } from '../../src/constants/mike';
import { dialEmergencyNumber } from '../../src/utils/emergencyDial';
import { clearPrefills, takePrefill } from '../../src/lib/prefill';
import { POLICE_PRO_NUMBERS } from '../../src/data/policeNumbers';
import { EMERGENCY_GUIDANCE } from '../../src/data/emergencyGuidance';
import { resolveAreaFromCoords, syncPresenceLocation, syncProfileArea } from '../../src/utils/areaResolver';
import * as Location from 'expo-location';

jest.setTimeout(30000);

const mockRouter = {
  push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), replace: jest.fn(), navigate: jest.fn(),
  canGoBack: jest.fn(() => true),
};
let mockFocused = true;
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  // Runs like React Navigation's: the effect runs while focused and cleans up on blur.
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(() => (mockFocused ? callback() : undefined), [callback, mockFocused]),
}));

let mockAccess: { data: unknown; error: unknown } = { data: true, error: null };
jest.mock('../../src/lib/supabase', () => ({
  supabase: { rpc: jest.fn(() => Promise.resolve(mockAccess)) },
}));
jest.mock('../../src/lib/mike', () => ({
  ...jest.requireActual('../../src/lib/mike'),
  sendToMike: jest.fn(),
}));
jest.mock('../../src/utils/areaResolver', () => ({
  resolveAreaFromCoords: jest.fn().mockResolvedValue({ stateCode: 'LA', lgaCode: 'IKJ' }),
  syncProfileArea: jest.fn().mockResolvedValue(undefined),
  syncPresenceLocation: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/utils/emergencyDial', () => ({
  ...jest.requireActual('../../src/utils/emergencyDial'),
  dialEmergencyNumber: jest.fn().mockResolvedValue(true),
}));
const mockTriggerAlert = jest.fn();
let mockScope: 'both' | 'contacts_only' = 'both';
jest.mock('../../src/context/AlertContext', () => ({
  useAlertContext: () => ({
    loading: false,
    loadingMessage: null,
    activeAlert: null,
    broadcastScope: mockScope,
    setBroadcastScope: jest.fn(),
    isEscalating: false,
    escalateToCommunity: jest.fn(),
    triggerAlert: mockTriggerAlert,
    cancelAlert: jest.fn(),
    forgetActiveAlert: jest.fn(),
  }),
}));
// Rendered whenever it is mounted, open or not, so a test can tell it is not there.
jest.mock('../../src/components/BroadcastScopeModal', () => {
  const { Text } = jest.requireActual('react-native');
  return { BroadcastScopeModal: () => <Text>scope-modal</Text> };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const USER = { user: { id: 'u1' } } as Session;
const CONSENT_KEY = 'mike_consent_v1_u1';
const INPUT = `Message to ${ASSISTANT_NAME}`;
const NO_LOCAL = "No recent reports for your area. That doesn't mean it's safe, so stay alert.";
const LAGOS = POLICE_PRO_NUMBERS.find((p) => p.stateCode === 'LA')!;

const reply = (patch: Partial<ChatResponse> = {}): ChatResponse => ({
  status: 'ok',
  text: 'Here is what I can do.',
  immediate_danger: false,
  guidance_topic: null,
  actions: [],
  updates: null,
  remaining: 30,
  ...patch,
});
const failed = (status: 'offline' | 'unavailable' | 'limited'): ChatResponse => ({
  ...reply(), status, text: MIKE_ERROR_TEXT[status], actions: [],
});

let backHandler: (() => boolean | null | undefined) | null = null;

beforeEach(async () => {
  jest.clearAllMocks();
  mikeSession.close();
  clearPrefills();
  mockAccess = { data: true, error: null };
  mockScope = 'both';
  await AsyncStorage.clear();
  await AsyncStorage.setItem(CONSENT_KEY, 'yes');
  (sendToMike as jest.Mock).mockResolvedValue(reply());
  (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
  (Location.getLastKnownPositionAsync as jest.Mock).mockResolvedValue({ coords: { latitude: 6.6, longitude: 3.35 } });
  backHandler = null;
  mockFocused = true;
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    backHandler = handler;
    return {
      remove: () => {
        if (backHandler === handler) backHandler = null;
      },
    };
  });
});

const renderScreen = () =>
  render(
    <SessionContext.Provider value={USER}>
      <MikeScreen />
    </SessionContext.Provider>,
  );

/** Renders the chat and waits for the message box. */
async function openChat() {
  const result = await renderScreen();
  await screen.findByLabelText(INPUT);
  return result;
}

async function send(text: string) {
  await fireEvent.changeText(screen.getByLabelText(INPUT), text);
  await fireEvent.press(screen.getByLabelText('Send'));
  await act(async () => {});
}

const barShown = () => screen.queryByTestId('mike-safety-bar') !== null;
const quickHelpShown = () => screen.queryByTestId('mike-quick-help') !== null;

describe('suggestions run only when pressed', () => {
  const every: MikeAction[] = [
    { type: 'add_contact', name: 'Sister', relationship: 'Sibling', phone: null },
    { type: 'start_check_in', destination: 'Ikeja', minutes: 30 },
    { type: 'share_trip', contact_name: 'Tunde' },
    { type: 'draft_report', category: 'fire', details: 'Smoke', last_seen_at: null, police_reference: null },
    { type: 'show_helpline', state_code: null },
    { type: 'show_helpline', state_code: 'LA' },
    { type: 'open_screen', screen: 'contacts' },
    { type: 'show_sos' },
  ];

  it('a reply with every action type calls no router, dialer, SOS or prefill on render', async () => {
    (sendToMike as jest.Mock).mockResolvedValue(reply({ actions: every }));
    await openChat();
    await send('help me');
    expect(screen.getByText('Add emergency contact')).toBeTruthy();
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(dialEmergencyNumber).not.toHaveBeenCalled();
    expect(mockTriggerAlert).not.toHaveBeenCalled();
    expect(takePrefill('contact')).toBeNull();
    expect(takePrefill('checkIn')).toBeNull();
    expect(takePrefill('shareTrip')).toBeNull();
    expect(takePrefill('report')).toBeNull();
    expect(screen.queryByText('Send SOS')).toBeNull();
  });

  it('runs an action on its button press', async () => {
    (sendToMike as jest.Mock).mockResolvedValue(reply({ actions: [every[0]] }));
    await openChat();
    await send('add my sister');
    await fireEvent.press(screen.getByText('Open form'));
    expect(takePrefill('contact')).toEqual({ name: 'Sister', relationship: 'Sibling', phone: '' });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/(tabs)/contacts');
  });

  it('a state helpline uses the police public relations number and also offers 112', async () => {
    await render(<ActionCard action={{ type: 'show_helpline', state_code: 'LA' }} onOpenSos={jest.fn()} />);
    expect(screen.getByText('Police public relations')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(`Call Lagos police public relations`));
    expect(dialEmergencyNumber).toHaveBeenCalledWith(LAGOS.phone, expect.any(String));
    await fireEvent.press(screen.getByLabelText('Call 112'));
    expect(dialEmergencyNumber).toHaveBeenLastCalledWith('112', expect.any(String));
  });

  it('the null helpline dials 112', async () => {
    await render(<ActionCard action={{ type: 'show_helpline', state_code: null }} onOpenSos={jest.fn()} />);
    await fireEvent.press(screen.getByLabelText('Call 112'));
    expect(dialEmergencyNumber).toHaveBeenCalledWith('112', expect.any(String));
  });
});

describe('the SOS and 112 bar', () => {
  it('is hidden in a normal chat', async () => {
    await openChat();
    await send('how do I add a contact?');
    expect(screen.getByText('Here is what I can do.')).toBeTruthy();
    expect(barShown()).toBe(false);
  });

  it.each([
    ['immediate_danger', reply({ immediate_danger: true, text: 'Swipe SOS or call 112 now if you can.' })],
    ['show_sos', reply({ actions: [{ type: 'show_sos' }] })],
  ])('appears with a reply that has %s, is announced, and stays until the chat closes', async (_name, danger) => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    (sendToMike as jest.Mock).mockResolvedValueOnce(danger).mockResolvedValueOnce(reply());
    const first = await openChat();
    await send('some men dey follow me');
    expect(barShown()).toBe(true);
    // Announced once, by announceForAccessibility, with no live region repeating it.
    expect(announce).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('mike-safety-bar').props.accessibilityLiveRegion).toBeUndefined();
    await send('I am inside a shop now');
    expect(barShown()).toBe(true);
    // Close the chat; the next visit starts without the bar.
    await fireEvent.press(screen.getByLabelText('Close chat'));
    await first.unmount();
    await openChat();
    expect(barShown()).toBe(false);
  });

  describe('the SOS sheet', () => {
    // SOSButton's endless JS-driven loops keep async act from settling on a busy machine.
    let loop: jest.SpyInstance;
    beforeEach(() => {
      loop = jest.spyOn(Animated, 'loop').mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }));
    });
    afterEach(() => {
      loop.mockRestore();
    });

    it('opens the SOS sheet inside the screen, not a Modal, and names the audience', async () => {
      (sendToMike as jest.Mock).mockResolvedValue(reply({ immediate_danger: true }));
      await openChat();
      await send('help');
      await fireEvent.press(screen.getByLabelText('Open SOS'));
      expect(screen.getByText('Send SOS')).toBeTruthy();
      expect(screen.getByText(/Safen users within about 3 km/)).toBeTruthy();
      expect(screen.getByLabelText('Swipe right to trigger SOS')).toBeTruthy();
      expect(mockTriggerAlert).not.toHaveBeenCalled();
      expect(screen.queryByText('scope-modal')).toBeNull();
      // On Android, the chat behind the open sheet is hidden from the screen reader.
      expect(screen.getByTestId('mike-content', { includeHiddenElements: true }).props.importantForAccessibility).toBe('no-hide-descendants');
      await fireEvent.press(screen.getByLabelText('Close SOS'));
      expect(screen.queryByText('Send SOS')).toBeNull();
      expect(screen.getByTestId('mike-content').props.importantForAccessibility).toBe('auto');
    });

    it('with Contacts Only, the sheet does not mention nearby users', async () => {
      mockScope = 'contacts_only';
      (sendToMike as jest.Mock).mockResolvedValue(reply({ immediate_danger: true }));
      await openChat();
      await send('help');
      await fireEvent.press(screen.getByLabelText('Open SOS'));
      expect(screen.getByText('Alerts your contacts who joined Safen and accepted, with your location.')).toBeTruthy();
      expect(screen.queryByText(/3 km/)).toBeNull();
      // Closing stops the swipe's animations before the test ends.
      await fireEvent.press(screen.getByLabelText('Close SOS'));
    });
  });

  it('Call 112 in the bar opens the dialer', async () => {
    (sendToMike as jest.Mock).mockResolvedValue(reply({ immediate_danger: true }));
    await openChat();
    await send('help');
    await fireEvent.press(screen.getAllByLabelText('Call 112')[0]);
    expect(dialEmergencyNumber).toHaveBeenCalledWith('112', expect.any(String));
  });
});

describe('during the access check', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('a fast check into a normal chat never shows the bar', async () => {
    await renderScreen();
    expect(barShown()).toBe(false);
    await screen.findByLabelText(INPUT);
    expect(barShown()).toBe(false);
  });

  it('a check still running at 2 s shows the bar, which stays after the chat opens', async () => {
    jest.useFakeTimers();
    const { supabase } = jest.requireMock('../../src/lib/supabase');
    let answer: (v: unknown) => void = () => {};
    (supabase.rpc as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await renderScreen();
    await act(async () => {
      jest.advanceTimersByTime(1900);
    });
    expect(barShown()).toBe(false);
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(barShown()).toBe(true);
    await act(async () => {
      answer({ data: true, error: null });
    });
    await screen.findByLabelText(INPUT);
    expect(barShown()).toBe(true);
  });
});

describe('when Mike cannot help, SOS, 112 and quick help show at once', () => {
  it.each(['offline', 'unavailable', 'limited'] as const)('after a send that comes back %s', async (status) => {
    (sendToMike as jest.Mock).mockResolvedValue(failed(status));
    await openChat();
    await send('how do I share my trip?');
    expect(barShown()).toBe(true);
    expect(quickHelpShown()).toBe(true);
    expect(screen.getByText(MIKE_ERROR_TEXT[status])).toBeTruthy();
  });

  it('in quick_help mode, with no message box', async () => {
    mockAccess = { data: false, error: null };
    await renderScreen();
    await screen.findByTestId('mike-quick-help');
    expect(barShown()).toBe(true);
    expect(screen.queryByLabelText(INPUT)).toBeNull();
  });

  it('quick help opens the bundled card for a topic', async () => {
    mockAccess = { data: false, error: null };
    await renderScreen();
    await screen.findByTestId('mike-quick-help');
    await fireEvent.press(screen.getByLabelText('Fire'));
    const fire = EMERGENCY_GUIDANCE.find((c) => c.topic === 'fire')!;
    expect(screen.getByText(fire.title)).toBeTruthy();
  });

  it('"Not now" on the consent screen opens quick help', async () => {
    await AsyncStorage.removeItem(CONSENT_KEY);
    await renderScreen();
    await screen.findByText(`Before you chat with ${ASSISTANT_NAME}`);
    expect(screen.getByText('In danger, use SOS or call 112.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Not now'));
    expect(quickHelpShown()).toBe(true);
    expect(barShown()).toBe(true);
    expect(screen.queryByLabelText(INPUT)).toBeNull();
    expect(await AsyncStorage.getItem(CONSENT_KEY)).toBeNull();
  });

  it('"I understand, start" stores consent for this user and opens the chat', async () => {
    await AsyncStorage.removeItem(CONSENT_KEY);
    await renderScreen();
    await fireEvent.press(await screen.findByText('I understand, start'));
    expect(await screen.findByLabelText(INPUT)).toBeTruthy();
    expect(await AsyncStorage.getItem(CONSENT_KEY)).not.toBeNull();
  });
});

describe('the Home button', () => {
  const CHAT_LABEL = `Chat with ${ASSISTANT_NAME}, your Safen AI assistant`;
  const QUICK_HELP_LABEL = `Quick help from ${ASSISTANT_NAME}: safety steps, SOS and 112`;

  it('is announced as quick help in quick_help mode', async () => {
    mockAccess = { data: false, error: null };
    await render(<MikeHomeCard />);
    expect(await screen.findByLabelText(QUICK_HELP_LABEL)).toBeTruthy();
    expect(screen.queryByLabelText(CHAT_LABEL)).toBeNull();
  });

  it('is a round robot button with no text, announced as chat when the chat is on, and opens the screen', async () => {
    await render(<MikeHomeCard />);
    expect(await screen.findByLabelText(CHAT_LABEL)).toBeTruthy();
    expect(screen.getByTestId('mike-robot', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(`Chat with ${ASSISTANT_NAME}`)).toBeNull();
    await fireEvent.press(screen.getByRole('button'));
    expect(mockRouter.push).toHaveBeenCalledWith('/mike');
  });

  it('floats at the bottom right', async () => {
    await render(<MikeHomeCard />);
    const style = StyleSheet.flatten(screen.getByTestId('mike-button').props.style);
    expect(style).toMatchObject({ position: 'absolute', right: 16, bottom: 16 });
  });

  it('a double tap opens one Mike screen, and it opens again after Home is focused again', async () => {
    const view = await render(<MikeHomeCard />);
    await screen.findByLabelText(CHAT_LABEL);
    await fireEvent.press(screen.getByRole('button'));
    await fireEvent.press(screen.getByRole('button'));
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    // Leave Home and come back.
    mockFocused = false;
    await view.rerender(<MikeHomeCard />);
    mockFocused = true;
    await view.rerender(<MikeHomeCard />);
    await fireEvent.press(screen.getByRole('button'));
    expect(mockRouter.push).toHaveBeenCalledTimes(2);
  });
});

describe('the message box', () => {
  const keyboardAt = (screenY: number) => ({
    duration: 0, easing: 'keyboard', endCoordinates: { screenX: 0, screenY, width: 400, height: 800 - screenY },
  });

  it.each(['android', 'ios'] as const)('moves above the keyboard on %s', async (os) => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    try {
      await openChat();
      const area = () => screen.getByTestId('mike-keyboard-area');
      await fireEvent(area(), 'layout', { persist() {}, nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
      await act(async () => {
        DeviceEventEmitter.emit(os === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', keyboardAt(500));
      });
      expect(StyleSheet.flatten(area().props.style).paddingBottom).toBe(300);
      // Android's closing event stops above the navigation bar; that must not leave a gap.
      await act(async () => {
        DeviceEventEmitter.emit(os === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', keyboardAt(776));
      });
      expect(StyleSheet.flatten(area().props.style).paddingBottom).toBe(0);
    } finally {
      platform.restore();
    }
  });

  it('stops at 1,000 characters and shows a counter from 900', async () => {
    await openChat();
    const input = screen.getByLabelText(INPUT);
    expect(input.props.maxLength).toBe(1000);
    await fireEvent.changeText(input, 'x'.repeat(899));
    expect(screen.queryByText(/899/)).toBeNull();
    await fireEvent.changeText(input, 'x'.repeat(900));
    expect(screen.getByText(/900/)).toBeTruthy();
  });

  it('keeps the user\'s text visible with "Try again" after a failed send', async () => {
    (sendToMike as jest.Mock).mockResolvedValueOnce(failed('unavailable')).mockResolvedValueOnce(reply());
    await openChat();
    await send('How do I share my trip with my brother?');
    expect(screen.getAllByText('How do I share my trip with my brother?').length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByText('Try again'));
    await act(async () => {});
    expect(sendToMike).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Here is what I can do.')).toBeTruthy();
  });

  it('cannot send while a reply is pending', async () => {
    (sendToMike as jest.Mock).mockReturnValue(new Promise(() => {}));
    await openChat();
    await send('first');
    await fireEvent.changeText(screen.getByLabelText(INPUT), 'second');
    expect(screen.getByLabelText('Send').props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Send'));
    expect(sendToMike).toHaveBeenCalledTimes(1);
  });
});

describe('replies', () => {
  it('render the bundled guidance card for guidance_topic, and Mike\'s text politely', async () => {
    (sendToMike as jest.Mock).mockResolvedValue(reply({ guidance_topic: 'fire', text: 'Get out now.' }));
    await openChat();
    await send('fire!');
    const fire = EMERGENCY_GUIDANCE.find((c) => c.topic === 'fire')!;
    expect(screen.getByText(fire.title)).toBeTruthy();
    const bubble = screen.getByText('Get out now.');
    let node: typeof bubble | null = bubble;
    let polite = false;
    while (node) {
      if (node.props.accessibilityLiveRegion === 'polite') polite = true;
      node = node.parent as typeof bubble | null;
    }
    expect(polite).toBe(true);
  });
});

const item = (patch: Partial<UpdateItem>): UpdateItem => ({
  id: 'i1', kind: 'news', headline: 'Headline', summary: 'Summary', category: 'security', severity: 'medium',
  occurred_at: new Date().toISOString(), source_label: 'Punch', source_url: null, scope: 'state', ...patch,
});
const updates = (patch: Partial<UpdatesResult>): UpdatesResult => ({
  local: [], national: [], areaKnown: true, nearbySearched: true,
  newsAreaUpdatedAt: new Date().toISOString(), positionUpdatedAt: new Date().toISOString(), ...patch,
});

describe('updates', () => {
  it('shows each source label, with national items under "Across Nigeria"', async () => {
    await render(
      <UpdatesCard
        updates={updates({
          local: [item({ id: 'a', headline: 'Road blocked', source_label: 'Unverified · 1 report', kind: 'community', scope: 'nearby' })],
          national: [item({ id: 'b', headline: 'Flood warning', source_label: 'Channels TV', scope: 'national' })],
        })}
      />,
    );
    expect(screen.getByText('Unverified · 1 report')).toBeTruthy();
    expect(screen.getByText('Channels TV')).toBeTruthy();
    expect(screen.getByText('Across Nigeria')).toBeTruthy();
    const national = screen.getByTestId('updates-national');
    expect(national).toContainElement(screen.getByText('Flood warning'));
    expect(national).not.toContainElement(screen.getByText('Road blocked'));
  });

  it('says an empty local list does not mean the area is safe', async () => {
    await render(<UpdatesCard updates={updates({})} />);
    expect(screen.getByText(NO_LOCAL)).toBeTruthy();
  });

  it('shows when an area over 24 hours old was last updated', async () => {
    const old = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
    await render(<UpdatesCard updates={updates({ newsAreaUpdatedAt: old, local: [item({})] })} />);
    expect(screen.getByText(/last updated/i)).toBeTruthy();
  });

  it('does not show "last updated" for a fresh area', async () => {
    await render(<UpdatesCard updates={updates({ local: [item({})] })} />);
    expect(screen.queryByText(/last updated/i)).toBeNull();
  });
});

describe('closing', () => {
  it('X ends the chat', async () => {
    await openChat();
    await send('hello');
    await fireEvent.press(screen.getByLabelText('Close chat'));
    expect(mikeSession.getState()).toBeNull();
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('Android back ends the chat', async () => {
    await openChat();
    await send('hello');
    expect(backHandler).not.toBeNull();
    let handled: boolean | null | undefined;
    await act(async () => {
      handled = backHandler!();
    });
    expect(handled).toBe(true);
    expect(mikeSession.getState()).toBeNull();
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('while a screen is pushed over Mike, Android back is left to that screen and the chat stays', async () => {
    (sendToMike as jest.Mock).mockResolvedValue(reply({ immediate_danger: true }));
    const view = await openChat();
    await send('help');
    expect(backHandler).not.toBeNull();
    // A stack screen (medical profile, permissions) is pushed on top: Mike blurs.
    mockFocused = false;
    await view.rerender(
      <SessionContext.Provider value={USER}>
        <MikeScreen />
      </SessionContext.Provider>,
    );
    expect(backHandler).toBeNull();
    expect(mikeSession.getState()).not.toBeNull();
    expect(mockRouter.back).not.toHaveBeenCalled();
    // Back on Mike: the chat and the bar are still there, and back works again.
    mockFocused = true;
    await view.rerender(
      <SessionContext.Provider value={USER}>
        <MikeScreen />
      </SessionContext.Provider>,
    );
    expect(backHandler).not.toBeNull();
    expect(barShown()).toBe(true);
    expect(screen.getByLabelText(INPUT)).toBeTruthy();
  });

  it('a chat closed while Mike is on screen (5 minutes in the background) is replaced by a fresh one', async () => {
    (sendToMike as jest.Mock).mockResolvedValue(reply({ immediate_danger: true, text: 'Old reply' }));
    await openChat();
    await send('help');
    const oldId = mikeSession.getState()!.sessionId;
    await act(async () => {
      mikeSession.close();
    });
    const fresh = mikeSession.getState();
    expect(fresh).not.toBeNull();
    expect(fresh!.sessionId).not.toBe(oldId);
    expect(fresh!.items).toHaveLength(0);
    expect(screen.queryByText('Old reply')).toBeNull();
    expect(screen.getByLabelText(INPUT)).toBeTruthy();
    expect(barShown()).toBe(false);
  });

  it('X does not reopen the chat it ended', async () => {
    await openChat();
    await fireEvent.press(screen.getByLabelText('Close chat'));
    await act(async () => {});
    expect(mikeSession.getState()).toBeNull();
  });

  it('opening a form does not end the chat', async () => {
    (sendToMike as jest.Mock).mockResolvedValue(
      reply({ actions: [{ type: 'add_contact', name: 'Ada', relationship: null, phone: null }] }),
    );
    await openChat();
    await send('add Ada');
    await fireEvent.press(screen.getByText('Open form'));
    expect(mikeSession.getState()).not.toBeNull();
    expect(mikeSession.getState()!.items).toHaveLength(2);
  });
});

describe('no Modal anywhere in the Mike screen', () => {
  it('neither the screen nor its components use a React Native Modal', () => {
    const dir = join(__dirname, '../../src/components/mike');
    const files = [join(__dirname, '../../app/mike.tsx'), ...readdirSync(dir).map((f) => join(dir, f))];
    for (const f of files) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/\bModal\b/);
    }
  });
});

describe('on open', () => {
  it('checks access on every mount', async () => {
    const { supabase } = jest.requireMock('../../src/lib/supabase');
    const first = await openChat();
    await first.unmount();
    await openChat();
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
  });

  it('refreshes the area when location is already allowed', async () => {
    await openChat();
    await act(async () => {});
    expect(syncPresenceLocation).toHaveBeenCalledWith(6.6, 3.35);
    expect(resolveAreaFromCoords).toHaveBeenCalledWith(6.6, 3.35);
    expect(syncProfileArea).toHaveBeenCalledWith('u1', 'LA', 'IKJ');
  });

  it('never asks for location permission', async () => {
    (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'denied' });
    await openChat();
    await act(async () => {});
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(resolveAreaFromCoords).not.toHaveBeenCalled();
  });
});
