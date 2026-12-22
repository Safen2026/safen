/**
 * Home restyle: the joined welcome/status card, the SOS slider, the Mike banner right under it
 * and the Quick Actions row. Look only: the SOS handler, the audience and the check-in stay as they were.
 */
import React from 'react';
import { Animated } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import HomeScreen from '../../app/(tabs)/index';

jest.setTimeout(30000);

const mockPush = jest.fn();
const mockTriggerAlert = jest.fn();
let mockAccess: 'checking' | 'chat' | 'quick_help' = 'chat';

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(() => callback(), [callback]),
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('../../src/hooks/useMikeAccess', () => ({ useMikeAccess: () => mockAccess }));
jest.mock('../../src/hooks/useSafeCheckIn', () => ({
  useSafeCheckIn: () => ({
    session: null,
    timeLeftStr: '',
    isExpired: false,
    isActive: false,
    isRestored: true,
    restoreFailed: false,
    startCheckIn: jest.fn(),
    confirmSafe: jest.fn(),
    cancelCheckIn: jest.fn(),
  }),
}));
jest.mock('../../src/context/AlertContext', () => ({
  useAlertContext: () => ({
    loading: false,
    loadingMessage: null,
    activeAlert: null,
    broadcastScope: 'contacts_only',
    setBroadcastScope: jest.fn(),
    isEscalating: false,
    escalateToCommunity: jest.fn(),
    triggerAlert: mockTriggerAlert,
    cancelAlert: jest.fn(),
    forgetActiveAlert: jest.fn(),
  }),
}));
jest.mock('../../src/context/SessionContext', () => ({
  useSession: () => ({ user: { id: 'u1', user_metadata: { full_name: 'Amina Bello' } } }),
}));
jest.mock('../../src/hooks/useAvatar', () => ({
  useAvatar: () => ({ avatarUrl: null, uploading: false, uploadAvatar: jest.fn() }),
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }),
}));
jest.mock('expo-battery', () => ({
  getBatteryLevelAsync: jest.fn().mockResolvedValue(0.82),
  getBatteryStateAsync: jest.fn().mockResolvedValue(1),
  BatteryState: { CHARGING: 2, FULL: 3 },
}));
jest.mock('../../src/components/Header', () => ({ Header: () => null }));
jest.mock('../../src/components/SafetyNetworkRow', () => ({ SafetyNetworkRow: () => null }));
jest.mock('../../src/components/LocationCard', () => ({ LocationCard: () => null }));
jest.mock('../../src/components/PermissionWarningBanner', () => ({ PermissionWarningBanner: () => null }));
jest.mock('../../src/components/CommunityAlertBanner', () => ({ CommunityAlertBanner: () => null }));
jest.mock('../../src/components/BroadcastScopeModal', () => ({ BroadcastScopeModal: () => null }));
jest.mock('../../src/components/AvatarPickerModal', () => ({ AvatarPickerModal: () => null }));
jest.mock('../../src/components/SafeCheckInModal', () => ({ SafeCheckInModal: () => null }));
jest.mock('../../src/components/QuickActionModal', () => ({ QuickActionModal: () => null }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn(), toastRef: { current: null } }));
jest.mock('../../src/utils/customAlert', () => ({ customAlert: jest.fn(), customAlertRef: { current: null } }));
jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
  MaterialCommunityIcons: () => null,
  MaterialIcons: () => null,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

type Json = { type: string; props?: Record<string, unknown>; children?: (Json | string)[] | null };

