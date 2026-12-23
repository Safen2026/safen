/**
 * Network tab: a prepared trip share opens the existing share sheet for the
 * one matching contact. The share only starts from the sheet's own button.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ContactsScreen from '../../app/(tabs)/contacts';
import { clearPrefills, setPrefill } from '../../src/lib/prefill';
import { showToast } from '../../src/utils/toast';
import { customAlert } from '../../src/utils/customAlert';

jest.setTimeout(30000);

type C = { id: string; name: string; phone: string; status: string; is_on_app: boolean; contact_user_id: string | null; relationship: string | null };
const person = (id: string, name: string, over: Partial<C> = {}): C => ({
  id, name, phone: '08012345678', status: 'accepted', is_on_app: true, contact_user_id: `u-${id}`, relationship: 'Friend', ...over,
});
let mockContacts: C[] = [];
let mockLoading = false;
let mockFocused = true;
const mockFetchContacts = jest.fn();
const mockStartSharing = jest.fn();
const mockStopSharing = jest.fn();
let mockShareActive = false;
const mockRouter = { setParams: jest.fn(), push: jest.fn() };

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(() => (mockFocused ? callback() : undefined), [callback, mockFocused]),
  useLocalSearchParams: () => ({}),
  useRouter: () => mockRouter,
}));
jest.mock('../../src/hooks/useContacts', () => ({
  useContacts: () => ({ contacts: mockContacts, protectingContacts: [], loading: mockLoading, fetchContacts: mockFetchContacts }),
}));
jest.mock('../../src/hooks/useShareLiveTrip', () => ({
  useShareLiveTrip: () => ({
    session: mockShareActive ? { contactName: 'Bola Eze' } : null, remainingStr: '', isActive: mockShareActive,
    isStarting: false, isEnding: false,
    startSharing: mockStartSharing, stopSharing: mockStopSharing, extendSharing: jest.fn(),
  }),
}));
jest.mock('../../src/components/ShareTripModal', () => {
  const { Text, TouchableOpacity, View } = jest.requireActual('react-native');
  return {
    ShareTripModal: ({ visible, contact, onStart }: { visible: boolean; contact: { name: string; contactUserId: string } | null; onStart: (m: number) => void }) =>
      visible ? (
        <View>
          <Text testID="share">{JSON.stringify(contact)}</Text>
          <TouchableOpacity accessibilityLabel="Start sharing" onPress={() => onStart(30)} />
        </View>
      ) : null,
  };
});
jest.mock('../../src/components/contacts/AddEditContactSheet', () => ({
  EMPTY_FORM: { name: '', phone: '', relationship: '' },
  AddEditContactSheet: () => null,
}));
jest.mock('../../src/components/contacts/ContactCard', () => ({ ContactCard: () => null }));
jest.mock('../../src/components/contacts/ContactListEmptyState', () => ({ ContactListEmptyState: () => null }));
jest.mock('../../src/components/contacts/DeleteContactModal', () => ({ DeleteContactModal: () => null }));
jest.mock('../../src/components/ContactDetailsModal', () => ({ ContactDetailsModal: () => null }));
jest.mock('../../src/components/ActiveTripShareCard', () => ({ ActiveTripShareCard: () => null }));
jest.mock('../../src/utils/customAlert', () => ({ customAlert: jest.fn(), customAlertRef: { current: null } }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn(), toastRef: { current: null } }));
jest.mock('../../src/lib/notifications', () => ({ sendContactRequest: jest.fn() }));
jest.mock('../../src/lib/supabase', () => ({
  supabase: { from: jest.fn(), rpc: jest.fn(), auth: { getUser: jest.fn() } },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const CHOOSE = 'Choose who to share your trip with';

beforeEach(() => {
  jest.clearAllMocks();
  clearPrefills();
  mockContacts = [person('1', 'Ada Obi'), person('2', 'Bola Eze')];
  mockLoading = false;
  mockFocused = true;
  mockShareActive = false;
  mockStopSharing.mockResolvedValue(undefined);
  mockStartSharing.mockResolvedValue(undefined);
});

/** Presses a button of the last alert by its text. */
async function pressAlert(text: string) {
  const calls = (customAlert as jest.Mock).mock.calls;
  const buttons = calls[calls.length - 1][2] as { text: string; onPress?: () => void }[];
  await act(async () => { await buttons.find((b) => b.text === text)!.onPress?.(); });
}

