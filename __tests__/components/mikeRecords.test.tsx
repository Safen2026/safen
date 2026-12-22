/**
 * The "Mike records" screen in Settings, and what account deletion does to the records.
 * Contents stay behind the phone's screen lock; nothing here logs or shows a chat without it.
 */
import React from 'react';
import { AppState, Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Session } from '@supabase/supabase-js';
import * as LocalAuthentication from 'expo-local-authentication';
import MikeRecordsScreen from '../../app/mike-records';
import SettingsScreen from '../../app/(tabs)/settings';
import { SessionContext } from '../../src/context/SessionContext';
import { mikeRecords, formatExport, type MikeRecord } from '../../src/lib/mikeRecord';
import { mikeSession } from '../../src/lib/mikeSession';
import { supabase } from '../../src/lib/supabase';
import { customAlert } from '../../src/utils/customAlert';
import { ASSISTANT_NAME } from '../../src/constants/mike';

jest.setTimeout(30000);

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  get router() {
    return mockRouter;
  },
}));
jest.mock('expo-updates', () => ({ updateId: null }));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));
jest.mock('../../src/lib/supabase', () => ({
  supabase: { rpc: jest.fn(), from: jest.fn(), auth: { signOut: jest.fn() } },
}));
jest.mock('../../src/lib/firebase', () => ({ firebaseAuth: null }));
jest.mock('@react-native-firebase/auth', () => ({ signOut: jest.fn() }));
jest.mock('../../src/utils/customAlert', () => ({ customAlert: jest.fn() }));
jest.mock('../../src/lib/mikeRecord', () => ({
  ...jest.requireActual('../../src/lib/mikeRecord'),
  mikeRecords: { list: jest.fn(), setKept: jest.fn(), remove: jest.fn(), removeAll: jest.fn() },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), SafeAreaView: View };
});
jest.mock('../../src/context/HapticsContext', () => ({
  useHaptics: () => ({ hapticsEnabled: true, toggleHaptics: jest.fn(), triggerHaptic: jest.fn() }),
}));
jest.mock('../../src/hooks/useAvatar', () => ({ useAvatar: () => ({ avatarUrl: null, uploadAvatar: jest.fn() }) }));
jest.mock('../../src/context/AlertContext', () => ({
  useAlertContext: () => ({ broadcastScope: 'both', setBroadcastScope: jest.fn() }),
}));
jest.mock('../../src/components/FeedbackModal', () => ({ FeedbackModal: () => null }));
jest.mock('../../src/components/AvatarPickerModal', () => ({ AvatarPickerModal: () => null }));
jest.mock('../../src/components/BroadcastScopeModal', () => ({ BroadcastScopeModal: () => null }));

const USER = { user: { id: 'u1', user_metadata: {} } } as unknown as Session;
const CONSENT_KEY = 'mike_consent_v1_u1';
const auth = LocalAuthentication.authenticateAsync as jest.Mock;
const level = LocalAuthentication.getEnrolledLevelAsync as jest.Mock;
const list = mikeRecords.list as jest.Mock;
const removeAll = mikeRecords.removeAll as jest.Mock;
const remove = mikeRecords.remove as jest.Mock;
const setKept = mikeRecords.setKept as jest.Mock;
const alertMock = customAlert as jest.Mock;

const rec = (patch: Partial<MikeRecord> = {}): MikeRecord => ({
  id: 'r1',
  startedAt: Date.UTC(2026, 11, 20, 22, 30), // 23:30 in Lagos
  updatedAt: Date.UTC(2026, 11, 20, 22, 40),
  kept: false,
  items: [
    { role: 'user', text: 'secret question', at: Date.UTC(2026, 11, 20, 22, 30) },
    { role: 'mike', text: 'secret answer', at: Date.UTC(2026, 11, 20, 22, 31) },
  ],
  ...patch,
});

let appStateHandler: ((s: string) => void) | null = null;

