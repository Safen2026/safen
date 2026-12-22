/**
 * Contacts screen: a prefilled contact opens the existing add form already
 * filled in. Nothing is saved until the user presses Save on that form.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ContactsScreen from '../../app/(tabs)/contacts';
import { clearPrefills, setPrefill } from '../../src/lib/prefill';
import { customAlert } from '../../src/utils/customAlert';
import { supabase } from '../../src/lib/supabase';
import { showToast } from '../../src/utils/toast';

jest.setTimeout(30000);

let mockParams: { openAdd?: string } = {};
let mockContacts: { id: string; name: string; phone: string; status: string }[] = [];
let mockLoading = false;
let mockFocused = true;
const mockFetchContacts = jest.fn();
// Like the real router, one stable object; the real setParams also clears openAdd.
const mockRouter = { setParams: () => { mockParams = {}; }, push: jest.fn() };

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(() => (mockFocused ? callback() : undefined), [callback, mockFocused]),
  useLocalSearchParams: () => mockParams,
  useRouter: () => mockRouter,
}));
jest.mock('../../src/hooks/useContacts', () => ({
  useContacts: () => ({
    contacts: mockContacts,
    protectingContacts: [],
    loading: mockLoading,
    fetchContacts: mockFetchContacts,
  }),
}));
jest.mock('../../src/hooks/useShareLiveTrip', () => ({
  useShareLiveTrip: () => ({
    session: null, remainingStr: '', isActive: false, isStarting: false, isEnding: false,
    startSharing: jest.fn(), stopSharing: jest.fn(), extendSharing: jest.fn(),
  }),
}));
// The real sheet is stood in for by a view of what it was given.
jest.mock('../../src/components/contacts/AddEditContactSheet', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    EMPTY_FORM: { name: '', phone: '', relationship: '' },
    AddEditContactSheet: ({ visible, initialForm }: { visible: boolean; initialForm: { name: string; phone: string; relationship: string } }) =>
      visible ? <Text testID="sheet">{JSON.stringify(initialForm)}</Text> : null,
  };
});
jest.mock('../../src/components/contacts/ContactCard', () => ({ ContactCard: () => null }));
jest.mock('../../src/components/contacts/ContactListEmptyState', () => ({ ContactListEmptyState: () => null }));
jest.mock('../../src/components/contacts/DeleteContactModal', () => ({ DeleteContactModal: () => null }));
jest.mock('../../src/components/ContactDetailsModal', () => ({ ContactDetailsModal: () => null }));
jest.mock('../../src/components/ShareTripModal', () => ({ ShareTripModal: () => null }));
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

const FIVE = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, phone: `0801000000${i}`, status: 'accepted' }));
const ADA = { name: 'Ada Okafor', phone: '08012345678', relationship: 'Friend' };
const sheetForm = () => JSON.parse(screen.getByTestId('sheet').props.children as string);

beforeEach(() => {
  jest.clearAllMocks();
  clearPrefills();
  mockParams = {};
  mockContacts = [];
  mockLoading = false;
  mockFocused = true;
});

describe('contact prefill', () => {
  it('opens the add form already filled in', async () => {
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    expect(sheetForm()).toEqual(ADA);
  });

  it('saves nothing by itself', async () => {
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    expect(supabase.from).not.toHaveBeenCalled();
    expect(supabase.auth.getUser).not.toHaveBeenCalled();
  });

  it('does nothing until contacts have loaded, then opens the form', async () => {
    mockLoading = true;
    setPrefill('contact', ADA);
    const view = await render(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(customAlert).not.toHaveBeenCalled();

    mockLoading = false;
    await view.rerender(<ContactsScreen />);
    expect(sheetForm()).toEqual(ADA);
  });

  it('shows the existing Limit Reached alert and no form with five contacts', async () => {
    mockContacts = FIVE;
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(customAlert).toHaveBeenCalledWith('Limit Reached', 'You can only add up to 5 emergency contacts.');
  });

  it('waits for the real contact count before applying the limit', async () => {
    mockLoading = true;
    mockContacts = FIVE;
    setPrefill('contact', ADA);
    const view = await render(<ContactsScreen />);
    expect(customAlert).not.toHaveBeenCalled();
    mockLoading = false;
    await view.rerender(<ContactsScreen />);
    expect(customAlert).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('sheet')).toBeNull();
  });

  it('opens when the prefill arrives while the screen is already mounted and focused', async () => {
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    await act(async () => setPrefill('contact', ADA));
    expect(sheetForm()).toEqual(ADA);
  });

  it('opens once when set twice, with the latest values, and does not reopen on re-render', async () => {
    const view = await render(<ContactsScreen />);
    await act(async () => {
      setPrefill('contact', { ...ADA, name: 'First' });
      setPrefill('contact', { ...ADA, name: 'Second' });
    });
    expect(sheetForm().name).toBe('Second');
    await view.rerender(<ContactsScreen />);
    expect(sheetForm().name).toBe('Second');
    expect(customAlert).not.toHaveBeenCalled();
  });

  it('shows an invalid phone number as given, for correction, and saves nothing', async () => {
    setPrefill('contact', { ...ADA, phone: ' 0801-234 ' });
    await render(<ContactsScreen />);
    expect(sheetForm().phone).toBe('0801-234');
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('trims and limits what comes from the AI reply', async () => {
    setPrefill('contact', { name: `  ${'n'.repeat(300)}  `, phone: ' 08012345678 ', relationship: ' Friend ' });
    await render(<ContactsScreen />);
    expect(sheetForm().name).toHaveLength(100);
    expect(sheetForm().phone).toBe('08012345678');
    expect(sheetForm().relationship).toBe('Friend');
  });

  it('does not replace a form the user already has open', async () => {
    await render(<ContactsScreen />);
    await fireEvent.press(screen.getByLabelText('Add Contact'));
    expect(sheetForm()).toEqual({ name: '', phone: '', relationship: '' });
    await act(async () => setPrefill('contact', ADA));
    expect(sheetForm()).toEqual({ name: '', phone: '', relationship: '' });
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Finish this form first, then ask Mike again.' }));
  });

  it('opens only while the Contacts tab is focused, and holds a waiting form until it is focused again', async () => {
    mockLoading = true;
    setPrefill('contact', ADA);
    const view = await render(<ContactsScreen />);
    mockFocused = false;
    await view.rerender(<ContactsScreen />);
    mockLoading = false;
    await view.rerender(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    mockFocused = true;
    await view.rerender(<ContactsScreen />);
    expect(sheetForm()).toEqual(ADA);
  });

  it('drops a waiting form after 2 minutes', async () => {
    mockLoading = true;
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1_000);
    setPrefill('contact', ADA);
    const view = await render(<ContactsScreen />);
    now.mockReturnValue(1_000 + 3 * 60 * 1000);
    mockLoading = false;
    await view.rerender(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    now.mockRestore();
  });

  it('drops a waiting form when the user signs out', async () => {
    mockLoading = true;
    setPrefill('contact', ADA);
    const view = await render(<ContactsScreen />);
    clearPrefills(); // what the root layout does on SIGNED_OUT
    mockLoading = false;
    await view.rerender(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
  });

  it('drops an old prefill instead of opening it later', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    setPrefill('contact', ADA);
    now.mockReturnValue(1_000 + 3 * 60 * 1000);
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    now.mockRestore();
  });
});

describe('opening the add form normally', () => {
  it('opens it empty from the Add button', async () => {
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Add Contact'));
    expect(sheetForm()).toEqual({ name: '', phone: '', relationship: '' });
  });

  it('opens it empty from the openAdd route', async () => {
    mockParams = { openAdd: 'true' };
    await render(<ContactsScreen />);
    expect(sheetForm()).toEqual({ name: '', phone: '', relationship: '' });
  });

  it('checks the contact limit on the openAdd route too', async () => {
    mockParams = { openAdd: 'true' };
    mockContacts = FIVE;
    await render(<ContactsScreen />);
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(customAlert).toHaveBeenCalledWith('Limit Reached', 'You can only add up to 5 emergency contacts.');
  });
});