function walk(node: Json | string | null | undefined, visit: (n: Json) => void) {
  if (!node || typeof node === 'string') return;
  visit(node);
  node.children?.forEach((c) => walk(c, visit));
}
const has = (node: Json | string, test: (n: Json) => boolean) => {
  let found = false;
  walk(node as Json, (n) => { if (test(n)) found = true; });
  return found;
};
/** The text of every Text in a subtree, in order. */
const texts = (node: Json | string) => {
  const out: string[] = [];
  walk(node as Json, (n) => {
    if (n.type === 'Text') out.push((n.children ?? []).filter((c) => typeof c === 'string').join(''));
  });
  return out;
};
/** What Home lays out, top to bottom. */
function homeSections(): string[] {
  const tree = screen.toJSON() as Json;
  let scroll: Json | undefined;
  walk(tree, (n) => { if (!scroll && n.type === 'RCTScrollView') scroll = n; });
  const content = (scroll!.children![0] as Json).children as Json[];
  return content.map((child) => {
    if (has(child, (n) => n.props?.testID === 'home-status-card')) return 'status';
    if (has(child, (n) => n.props?.testID === 'sos-control')) return 'sos';
    if (has(child, (n) => /Mike/.test(String(n.props?.accessibilityLabel ?? '')))) return 'mike';
    if (has(child, (n) => n.props?.accessibilityLabel === 'Medical quick action')) return 'quick';
    if (has(child, (n) => n.props?.accessibilityLabel === 'Start safe check-in')) return 'checkin';
    return 'other';
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAccess = 'chat';
  // The SOS slider's looping animations never settle, which would stall every render here.
  jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
});
afterEach(() => jest.restoreAllMocks());

describe('Home restyle', () => {
  it('shows one joined card with the name, network and battery', async () => {
    await render(<HomeScreen />);
    // Both halves sit inside the same card, and the status values load.
    await screen.findByText('82%');
    const card = findByTestId('home-status-card');
    expect(card).toBeDefined();
    const inCard = texts(card!);
    ['Welcome back,', 'Amina', 'GPS', 'Network', 'Battery', '82%'].forEach((t) => expect(inCard).toContain(t));
  });

  it('keeps the card tappable to change the profile picture and drops the Member badge', async () => {
    await render(<HomeScreen />);
    expect(screen.getByLabelText('Update profile picture')).toBeTruthy();
    expect(screen.queryByText('Member')).toBeNull();
  });

  it('lays out the status card, SOS, the Mike banner, Quick Actions and the check-in in that order', async () => {
    await render(<HomeScreen />);
    expect(homeSections().slice(0, 5)).toEqual(['status', 'sos', 'mike', 'quick', 'checkin']);
  });

  it('puts the Mike banner directly after the SOS control with the approved copy', async () => {
    await render(<HomeScreen />);
    const sections = homeSections();
    expect(sections.indexOf('mike')).toBe(sections.indexOf('sos') + 1);
    expect(screen.getByText('Mike')).toBeTruthy();
    expect(screen.getByText('AI')).toBeTruthy();
    expect(screen.getByText('Your SAFEN AI assistant.')).toBeTruthy();
    expect(screen.getByText('Get help or safety tips.')).toBeTruthy();
    expect(screen.getByText('Chat with Mike')).toBeTruthy();
  });

  it('opens /mike from the banner', async () => {
    await render(<HomeScreen />);
    await fireEvent.press(screen.getByLabelText('Chat with Mike, your Safen AI assistant'));
    expect(mockPush).toHaveBeenCalledWith('/mike');
  });

  it('says Quick help on the banner when the chat is off, and still opens /mike', async () => {
    mockAccess = 'quick_help';
    await render(<HomeScreen />);
    expect(screen.getByText('Quick help')).toBeTruthy();
    expect(screen.queryByText('Chat with Mike')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Quick help from Mike: safety steps, SOS and 112'));
    expect(mockPush).toHaveBeenCalledWith('/mike');
  });

  it('has no Ask Mike card', async () => {
    await render(<HomeScreen />);
    expect(screen.queryByText('Ask Mike')).toBeNull();
    expect(screen.queryByLabelText(/Ask Mike/)).toBeNull();
  });

  it('shows the swipe label and the audience line from the audience setting', async () => {
    await render(<HomeScreen />);
    expect(screen.getByText('Swipe to Trigger SOS')).toBeTruthy();
    expect(screen.getByText('Audience:', { exact: false })).toBeTruthy();
    expect(screen.getByText('Contacts Only (Discreet)')).toBeTruthy();
  });

  it('lists Medical, Security and Fire, then the Safe Check-In card', async () => {
    await render(<HomeScreen />);
    const order = ['Medical quick action', 'Security quick action', 'Fire quick action'];
    order.forEach((label) => expect(screen.getByLabelText(label)).toBeTruthy());
    const labels: string[] = [];
    walk(screen.toJSON() as Json, (n) => {
      const l = n.props?.accessibilityLabel as string | undefined;
      if (l && (order.includes(l) || l === 'Start safe check-in') && !labels.includes(l)) labels.push(l);
    });
    expect(labels).toEqual([...order, 'Start safe check-in']);
  });

  it('still triggers the existing SOS handler from the thumb', async () => {
    mockTriggerAlert.mockResolvedValue('ok');
    await render(<HomeScreen />);
    const thumb = screen.getByLabelText('Swipe right to trigger SOS');
    await act(async () => {
      thumb.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    });
    expect(mockTriggerAlert).toHaveBeenCalledWith('sos');
  });
});

function findByTestId(id: string): Json | undefined {
  let found: Json | undefined;
  walk(screen.toJSON() as Json, (n) => { if (!found && n.props?.testID === id) found = n; });
  return found;
}