beforeEach(async () => {
  jest.clearAllMocks();
  mikeSession.close();
  await AsyncStorage.clear();
  level.mockResolvedValue(LocalAuthentication.SecurityLevel.SECRET);
  auth.mockResolvedValue({ success: true });
  list.mockResolvedValue({ records: [rec()], unreadable: [] });
  removeAll.mockResolvedValue(undefined);
  remove.mockResolvedValue(undefined);
  setKept.mockResolvedValue(undefined);
  appStateHandler = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, h) => {
    appStateHandler = h as (s: string) => void;
    return { remove: () => { appStateHandler = null; } } as ReturnType<typeof AppState.addEventListener>;
  });
});

const renderRecords = () =>
  render(
    <SessionContext.Provider value={USER}>
      <MikeRecordsScreen />
    </SessionContext.Provider>,
  );

/** Presses a button of the last alert by its text. */
async function pressAlert(text: string) {
  const buttons = alertMock.mock.calls[alertMock.mock.calls.length - 1][2] as { text: string; onPress?: () => void }[];
  const b = buttons.find((x) => x.text === text)!;
  await act(async () => {
    await b.onPress?.();
  });
}

describe('Mike records screen', () => {
  it('loads nothing until the screen lock succeeds, and cancelling shows nothing', async () => {
    let resolve!: (v: { success: boolean }) => void;
    auth.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    await renderRecords();
    expect(list).not.toHaveBeenCalled();
    await act(async () => resolve({ success: false }));
    expect(list).not.toHaveBeenCalled();
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(await screen.findByLabelText('Unlock')).toBeTruthy();
    expect(auth).toHaveBeenCalledWith(expect.objectContaining({ disableDeviceFallback: false }));
  });

  it('shows the record after unlocking, with its Lagos start time and the 30 day line', async () => {
    await renderRecords();
    expect(await screen.findByText(/20 Dec 2026, 23:30/)).toBeTruthy();
    expect(screen.getByText('Deleted after 30 days unless you keep it.')).toBeTruthy();
    expect(screen.queryByText(/secret question/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('View chat'));
    expect(screen.getByText(/secret question/)).toBeTruthy();
    expect(screen.getByText(/secret answer/)).toBeTruthy();
  });

  it('with no screen lock set, blocks viewing but Delete all still works after confirming', async () => {
    level.mockResolvedValue(LocalAuthentication.SecurityLevel.NONE);
    await renderRecords();
    expect(await screen.findByText('Set a screen lock on your phone to view these')).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
    expect(auth).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Delete all'));
    expect(removeAll).not.toHaveBeenCalled();
    const close = jest.spyOn(mikeSession, 'close').mockClear();
    await pressAlert('Delete all');
    expect(close).toHaveBeenCalled();
    expect(removeAll).toHaveBeenCalledWith('u1');
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(removeAll.mock.invocationCallOrder[0]);
  });

  it('locks again and drops the contents when the app leaves the foreground', async () => {
    await renderRecords();
    await screen.findByLabelText('View chat');
    await fireEvent.press(screen.getByLabelText('View chat'));
    expect(screen.getByText(/secret question/)).toBeTruthy();
    auth.mockReturnValueOnce(new Promise(() => {})); // the next prompt stays open
    await act(async () => appStateHandler!('background'));
    expect(screen.queryByText(/secret/)).toBeNull();
    expect(screen.queryByLabelText('View chat')).toBeNull();
    await act(async () => appStateHandler!('active'));
    expect(auth).toHaveBeenCalledTimes(2);
  });

  it('warns before exporting, then shares the formatted record', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    await renderRecords();
    await fireEvent.press(await screen.findByLabelText('Export chat'));
    expect(share).not.toHaveBeenCalled();
    const [title, message] = alertMock.mock.calls[alertMock.mock.calls.length - 1];
    expect(`${title} ${message}`).toContain("The exported copy isn't protected. Anyone who has it can read it.");
    await pressAlert('Export');
    expect(share).toHaveBeenCalledWith({ message: formatExport(rec()) });
  });

  it('does not share when the export is cancelled', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    await renderRecords();
    await fireEvent.press(await screen.findByLabelText('Export chat'));
    await pressAlert('Cancel');
    expect(share).not.toHaveBeenCalled();
  });

  it('keeps a record with the toggle', async () => {
    await renderRecords();
    await fireEvent(await screen.findByLabelText('Keep this chat'), 'valueChange', true);
    expect(setKept).toHaveBeenCalledWith('u1', 'r1', true);
  });

  it('deletes one record after confirming', async () => {
    await renderRecords();
    await fireEvent.press(await screen.findByLabelText('Delete chat'));
    expect(remove).not.toHaveBeenCalled();
    await pressAlert('Delete');
    expect(remove).toHaveBeenCalledWith('u1', 'r1');
    await waitFor(() => expect(screen.queryByLabelText('View chat')).toBeNull());
  });

  it("lists chats that can't be opened and lets the user delete them", async () => {
    list.mockResolvedValue({ records: [], unreadable: ['bad1'] });
    await renderRecords();
    expect(await screen.findByText("1 chat can't be opened")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Delete chat that can't be opened"));
    await pressAlert('Delete');
    expect(remove).toHaveBeenCalledWith('u1', 'bad1');
  });

  it('closes the open chat before Delete all wipes the records', async () => {
    await renderRecords();
    await fireEvent.press(await screen.findByLabelText('Delete all'));
    const close = jest.spyOn(mikeSession, 'close').mockClear();
    await pressAlert('Delete all');
    expect(removeAll).toHaveBeenCalledWith('u1');
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(removeAll.mock.invocationCallOrder[0]);
  });

  it('names the assistant from the constant', async () => {
    await renderRecords();
    expect(await screen.findByText(`${ASSISTANT_NAME} records`)).toBeTruthy();
  });
});

