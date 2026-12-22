/**
 * The contact limit with the REAL useContacts hook and the REAL add-contact
 * sheet over a fake Supabase client: a prefilled or routed add form must not
 * open (and a sixth contact must not be saved) before the real count is known.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import ContactsScreen from '../../app/(tabs)/contacts';
import { clearPrefills, setPrefill } from '../../src/lib/prefill';
import { customAlert } from '../../src/utils/customAlert';
import { showToast } from '../../src/utils/toast';

jest.setTimeout(30000);

type Row = { id: string; name: string; phone: string; relationship: string | null; is_on_app: boolean; contact_user_id: string | null; status: string; profiles: null };
const row = (i: number): Row => ({
  id: `c${i}`, name: `Contact ${i}`, phone: `0801000000${i}`, relationship: null,
  is_on_app: true, contact_user_id: `u-c${i}`, status: 'accepted', profiles: null,
});
const FIVE = [0, 1, 2, 3, 4].map(row);

let mockServerRows: Row[];
let mockFetchGate: Promise<void> | null;
let mockFetchFails: boolean;
let mockStore: Map<string, string>;
let mockParams: { openAdd?: string };
let mockRpcGate: Promise<void> | null;
const mockCardTaps: Record<string, () => void> = {};
const mockEditTap: { current: (() => void) | null } = { current: null };
const mockInsert = jest.fn();
const mockUpdate = jest.fn();
const mockUpdateWhere = jest.fn();
const mockRouter = { setParams: () => { mockParams = {}; }, push: jest.fn() };

jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual('react').useEffect(callback, [callback]),
  useLocalSearchParams: () => mockParams,
  useRouter: () => mockRouter,
}));
jest.mock('../../src/lib/supabase', () => {
  const builder = (table: string) => {
    const q = { filters: {} as Record<string, unknown>, head: false, op: 'select' };
    const run = async () => {
      if (q.op === 'update') { mockUpdateWhere(q.filters); return { error: null }; }
      if (q.head) return { count: mockServerRows.length, error: null };
      if (mockFetchGate) await mockFetchGate;
      if (mockFetchFails) throw new Error('offline');
      if ('contact_user_id' in q.filters) return { data: [], error: null };
      return { data: mockServerRows, error: null };
    };
    const b: Record<string, unknown> = {
      select: (_cols: string, opts?: { head?: boolean }) => { if (opts?.head) q.head = true; return b; },
      eq: (k: string, v: unknown) => { q.filters[k] = v; return b; },
      order: () => b,
      limit: () => b,
      insert: (payload: Record<string, unknown>) => { q.op = 'insert'; mockInsert(table, payload); (b as { payload?: unknown }).payload = payload; return b; },
      update: (payload: Record<string, unknown>) => { q.op = 'update'; mockUpdate(table, payload); return b; },
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => {
        const created = { id: `new${mockServerRows.length}`, ...((b as { payload?: object }).payload ?? {}) } as unknown as Row;
        mockServerRows.push(created);
        return { data: created, error: null };
      },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => run().then(resolve, reject),
    };
    return b;
  };
  const user = { id: 'u1', user_metadata: {} };
  return {
    supabase: {
      from: builder,
      rpc: async () => {
        if (mockRpcGate) await mockRpcGate;
        return { data: [], error: null };
      },
      channel: () => ({ on: function on() { return this; }, subscribe: () => ({}) }),
      removeChannel: jest.fn(),
      auth: {
        getSession: async () => ({ data: { session: { user } } }),
        getUser: async () => ({ data: { user } }),
      },
    },
  };
});
jest.mock('../../src/lib/secureStorage', () => ({
  secureStorage: {
    getItem: async (k: string) => mockStore.get(k) ?? null,
    setItem: async (k: string, v: string) => { mockStore.set(k, v); },
    removeItem: async (k: string) => { mockStore.delete(k); },
  },
}));
jest.mock('../../src/lib/notifications', () => ({ sendContactRequest: jest.fn(), notifyContactAdded: jest.fn() }));
jest.mock('../../src/hooks/useShareLiveTrip', () => ({
  useShareLiveTrip: () => ({
    session: null, remainingStr: '', isActive: false, isStarting: false, isEnding: false,
    startSharing: jest.fn(), stopSharing: jest.fn(), extendSharing: jest.fn(),
  }),
}));
jest.mock('../../src/components/contacts/ContactCard', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    ContactCard: ({ item, onPress }: { item: { id: string; name: string }; onPress: (c: unknown) => void }) => {
      // Registered so a test can tap a card even while the sheet's Modal is open over it.
      mockCardTaps[item.name] = () => onPress(item);
      return <Text accessibilityLabel={`Open ${item.name}`} onPress={() => onPress(item)} />;
    },
  };
});
jest.mock('../../src/components/ContactDetailsModal', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    ContactDetailsModal: ({ contact, onEdit }: { contact: unknown; onEdit: () => void }) =>
      {
        mockEditTap.current = contact ? onEdit : null;
        return contact ? <Text accessibilityLabel="Edit contact" onPress={onEdit} /> : null;
      },
  };
});
jest.mock('../../src/components/contacts/ContactListEmptyState', () => ({ ContactListEmptyState: () => null }));
jest.mock('../../src/components/contacts/DeleteContactModal', () => ({ DeleteContactModal: () => null }));
jest.mock('../../src/components/ShareTripModal', () => ({ ShareTripModal: () => null }));
jest.mock('../../src/components/ActiveTripShareCard', () => ({ ActiveTripShareCard: () => null }));
jest.mock('../../src/utils/customAlert', () => ({ customAlert: jest.fn(), customAlertRef: { current: null } }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn(), toastRef: { current: null } }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const ADA = { name: 'Ada Okafor', phone: '08012345678', relationship: 'Friend' };
const LIMIT = ['Limit Reached', 'You can only add up to 5 emergency contacts.'];
const sheetOpen = () => screen.queryByLabelText('Full Name Input') !== null;
const limitShown = () => (customAlert as jest.Mock).mock.calls.some((c) => c[0] === LIMIT[0] && c[1] === LIMIT[1]);
const cacheOf = (rows: Row[]) =>
  mockStore.set('safen_cached_contacts_u1', JSON.stringify({ cachedAt: Date.now(), contacts: rows.map((r) => ({ name: r.name, phone: r.phone, status: r.status })) }));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
  clearPrefills();
  mockServerRows = [];
  mockFetchGate = null;
  mockFetchFails = false;
  mockStore = new Map();
  mockParams = {};
  mockRpcGate = null;
});

describe('the contact limit while contacts are still loading', () => {
  it('waits for the network when the cache is empty, then shows Limit Reached and no form', async () => {
    mockServerRows = FIVE;
    let release!: () => void;
    mockFetchGate = new Promise<void>((res) => { release = res; });
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    await settle();
    expect(sheetOpen()).toBe(false);
    expect(limitShown()).toBe(false);

    await act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(sheetOpen()).toBe(false);
    expect(limitShown()).toBe(true);
  });

  it('does the same for the openAdd route', async () => {
    mockServerRows = FIVE;
    let release!: () => void;
    mockFetchGate = new Promise<void>((res) => { release = res; });
    mockParams = { openAdd: 'true' };
    await render(<ContactsScreen />);
    await settle();
    expect(sheetOpen()).toBe(false);
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(sheetOpen()).toBe(false);
    expect(limitShown()).toBe(true);
  });

  it('opens the form once the first fetch has finished with room to spare', async () => {
    mockServerRows = [row(0), row(1)];
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    await waitFor(() => expect(sheetOpen()).toBe(true));
    expect(screen.getByLabelText('Full Name Input').props.value).toBe('Ada Okafor');
    expect(limitShown()).toBe(false);
  });

  it('uses a cache that has data without waiting for the network', async () => {
    cacheOf(FIVE);
    mockFetchGate = new Promise<void>(() => {});
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    await waitFor(() => expect(limitShown()).toBe(true));
    expect(sheetOpen()).toBe(false);
  });

  it('stops waiting after about 5 seconds when the network never answers', async () => {
    jest.useFakeTimers();
    mockFetchGate = new Promise<void>(() => {});
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    await act(async () => { await jest.advanceTimersByTimeAsync(4000); });
    expect(sheetOpen()).toBe(false);
    await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
    expect(sheetOpen()).toBe(true);
  });

  it('opens the form when the first fetch fails (offline)', async () => {
    mockFetchFails = true;
    setPrefill('contact', ADA);
    await render(<ContactsScreen />);
    await waitFor(() => expect(sheetOpen()).toBe(true));
  });
});

describe('a form that was asked for by the openAdd route', () => {
  it('says only "Finish this form first." when it is dropped because a form is open', async () => {
    mockServerRows = [row(0)];
    const view = await render(<ContactsScreen />);
    await settle();
    await fireEvent.press(screen.getByLabelText('Add Contact'));
    mockParams = { openAdd: 'true' };
    await view.rerender(<ContactsScreen />);
    await settle();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Finish this form first.' }));
    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('Mike') }));
  });
});

describe('saving a contact', () => {
  const addButtonInSheet = () => screen.getAllByLabelText('Add Contact').slice(-1)[0];

  it('rechecks the count just before inserting a NEW contact and refuses a sixth', async () => {
    await render(<ContactsScreen />);
    await settle();
    await fireEvent.press(screen.getByLabelText('Add Contact'));
    await fireEvent.changeText(screen.getByLabelText('Full Name Input'), 'Ada Okafor');
    await fireEvent.changeText(screen.getByLabelText('Phone Number Input'), '08012345678');
    await waitFor(() => expect(addButtonInSheet().props.accessibilityState.disabled).toBe(false), { timeout: 3000 });
    // Meanwhile the real list grew to five elsewhere; this screen has not heard yet.
    mockServerRows = FIVE;
    await fireEvent.press(addButtonInSheet());
    const confirm = (customAlert as jest.Mock).mock.calls.find((c) => c[0] === 'Not on Safen');
    await act(async () => { confirm[2].find((b: { text: string }) => b.text === 'Save Anyway').onPress(); await new Promise((r) => setTimeout(r, 20)); });
    expect(limitShown()).toBe(true);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('still saves a new contact when there is room', async () => {
    mockServerRows = [row(0)];
    await render(<ContactsScreen />);
    await settle();
    await fireEvent.press(screen.getByLabelText('Add Contact'));
    await fireEvent.changeText(screen.getByLabelText('Full Name Input'), 'Ada Okafor');
    await fireEvent.changeText(screen.getByLabelText('Phone Number Input'), '08012345678');
    await waitFor(() => expect(addButtonInSheet().props.accessibilityState.disabled).toBe(false), { timeout: 3000 });
    await fireEvent.press(addButtonInSheet());
    const confirm = (customAlert as jest.Mock).mock.calls.find((c) => c[0] === 'Not on Safen');
    await act(async () => { confirm[2].find((b: { text: string }) => b.text === 'Save Anyway').onPress(); await new Promise((r) => setTimeout(r, 20)); });
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(limitShown()).toBe(false);
  });

  it('never blocks editing an existing contact, even at the limit', async () => {
    mockServerRows = FIVE;
    await render(<ContactsScreen />);
    await waitFor(() => expect(screen.getByLabelText('Open Contact 0')).toBeTruthy());
    await fireEvent.press(screen.getByLabelText('Open Contact 0'));
    await fireEvent.press(screen.getByLabelText('Edit contact'));
    await fireEvent.press(screen.getByLabelText('Save Changes'));
    await settle();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(limitShown()).toBe(false);
    expect(mockInsert).not.toHaveBeenCalled();
  });
});

describe('saving an edit', () => {
  const unlinked = (i: number): Row => ({ ...row(i), contact_user_id: null });
  const openEditFor = async (name: string) => {
    // The add/edit sheet may already be open, and a Modal blocks presses on what is behind it,
    // so the card and the Edit button are tapped through handles the mocks register.
    await act(async () => mockCardTaps[name]());
    await act(async () => mockEditTap.current!());
  };

  it('saves to the contact that was open when Save was pressed, even if another is opened during the phone lookup', async () => {
    mockServerRows = [unlinked(0), unlinked(1)];
    await render(<ContactsScreen />);
    await waitFor(() => expect(screen.getByLabelText('Open Contact 0')).toBeTruthy());
    let release!: () => void;
    mockRpcGate = new Promise<void>((res) => { release = res; });

    await openEditFor('Contact 0');
    // Pressed without waiting for it: the save is held by the phone lookup.
    await act(() => { void screen.getByLabelText('Save Changes').props.onClick({}); });
    await settle();
    await openEditFor('Contact 1'); // the user moves on while the lookup is still running
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 30)); });

    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate.mock.calls[0][1]).toEqual(expect.objectContaining({ name: 'Contact 0', phone: '08010000000' }));
    expect(mockUpdateWhere).toHaveBeenCalledWith(expect.objectContaining({ id: 'c0' }));
    // A's save finishing must not close the sheet the user has opened for B.
    expect(sheetOpen()).toBe(true);
    expect(screen.getByLabelText('Full Name Input').props.value).toBe('Contact 1');
  });

  it('closes the sheet when the save finishes and nothing else was opened', async () => {
    mockServerRows = [unlinked(0)];
    await render(<ContactsScreen />);
    await waitFor(() => expect(screen.getByLabelText('Open Contact 0')).toBeTruthy());
    await openEditFor('Contact 0');
    await fireEvent.press(screen.getByLabelText('Save Changes'));
    await settle();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(sheetOpen()).toBe(false);
  });

  it('does not save an edit to a cached placeholder row, says contacts are still loading and keeps the sheet open', async () => {
    cacheOf([row(0)]);
    mockFetchGate = new Promise<void>(() => {});
    await render(<ContactsScreen />);
    await waitFor(() => expect(screen.getByLabelText('Open Contact 0')).toBeTruthy());
    await openEditFor('Contact 0');
    await fireEvent.press(screen.getByLabelText('Save Changes'));
    await settle();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Contacts are still loading. Try again in a moment.' }));
    expect(sheetOpen()).toBe(true);
  });
});

describe('what the add form shows for values from an AI reply', () => {
  it('shows "+234 (0) 801 234 5678" exactly as given, never as a different number', async () => {
    const typed = '+234 (0) 801 234 5678';
    setPrefill('contact', { ...ADA, phone: typed });
    await render(<ContactsScreen />);
    await waitFor(() => expect(sheetOpen()).toBe(true));
    expect(screen.getByLabelText('Phone Number Input').props.value).toBe(typed);
    // It is not a valid number, so the sheet will not let it be added.
    await new Promise((r) => setTimeout(r, 800));
    const add = screen.getAllByLabelText('Add Contact').slice(-1)[0];
    expect(add.props.accessibilityState.disabled).toBe(true);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('leaves the phone field empty for a number over 40 characters', async () => {
    setPrefill('contact', { ...ADA, phone: '0'.repeat(41) });
    await render(<ContactsScreen />);
    await waitFor(() => expect(sheetOpen()).toBe(true));
    expect(screen.getByLabelText('Phone Number Input').props.value).toBe('');
  });

  it('selects a listed relationship in the form', async () => {
    setPrefill('contact', { ...ADA, relationship: 'friend' });
    await render(<ContactsScreen />);
    await waitFor(() => expect(sheetOpen()).toBe(true));
    expect(screen.getByLabelText('Select relationship Friend').props.accessibilityState.selected).toBe(true);
  });

  it('drops an unlisted relationship, so the user picks one', async () => {
    setPrefill('contact', { ...ADA, relationship: 'Aunt' });
    await render(<ContactsScreen />);
    await waitFor(() => expect(sheetOpen()).toBe(true));
    for (const rel of ['Parent', 'Sibling', 'Spouse', 'Friend', 'Colleague', 'Other']) {
      expect(screen.getByLabelText(`Select relationship ${rel}`).props.accessibilityState.selected).toBe(false);
    }
  });

  it('tells the user to finish the open form first, instead of dropping a prefill silently', async () => {
    mockServerRows = [row(0)];
    await render(<ContactsScreen />);
    await settle();
    await fireEvent.press(screen.getByLabelText('Add Contact'));
    await act(async () => setPrefill('contact', ADA));
    await settle();
    expect(screen.getByLabelText('Full Name Input').props.value).toBe('');
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Finish this form first, then ask Mike again.' }));
  });
});