describe('trip share prefill', () => {
  it('opens the share sheet for the one matching contact, and starts nothing', async () => {
    setPrefill('shareTrip', { contactName: 'ada' });
    await render(<ContactsScreen />);
    expect(JSON.parse(screen.getByTestId('share').props.children as string)).toMatchObject({ id: '1', contactUserId: 'u-1', name: 'Ada Obi' });
    expect(mockStartSharing).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('starts sharing only when the user presses the sheet button', async () => {
    setPrefill('shareTrip', { contactName: 'ada' });
    await render(<ContactsScreen />);
    await fireEvent.press(screen.getByLabelText('Start sharing'));
    expect(mockStartSharing).toHaveBeenCalledWith('u-1', 'Ada Obi', 30);
  });

  it.each([
    ['no name', null],
    ['no match', 'zainab'],
    ['a relationship word', 'friend'],
  ])('stays on Network with the toast for %s', async (_label, name) => {
    setPrefill('shareTrip', { contactName: name });
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('share')).toBeNull();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: CHOOSE }));
  });

  it('stays on Network when two contacts match', async () => {
    mockContacts = [person('1', 'Ada Obi'), person('2', 'Ada Bello')];
    setPrefill('shareTrip', { contactName: 'ada' });
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('share')).toBeNull();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: CHOOSE }));
  });

  it('does not match a pending contact', async () => {
    mockContacts = [person('1', 'Ada Obi', { status: 'pending' })];
    setPrefill('shareTrip', { contactName: 'ada' });
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('share')).toBeNull();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: CHOOSE }));
  });

  it('waits for the contacts to load before matching', async () => {
    mockLoading = true;
    mockContacts = [];
    setPrefill('shareTrip', { contactName: 'ada' });
    const view = await render(<ContactsScreen />);
    expect(showToast).not.toHaveBeenCalled();
    mockLoading = false;
    mockContacts = [person('1', 'Ada Obi')];
    await view.rerender(<ContactsScreen />);
    expect(screen.getByTestId('share')).toBeTruthy();
  });

  it('opens when the prefill arrives while the screen is already open', async () => {
    await render(<ContactsScreen />);
    await act(async () => setPrefill('shareTrip', { contactName: 'bola' }));
    expect(JSON.parse(screen.getByTestId('share').props.children as string).name).toBe('Bola Eze');
  });

  it('does nothing while the Network tab is not focused', async () => {
    mockFocused = false;
    setPrefill('shareTrip', { contactName: 'ada' });
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('share')).toBeNull();
    expect(showToast).not.toHaveBeenCalled();
  });

  describe('while a trip is already being shared', () => {
    beforeEach(() => { mockShareActive = true; });

    it('asks first, and keeping the current share changes nothing', async () => {
      setPrefill('shareTrip', { contactName: 'ada' });
      await render(<ContactsScreen />);
      expect(screen.queryByTestId('share')).toBeNull();
      expect(customAlert).toHaveBeenCalledWith(
        "You're already sharing your trip",
        expect.any(String),
        [expect.objectContaining({ text: 'Keep current share', style: 'cancel' }), expect.objectContaining({ text: 'Stop and share again' })],
      );
      await pressAlert('Keep current share');
      expect(screen.queryByTestId('share')).toBeNull();
      expect(mockStopSharing).not.toHaveBeenCalled();
      expect(mockStartSharing).not.toHaveBeenCalled();
    });

    it('"Stop and share again" opens the sheet; the old share stops only when the new one starts', async () => {
      setPrefill('shareTrip', { contactName: 'ada' });
      await render(<ContactsScreen />);
      await pressAlert('Stop and share again');
      expect(JSON.parse(screen.getByTestId('share').props.children as string).name).toBe('Ada Obi');
      expect(mockStopSharing).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByLabelText('Start sharing'));
      expect(mockStopSharing).toHaveBeenCalledWith(false);
      expect(mockStartSharing).toHaveBeenCalledWith('u-1', 'Ada Obi', 30);
      expect(mockStopSharing.mock.invocationCallOrder[0]).toBeLessThan(mockStartSharing.mock.invocationCallOrder[0]);
    });
  });
});