describe('Settings', () => {
  const rpc = supabase.rpc as jest.Mock;
  const renderSettings = () =>
    render(
      <SessionContext.Provider value={USER}>
        <SettingsScreen />
      </SessionContext.Provider>,
    );

  beforeEach(() => {
    (supabase.from as jest.Mock).mockReturnValue({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null, error: new Error('x') }) }) }),
    });
  });

  async function deleteAccount() {
    await renderSettings();
    await fireEvent.press(screen.getByLabelText('Delete Account'));
    await fireEvent.press(screen.getByLabelText('Confirm Delete Account'));
  }

  it('has the Mike records row', async () => {
    await renderSettings();
    expect(screen.getByLabelText(`${ASSISTANT_NAME} records, Private chats saved on this phone`)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(`${ASSISTANT_NAME} records, Private chats saved on this phone`));
    expect(mockRouter.push).toHaveBeenCalledWith('/mike-records');
  });

  it('wipes the records and the consent only after delete_user succeeds', async () => {
    await AsyncStorage.setItem(CONSENT_KEY, 'yes');
    rpc.mockResolvedValue({ error: null });
    const close = jest.spyOn(mikeSession, 'close').mockClear();
    await deleteAccount();
    await waitFor(() => expect(removeAll).toHaveBeenCalledWith('u1'));
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]);
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(removeAll.mock.invocationCallOrder[0]);
    await waitFor(async () => expect(await AsyncStorage.getItem(CONSENT_KEY)).toBeNull());
  });

  it('removes nothing when delete_user fails', async () => {
    await AsyncStorage.setItem(CONSENT_KEY, 'yes');
    rpc.mockResolvedValue({ error: { message: 'nope' } });
    const close = jest.spyOn(mikeSession, 'close').mockClear();
    await deleteAccount();
    await waitFor(() => expect(alertMock).toHaveBeenCalledWith('Error', 'nope'));
    expect(removeAll).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(CONSENT_KEY)).toBe('yes');
  });
});

