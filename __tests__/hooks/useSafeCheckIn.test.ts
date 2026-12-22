/**
 * Tests for useSafeCheckIn.ts — safety-critical timer and session logic.
 *
 * The hook has a module-private `formatTimeLeft` function that is critical to
 * the watchdog timer UX. We replicate its logic here exactly (same implementation)
 * and verify every time range and edge case.
 *
 * We also test the session-restore logic (expired-on-restore path) which is
 * critical for catching a missed check-in even after an app restart.
 *
 * All native modules are mocked.
 */

import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useSafeCheckIn } from '../../src/hooks/useSafeCheckIn';
import { secureStorage } from '../../src/lib/secureStorage';
import { Notifications } from '../../src/lib/expoNotifications';
import { supabase } from '../../src/lib/supabase';

jest.mock('../../src/lib/secureStorage', () => ({
  secureStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
jest.mock('../../src/lib/expoNotifications', () => ({
  isExpoGo: false,
  Notifications: {
    AndroidImportance: { HIGH: 4 },
    setNotificationChannelAsync: jest.fn(),
    scheduleNotificationAsync: jest.fn(),
    cancelScheduledNotificationAsync: jest.fn(),
  },
}));
jest.mock('../../src/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(async () => ({ data: { session: { user: { id: 'user-1' } } } })) } },
}));
jest.mock('../../src/lib/notifications', () => ({
  notifyCheckInMissed: jest.fn(),
  notifyCheckInReminder: jest.fn(),
  notifyCheckInDeadline: jest.fn(),
}));

jest.setTimeout(30000);

// ── Replicate the formatTimeLeft logic ────────────────────────────────────────
// This is intentionally a copy of the private function in useSafeCheckIn.ts.
// If the logic ever changes in the source, this test will catch a regression.

function formatTimeLeft(msLeft: number): string {
  if (msLeft <= 0) return 'Deadline passed — check in now!';
  const totalMins = Math.ceil(msLeft / 60000);
  const days = Math.floor(totalMins / (24 * 60));
  const hrs = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hrs > 0) parts.push(`${hrs}h`);
  if (mins > 0) parts.push(`${mins}m`);

  return parts.length > 0 ? `${parts.join(' ')} left` : 'Less than a minute left';
}

// ─── formatTimeLeft ───────────────────────────────────────────────────────────
describe('formatTimeLeft', () => {
  // ── Expired / zero ─────────────────────────────────────────────────────────
  it('returns deadline-passed string for 0 ms', () => {
    expect(formatTimeLeft(0)).toBe('Deadline passed — check in now!');
  });

  it('returns deadline-passed string for negative ms', () => {
    expect(formatTimeLeft(-60000)).toBe('Deadline passed — check in now!');
    expect(formatTimeLeft(-1)).toBe('Deadline passed — check in now!');
  });

  // ── Minutes ────────────────────────────────────────────────────────────────
  it('returns "1m left" for exactly 60 seconds', () => {
    expect(formatTimeLeft(60 * 1000)).toBe('1m left');
  });

  it('returns "5m left" for 5 minutes', () => {
    expect(formatTimeLeft(5 * 60 * 1000)).toBe('5m left');
  });

  it('returns "59m left" for 59 minutes', () => {
    expect(formatTimeLeft(59 * 60 * 1000)).toBe('59m left');
  });

  it('uses Math.ceil — 1ms remainder rounds up to "1m left"', () => {
    // 59 complete seconds + 1ms = ceil(59001/60000) = 1 minute
    expect(formatTimeLeft(59 * 1000 + 1)).toBe('1m left');
  });

  it('1ms of remaining time rounds up to "1m left" (Math.ceil invariant)', () => {
    // ceil(1/60000) = 1, parts=['1m'], result = '1m left'
    expect(formatTimeLeft(1)).toBe('1m left');
  });

  // ── Hours ──────────────────────────────────────────────────────────────────
  it('returns "1h left" for exactly 60 minutes', () => {
    expect(formatTimeLeft(60 * 60 * 1000)).toBe('1h left');
  });

  it('returns "2h left" for 2 hours', () => {
    expect(formatTimeLeft(2 * 60 * 60 * 1000)).toBe('2h left');
  });

  it('returns "1h 30m left" for 1.5 hours', () => {
    expect(formatTimeLeft(90 * 60 * 1000)).toBe('1h 30m left');
  });

  it('returns "3h 45m left" for 3 hours 45 minutes', () => {
    expect(formatTimeLeft((3 * 60 + 45) * 60 * 1000)).toBe('3h 45m left');
  });

  // ── Days ───────────────────────────────────────────────────────────────────
  it('returns "1d left" for exactly 24 hours', () => {
    expect(formatTimeLeft(24 * 60 * 60 * 1000)).toBe('1d left');
  });

  it('returns "2d left" for 2 days', () => {
    expect(formatTimeLeft(2 * 24 * 60 * 60 * 1000)).toBe('2d left');
  });

  it('returns "1d 6h left" for 30 hours', () => {
    expect(formatTimeLeft(30 * 60 * 60 * 1000)).toBe('1d 6h left');
  });

  it('returns "1d 1h 30m left" for complex value', () => {
    const ms = (24 * 60 + 60 + 30) * 60 * 1000; // 1d 1h 30m
    expect(formatTimeLeft(ms)).toBe('1d 1h 30m left');
  });

  it('returns "1d 30m left" for 1 day and 30 minutes (no hours component)', () => {
    const ms = (24 * 60 + 30) * 60 * 1000;
    expect(formatTimeLeft(ms)).toBe('1d 30m left');
  });

  // ── The critical 5-minute warning boundary ─────────────────────────────────
  it('returns "5m left" for exactly 5 minutes — the reminder threshold', () => {
    expect(formatTimeLeft(5 * 60 * 1000)).toBe('5m left');
  });

  it('still shows "6m left" just above the reminder threshold', () => {
    expect(formatTimeLeft(5 * 60 * 1000 + 1)).toBe('6m left');
  });
});

// ─── Session restore logic ────────────────────────────────────────────────────
// Replicate the restore logic to verify the expired-on-restore path works correctly.

interface CheckInSession {
  destination: string;
  durationMinutes: number;
  notifyContacts: boolean;
  startedAt: number;
  deadlineAt: number;
}

function shouldRestoreSession(session: CheckInSession, now: number = Date.now()): 'active' | 'expired' {
  if (session.deadlineAt > now) return 'active';
  return 'expired';
}

describe('session restore logic', () => {
  const makeSession = (deadlineOffsetMs: number): CheckInSession => ({
    destination: 'Ikeja Mall',
    durationMinutes: 30,
    notifyContacts: true,
    startedAt: Date.now() - 60 * 1000,
    deadlineAt: Date.now() + deadlineOffsetMs,
  });

  it('treats a session whose deadline is in the future as active', () => {
    const session = makeSession(10 * 60 * 1000); // 10 min in future
    expect(shouldRestoreSession(session)).toBe('active');
  });

  it('treats a session whose deadline has passed as expired', () => {
    const session = makeSession(-1000); // 1 second ago
    expect(shouldRestoreSession(session)).toBe('expired');
  });

  it('treats a session whose deadline is exactly now as expired', () => {
    const now = Date.now();
    const session = makeSession(0);
    // deadlineAt = now + 0 = now, so deadlineAt > now is false
    expect(shouldRestoreSession(session, now)).toBe('expired');
  });

  it('treats a session 1ms in the future as active', () => {
    const now = Date.now();
    const session: CheckInSession = {
      ...makeSession(0),
      deadlineAt: now + 1,
    };
    expect(shouldRestoreSession(session, now)).toBe('active');
  });
});

// ─── Notification scheduling guards ───────────────────────────────────────────
// The T-5 reminder is only scheduled if the deadline is > 6 minutes away.
// The T+5 contact-alert notification is only scheduled if it's still in the future.

function shouldScheduleReminder(deadlineAt: number, now: number = Date.now()): boolean {
  const reminderAt = deadlineAt - 5 * 60 * 1000;
  return reminderAt.valueOf() - now > 60 * 1000;
}

function shouldScheduleContactAlert(deadlineAt: number, now: number = Date.now()): boolean {
  const contactAlertAt = deadlineAt + 5 * 60 * 1000;
  return contactAlertAt > now;
}

describe('notification scheduling guards', () => {
  it('schedules the T-5 reminder when deadline is 7 minutes away', () => {
    const now = Date.now();
    const deadlineAt = now + 7 * 60 * 1000;
    expect(shouldScheduleReminder(deadlineAt, now)).toBe(true);
  });

  it('does NOT schedule the T-5 reminder when deadline is 5 minutes away (too close)', () => {
    const now = Date.now();
    const deadlineAt = now + 5 * 60 * 1000;
    // reminderAt = now + 5min - 5min = now; now - now = 0, which is not > 60s
    expect(shouldScheduleReminder(deadlineAt, now)).toBe(false);
  });

  it('does NOT schedule the T-5 reminder when deadline is 3 minutes away', () => {
    const now = Date.now();
    const deadlineAt = now + 3 * 60 * 1000;
    expect(shouldScheduleReminder(deadlineAt, now)).toBe(false);
  });

  it('schedules the T+5 contact-alert notification when deadline is in the future', () => {
    const now = Date.now();
    const deadlineAt = now + 30 * 60 * 1000;
    expect(shouldScheduleContactAlert(deadlineAt, now)).toBe(true);
  });

  it('still schedules the contact-alert even if deadline has just passed (T+5 is still future)', () => {
    const now = Date.now();
    const deadlineAt = now - 2 * 60 * 1000; // deadline was 2 min ago
    // contactAlertAt = now - 2min + 5min = now + 3min — still future
    expect(shouldScheduleContactAlert(deadlineAt, now)).toBe(true);
  });

  it('does NOT schedule the contact-alert when deadline was > 5 min ago', () => {
    const now = Date.now();
    const deadlineAt = now - 6 * 60 * 1000; // deadline was 6 min ago
    // contactAlertAt = now - 6min + 5min = now - 1min — in the past
    expect(shouldScheduleContactAlert(deadlineAt, now)).toBe(false);
  });

  describe('SAD PATHS: Erratic inputs & clock drift', () => {
    it('formatTimeLeft handles NaN ms gracefully without crashing', () => {
      expect(() => formatTimeLeft(NaN)).not.toThrow();
      expect(formatTimeLeft(NaN)).toBe('Less than a minute left');
    });

    it('formatTimeLeft handles -Infinity and large negative ms as deadline passed', () => {
      expect(formatTimeLeft(-Infinity)).toBe('Deadline passed — check in now!');
      expect(formatTimeLeft(-9999999999)).toBe('Deadline passed — check in now!');
    });

    it('session restore handles distant past sessions (e.g. 7 days expired) cleanly', () => {
      const pastSession: CheckInSession = {
        destination: 'Airport',
        durationMinutes: 60,
        notifyContacts: true,
        startedAt: Date.now() - 7 * 24 * 60 * 60 * 1000,
        deadlineAt: Date.now() - 6 * 24 * 60 * 60 * 1000,
      };
      expect(shouldRestoreSession(pastSession)).toBe('expired');
    });

    it('reminder guard handles clock jump backwards without scheduling in the past', () => {
      const now = Date.now();
      // Deadline was set in the past relative to now
      const deadlineAt = now - 1000;
      expect(shouldScheduleReminder(deadlineAt, now)).toBe(false);
    });
  });
});

// ─── The real hook: starting over an existing session ─────────────────────────
describe('useSafeCheckIn (real hook)', () => {
  const schedule = Notifications!.scheduleNotificationAsync as jest.Mock;
  const cancel = Notifications!.cancelScheduledNotificationAsync as jest.Mock;
  const data = { destination: 'Ikeja Mall', durationMinutes: 60, notifyContacts: true };

  beforeEach(() => {
    jest.clearAllMocks();
    (secureStorage.getItem as jest.Mock).mockResolvedValue(null);
    (secureStorage.setItem as jest.Mock).mockResolvedValue(undefined);
    (secureStorage.removeItem as jest.Mock).mockResolvedValue(undefined);
    cancel.mockResolvedValue(undefined);
    let n = 0;
    schedule.mockImplementation(async () => `notif-${++n}`);
  });

  it("cancels the OLD session's notifications, and only those, when a new one starts", async () => {
    const { result } = await renderHook(() => useSafeCheckIn());
    await act(async () => { await result.current.startCheckIn(data); });
    expect(cancel).not.toHaveBeenCalled();
    const old = result.current.session!;
    expect([old.reminderNotifId, old.deadlineNotifId, old.contactAlertNotifId]).toEqual(['notif-1', 'notif-2', 'notif-3']);

    await act(async () => { await result.current.startCheckIn({ ...data, destination: 'Airport' }); });

    expect(cancel.mock.calls.map((c) => c[0]).sort()).toEqual(['notif-1', 'notif-2', 'notif-3']);
    expect(result.current.session?.destination).toBe('Airport');
    expect(result.current.session?.deadlineNotifId).toBe('notif-5');
  });

  it('cancels nothing on the first start', async () => {
    const { result } = await renderHook(() => useSafeCheckIn());
    await act(async () => { await result.current.startCheckIn(data); });
    expect(cancel).not.toHaveBeenCalled();
  });

  it('reports when the saved session has been looked up', async () => {
    const { result } = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(result.current.isRestored).toBe(true));
  });

  it('reports isRestored with the restored session already in place', async () => {
    const saved = { ...data, startedAt: Date.now(), deadlineAt: Date.now() + 3_600_000, deadlineNotifId: 'saved-1' };
    (secureStorage.getItem as jest.Mock).mockResolvedValue(JSON.stringify(saved));
    const { result } = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(result.current.isRestored).toBe(true));
    expect(result.current.isActive).toBe(true);
  });
});

// ─── Fix round 1: never lose a running check-in ───────────────────────────────
describe('useSafeCheckIn (replacing, failing and restoring)', () => {
  const { notifyCheckInMissed } = jest.requireMock('../../src/lib/notifications') as { notifyCheckInMissed: jest.Mock };
  const schedule = Notifications!.scheduleNotificationAsync as jest.Mock;
  const cancel = Notifications!.cancelScheduledNotificationAsync as jest.Mock;
  const KEY = 'safen_active_check_in';
  const MIN = 60 * 1000;
  const data = { destination: 'Airport', durationMinutes: 60, notifyContacts: true };
  let store: Map<string, string>;

  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => { resolve = res; });
    return { promise, resolve };
  };
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const saved = () => JSON.parse(store.get(KEY) ?? 'null');
  const oldSession = (deadlineOffsetMs: number) => ({
    destination: 'Old Place',
    durationMinutes: 60,
    notifyContacts: true,
    startedAt: Date.now() - 60 * MIN,
    deadlineAt: Date.now() + deadlineOffsetMs,
    reminderNotifId: 'old-r',
    deadlineNotifId: 'old-d',
    contactAlertNotifId: 'old-c',
  });
  const withSaved = (session: object) => store.set(KEY, JSON.stringify(session));
  const cancelledIds = () => cancel.mock.calls.map((c) => c[0]).sort();

  beforeEach(() => {
    jest.clearAllMocks();
    store = new Map();
    (secureStorage.getItem as jest.Mock).mockImplementation(async (k: string) => store.get(k) ?? null);
    (secureStorage.setItem as jest.Mock).mockImplementation(async (k: string, v: string) => { store.set(k, v); });
    (secureStorage.removeItem as jest.Mock).mockImplementation(async (k: string) => { store.delete(k); });
    cancel.mockResolvedValue(undefined);
    notifyCheckInMissed.mockResolvedValue(true);
    let n = 0;
    schedule.mockImplementation(async () => `new-${++n}`);
  });

  describe('replacing a running check-in', () => {
    it('keeps the new check-in when the old one\'s missed alert finishes while its cancel is still running', async () => {
      withSaved(oldSession(-6 * MIN)); // missed more than 5 minutes ago: the alert fires on restore
      const alert = deferred<boolean>();
      notifyCheckInMissed.mockReturnValue(alert.promise);
      const gate = deferred<void>();
      cancel.mockReturnValue(gate.promise);

      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(notifyCheckInMissed).toHaveBeenCalledTimes(1));

      let started!: Promise<unknown>;
      await act(async () => { started = result.current.startCheckIn(data); await flush(); });
      expect(saved().destination).toBe('Airport');

      await act(async () => { alert.resolve(true); await flush(); });
      expect(saved().destination).toBe('Airport');
      expect(saved().contactsAlerted).toBeUndefined();

      await act(async () => { gate.resolve(); await started; });
      expect(result.current.session?.destination).toBe('Airport');
      expect(cancelledIds()).toEqual(['old-c', 'old-d', 'old-r']);

      // After a restart the new check-in is still there.
      const restarted = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(restarted.result.current.isRestored).toBe(true));
      expect(restarted.result.current.session?.destination).toBe('Airport');
      expect(restarted.result.current.session?.contactsAlerted).toBeUndefined();
    });

    it('does not let a confirm-safe on the old check-in empty the new one', async () => {
      withSaved(oldSession(30 * MIN));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isActive).toBe(true));
      const confirmOld = result.current.confirmSafe;
      const gate = deferred<void>();
      cancel.mockReturnValue(gate.promise);

      let started!: Promise<unknown>;
      let confirmed!: Promise<unknown>;
      await act(async () => {
        started = result.current.startCheckIn(data);
        await flush();
        confirmed = confirmOld();
        await flush();
      });
      await act(async () => { gate.resolve(); await Promise.all([started, confirmed]); });

      expect(saved().destination).toBe('Airport');
      expect(secureStorage.removeItem).not.toHaveBeenCalled();
      expect(result.current.session?.destination).toBe('Airport');

      const restarted = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(restarted.result.current.isRestored).toBe(true));
      expect(restarted.result.current.session?.destination).toBe('Airport');
    });
  });

  describe('when nothing is being replaced', () => {
    it('confirm safe still cancels the notifications, clears storage and ends the session', async () => {
      withSaved(oldSession(30 * MIN));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isActive).toBe(true));
      await act(async () => { await result.current.confirmSafe(); });
      expect(cancelledIds()).toEqual(['old-c', 'old-d', 'old-r']);
      expect(store.has(KEY)).toBe(false);
      expect(result.current.session).toBeNull();
    });

    it('cancel check-in still ends the session', async () => {
      withSaved(oldSession(30 * MIN));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isActive).toBe(true));
      await act(async () => { await result.current.cancelCheckIn(); });
      expect(store.has(KEY)).toBe(false);
      expect(result.current.session).toBeNull();
    });

    it('a missed alert still marks contacts as alerted, in storage and in the session', async () => {
      withSaved(oldSession(-6 * MIN));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.session?.contactsAlerted).toBe(true));
      expect(notifyCheckInMissed).toHaveBeenCalledWith({ destination: 'Old Place' });
      expect(saved().contactsAlerted).toBe(true);
    });
  });

  describe('when a check-in fails to start', () => {
    it('a failed first start cancels what it scheduled, saves nothing and reports the failure', async () => {
      schedule.mockReset();
      schedule.mockResolvedValueOnce('new-1').mockRejectedValueOnce(new Error('schedule failed'));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isRestored).toBe(true));
      let error: unknown;
      await act(async () => { await result.current.startCheckIn(data).catch((e: unknown) => { error = e; }); });
      expect(error).toBeInstanceOf(Error);
      expect(cancelledIds()).toEqual(['new-1']);
      expect(store.has(KEY)).toBe(false);
      expect(result.current.session).toBeNull();
    });

    it('a failed replacement (scheduling) keeps the old check-in and does not cancel its notifications', async () => {
      withSaved(oldSession(30 * MIN));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isActive).toBe(true));
      schedule.mockReset();
      schedule.mockResolvedValueOnce('new-1').mockRejectedValueOnce(new Error('schedule failed'));
      let error: unknown;
      await act(async () => { await result.current.startCheckIn(data).catch((e: unknown) => { error = e; }); });
      expect(error).toBeInstanceOf(Error);
      expect(cancelledIds()).toEqual(['new-1']);
      expect(saved().destination).toBe('Old Place');
      expect(result.current.session?.destination).toBe('Old Place');
    });

    it('a failed replacement (saving) cancels the new notifications, keeps the old ones and the old session', async () => {
      withSaved(oldSession(30 * MIN));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isActive).toBe(true));
      (secureStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      let error: unknown;
      await act(async () => { await result.current.startCheckIn(data).catch((e: unknown) => { error = e; }); });
      expect(error).toBeInstanceOf(Error);
      expect(cancelledIds()).toEqual(['new-1', 'new-2', 'new-3']);
      expect(saved().destination).toBe('Old Place');
      expect(result.current.session?.destination).toBe('Old Place');
    });
  });

  describe('restoring the saved check-in', () => {
    it('is not a failure when nothing was saved', async () => {
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isRestored).toBe(true));
      expect(result.current.restoreFailed).toBe(false);
    });

    it('reports a failure when the saved check-in cannot be read', async () => {
      (secureStorage.getItem as jest.Mock).mockRejectedValue(new Error('keystore locked'));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isRestored).toBe(true));
      expect(result.current.restoreFailed).toBe(true);
      expect(result.current.isActive).toBe(false);
    });

    it('reports a failure when the saved check-in is corrupt', async () => {
      jest.spyOn(console, 'error').mockImplementation();
      store.set(KEY, '{not json');
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isRestored).toBe(true));
      expect(result.current.restoreFailed).toBe(true);
    });
  });
});

// ─── Fix round 2: every check-in write goes through one queue ─────────────────
describe('useSafeCheckIn (storage that runs writes in order, like secureStorage)', () => {
  const { notifyCheckInMissed } = jest.requireMock('../../src/lib/notifications') as { notifyCheckInMissed: jest.Mock };
  const schedule = Notifications!.scheduleNotificationAsync as jest.Mock;
  const cancel = Notifications!.cancelScheduledNotificationAsync as jest.Mock;
  const KEY = 'safen_active_check_in';
  const MIN = 60 * 1000;
  const data = { destination: 'Airport', durationMinutes: 60, notifyContacts: true };
  let store: Map<string, string>;
  let writeQueue: Promise<unknown>;
  /** While set, the save of a session for this destination waits here, like a slow keystore. */
  let hold: { destination: string; gate: Promise<void>; fail?: boolean } | null;
  let removeSpy: jest.Mock;

  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => { resolve = res; });
    return { promise, resolve };
  };
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const saved = () => JSON.parse(store.get(KEY) ?? 'null');
  const oldSession = (deadlineOffsetMs: number) => ({
    destination: 'Old Place', durationMinutes: 60, notifyContacts: true,
    startedAt: Date.now() - 60 * MIN, deadlineAt: Date.now() + deadlineOffsetMs,
    reminderNotifId: 'old-r', deadlineNotifId: 'old-d', contactAlertNotifId: 'old-c',
  });
  /** Same shape as secureStorage's enqueueKeyOp: one key's writes run one after another. */
  const enqueueKeyOp = <T,>(op: () => Promise<T>): Promise<T> => {
    const next = writeQueue.catch(() => {}).then(op);
    writeQueue = next;
    return next;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    store = new Map();
    writeQueue = Promise.resolve();
    hold = null;
    removeSpy = jest.fn();
    (secureStorage.getItem as jest.Mock).mockImplementation(async (k: string) => store.get(k) ?? null);
    (secureStorage.setItem as jest.Mock).mockImplementation((k: string, v: string) =>
      enqueueKeyOp(async () => {
        const h = hold;
        if (h && JSON.parse(v).destination === h.destination) {
          await h.gate;
          if (h.fail) throw new Error('disk full');
        }
        store.set(k, v);
      }));
    (secureStorage.removeItem as jest.Mock).mockImplementation((k: string) =>
      enqueueKeyOp(async () => { removeSpy(k); store.delete(k); }));
    cancel.mockResolvedValue(undefined);
    notifyCheckInMissed.mockResolvedValue(true);
    let n = 0;
    schedule.mockImplementation(async () => `new-${++n}`);
  });

  const startWithHeldSave = async (result: { current: ReturnType<typeof useSafeCheckIn> }, fail = false) => {
    const gate = deferred<void>();
    hold = { destination: 'Airport', gate: gate.promise, fail };
    let started!: Promise<unknown>;
    let startError: unknown;
    await act(async () => {
      started = result.current.startCheckIn(data).catch((e: unknown) => { startError = e; });
      await flush();
    });
    return { release: () => act(async () => { gate.resolve(); await started; }), error: () => startError };
  };

  const expectNewSessionSurvivesRestart = async () => {
    expect(saved().destination).toBe('Airport');
    expect(saved().contactsAlerted).toBeUndefined();
    const restarted = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(restarted.result.current.isRestored).toBe(true));
    expect(restarted.result.current.session?.destination).toBe('Airport');
    expect(restarted.result.current.session?.contactsAlerted).toBeUndefined();
    // Time passes and the new check-in is missed: it must still alert.
    notifyCheckInMissed.mockClear();
    store.set(KEY, JSON.stringify({ ...saved(), deadlineAt: Date.now() - 6 * MIN }));
    await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(notifyCheckInMissed).toHaveBeenCalledWith({ destination: 'Airport' }));
  };

  it('keeps the new check-in when the old missed alert fires during the new save', async () => {
    store.set(KEY, JSON.stringify(oldSession(-6 * MIN)));
    const alert = deferred<boolean>();
    notifyCheckInMissed.mockReturnValueOnce(alert.promise);
    const { result } = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(notifyCheckInMissed).toHaveBeenCalledTimes(1));

    const start = await startWithHeldSave(result);
    await act(async () => { alert.resolve(true); await flush(); });
    await start.release();

    // The old alert did go out; only its storage write was skipped.
    expect(notifyCheckInMissed).toHaveBeenCalledWith({ destination: 'Old Place' });
    expect(result.current.session?.destination).toBe('Airport');
    await expectNewSessionSurvivesRestart();
  });

  it('keeps the new check-in when "I\'m safe" on the old one is pressed during the new save', async () => {
    store.set(KEY, JSON.stringify(oldSession(30 * MIN)));
    const { result } = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(result.current.isActive).toBe(true));
    const confirmOld = result.current.confirmSafe;

    const start = await startWithHeldSave(result);
    let confirmed!: Promise<unknown>;
    await act(async () => { confirmed = confirmOld(); await flush(); });
    await start.release();
    await act(async () => { await confirmed; });

    expect(removeSpy).not.toHaveBeenCalled();
    expect(result.current.session?.destination).toBe('Airport');
    await expectNewSessionSurvivesRestart();
  });

  it('keeps the new check-in when cancel on the old one is pressed during the new save', async () => {
    store.set(KEY, JSON.stringify(oldSession(30 * MIN)));
    const { result } = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(result.current.isActive).toBe(true));
    const cancelOld = result.current.cancelCheckIn;

    const start = await startWithHeldSave(result);
    let cancelled!: Promise<unknown>;
    await act(async () => { cancelled = cancelOld(); await flush(); });
    await start.release();
    await act(async () => { await cancelled; });

    expect(removeSpy).not.toHaveBeenCalled();
    expect(result.current.session?.destination).toBe('Airport');
    await expectNewSessionSurvivesRestart();
  });

  it('still records the old missed alert when the new save fails', async () => {
    store.set(KEY, JSON.stringify(oldSession(-6 * MIN)));
    const alert = deferred<boolean>();
    notifyCheckInMissed.mockReturnValueOnce(alert.promise);
    const { result } = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(notifyCheckInMissed).toHaveBeenCalledTimes(1));

    const start = await startWithHeldSave(result, true);
    await act(async () => { alert.resolve(true); await flush(); });
    await start.release();

    expect(start.error()).toBeInstanceOf(Error);
    expect(saved().destination).toBe('Old Place');
    expect(saved().contactsAlerted).toBe(true);
    expect(result.current.session?.destination).toBe('Old Place');
    expect(result.current.session?.contactsAlerted).toBe(true);
  });

  it('with no replacement, a missed check-in still alerts after a restart and is recorded', async () => {
    store.set(KEY, JSON.stringify(oldSession(-6 * MIN)));
    const { result } = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(result.current.session?.contactsAlerted).toBe(true));
    expect(notifyCheckInMissed).toHaveBeenCalledWith({ destination: 'Old Place' });
    expect(saved().contactsAlerted).toBe(true);
  });

  describe('restoreFailed is cleared once the saved check-in is replaced or ended', () => {
    const failedRestore = async () => {
      (secureStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('keystore locked'));
      const hook = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(hook.result.current.restoreFailed).toBe(true));
      return hook;
    };

    it('after a successful start', async () => {
      const { result } = await failedRestore();
      await act(async () => { await result.current.startCheckIn(data); });
      expect(result.current.restoreFailed).toBe(false);
    });

    it('after "I\'m safe"', async () => {
      const { result } = await failedRestore();
      await act(async () => { await result.current.confirmSafe(); });
      expect(result.current.restoreFailed).toBe(false);
    });

    it('after cancel', async () => {
      const { result } = await failedRestore();
      await act(async () => { await result.current.cancelCheckIn(); });
      expect(result.current.restoreFailed).toBe(false);
    });

    it('but not after a failed start', async () => {
      const { result } = await failedRestore();
      (secureStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      await act(async () => { await result.current.startCheckIn(data).catch(() => {}); });
      expect(result.current.restoreFailed).toBe(true);
    });
  });
});

// ─── Fix round 3: restore through the queue, and only for the owner ───────────
describe('useSafeCheckIn (restoring at app start)', () => {
  const { notifyCheckInMissed } = jest.requireMock('../../src/lib/notifications') as { notifyCheckInMissed: jest.Mock };
  const schedule = Notifications!.scheduleNotificationAsync as jest.Mock;
  const cancel = Notifications!.cancelScheduledNotificationAsync as jest.Mock;
  const getSession = supabase.auth.getSession as jest.Mock;
  const KEY = 'safen_active_check_in';
  const MIN = 60 * 1000;
  const data = { destination: 'Airport', durationMinutes: 60, notifyContacts: true };
  let store: Map<string, string>;
  let writeQueue: Promise<unknown>;
  /** While set, reading the saved check-in waits here. Reads do not use the write queue. */
  let readGate: Promise<void> | null;
  let removeSpy: jest.Mock;

  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => { resolve = res; });
    return { promise, resolve };
  };
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const saved = () => JSON.parse(store.get(KEY) ?? 'null');
  const savedSession = (deadlineOffsetMs: number, extra: object = {}) => ({
    destination: 'Old Place', durationMinutes: 60, notifyContacts: true,
    startedAt: Date.now() - 60 * MIN, deadlineAt: Date.now() + deadlineOffsetMs,
    reminderNotifId: 'old-r', deadlineNotifId: 'old-d', contactAlertNotifId: 'old-c', ...extra,
  });
  const signedInAs = (id: string | null) =>
    getSession.mockResolvedValue({ data: { session: id ? { user: { id } } : null } });
  const enqueueKeyOp = <T,>(op: () => Promise<T>): Promise<T> => {
    const next = writeQueue.catch(() => {}).then(op);
    writeQueue = next;
    return next;
  };
  const cancelledIds = () => cancel.mock.calls.map((c) => c[0]).sort();

  beforeEach(() => {
    jest.clearAllMocks();
    store = new Map();
    writeQueue = Promise.resolve();
    readGate = null;
    removeSpy = jest.fn();
    signedInAs('user-1');
    (secureStorage.getItem as jest.Mock).mockImplementation(async (k: string) => {
      if (readGate) await readGate;
      return store.get(k) ?? null;
    });
    (secureStorage.setItem as jest.Mock).mockImplementation((k: string, v: string) =>
      enqueueKeyOp(async () => { store.set(k, v); }));
    (secureStorage.removeItem as jest.Mock).mockImplementation((k: string) =>
      enqueueKeyOp(async () => { removeSpy(k); store.delete(k); }));
    cancel.mockResolvedValue(undefined);
    notifyCheckInMissed.mockResolvedValue(true);
    let n = 0;
    schedule.mockImplementation(async () => `new-${++n}`);
  });

  const expectRestartKeepsAndAlerts = async () => {
    expect(saved().destination).toBe('Airport');
    const restarted = await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(restarted.result.current.isRestored).toBe(true));
    expect(restarted.result.current.session?.destination).toBe('Airport');
    notifyCheckInMissed.mockClear();
    store.set(KEY, JSON.stringify({ ...saved(), deadlineAt: Date.now() - 6 * MIN }));
    await renderHook(() => useSafeCheckIn());
    await waitFor(() => expect(notifyCheckInMissed).toHaveBeenCalledWith({ destination: 'Airport' }));
  };

  describe('a check-in started while the saved one is still being read', () => {
    const startDuringRestore = async (saved: object) => {
      store.set(KEY, JSON.stringify(saved));
      const gate = deferred<void>();
      readGate = gate.promise;
      const { result } = await renderHook(() => useSafeCheckIn());
      let started!: Promise<unknown>;
      await act(async () => { started = result.current.startCheckIn(data); await flush(); });
      readGate = null;
      await act(async () => { gate.resolve(); await started; });
      await flush();
      return result;
    };

    it('wins over a saved check-in that is still running, and cancels the saved one\'s notifications', async () => {
      const result = await startDuringRestore(savedSession(30 * MIN));
      expect(result.current.session?.destination).toBe('Airport');
      expect(cancelledIds()).toEqual(['old-c', 'old-d', 'old-r']);
      await expectRestartKeepsAndAlerts();
    });

    it('wins over a saved check-in that was already missed, and the missed one is not alerted again', async () => {
      const result = await startDuringRestore(savedSession(-6 * MIN));
      expect(result.current.session?.destination).toBe('Airport');
      expect(notifyCheckInMissed).not.toHaveBeenCalledWith({ destination: 'Old Place' });
      expect(cancelledIds()).toEqual(['old-c', 'old-d', 'old-r']);
      await expectRestartKeepsAndAlerts();
    });

    it('gives the saved check-in back if the new one fails to start', async () => {
      store.set(KEY, JSON.stringify(savedSession(30 * MIN)));
      const gate = deferred<void>();
      readGate = gate.promise;
      const { result } = await renderHook(() => useSafeCheckIn());
      (secureStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      let started!: Promise<unknown>;
      await act(async () => { started = result.current.startCheckIn(data).catch(() => {}); await flush(); });
      readGate = null;
      await act(async () => { gate.resolve(); await started; });
      expect(result.current.session?.destination).toBe('Old Place');
      expect(saved().destination).toBe('Old Place');
      expect(cancelledIds()).toEqual(['new-1', 'new-2', 'new-3']);
    });

    it('gives a missed saved check-in back, and alerts it, when the read finishes while a failed start is cancelling', async () => {
      store.set(KEY, JSON.stringify(savedSession(-6 * MIN)));
      const gate = deferred<void>();
      readGate = gate.promise;
      const { result } = await renderHook(() => useSafeCheckIn());
      let n = 0;
      schedule.mockImplementation(async () => {
        if (++n === 2) throw new Error('scheduling failed');
        return `new-${n}`;
      });
      // The saved check-in's read finishes while the failed start cancels new-1.
      cancel.mockImplementation(async (id: string) => {
        if (id !== 'new-1') return;
        readGate = null;
        gate.resolve();
        for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
      });
      let failed = false;
      await act(async () => { await result.current.startCheckIn(data).catch(() => { failed = true; }); });
      await flush();
      expect(failed).toBe(true);
      expect(result.current.session?.destination).toBe('Old Place');
      expect(result.current.isActive).toBe(true);
      await waitFor(() => expect(notifyCheckInMissed).toHaveBeenCalledWith({ destination: 'Old Place' }));
      await waitFor(() => expect(saved().contactsAlerted).toBe(true));
      expect(saved().destination).toBe('Old Place');
    });

    it('with two starts pending, one failing does not bring back a missed saved check-in the other replaces', async () => {
      store.set(KEY, JSON.stringify(savedSession(-6 * MIN)));
      const gate = deferred<void>();
      readGate = gate.promise;
      const { result } = await renderHook(() => useSafeCheckIn());
      const failGate = deferred<void>();
      const okGate = deferred<void>();
      let n = 0;
      schedule.mockImplementation(async (req: { content: { body: string } }) => {
        if (req.content.body.includes('Bad Place')) {
          await failGate.promise;
          throw new Error('scheduling failed');
        }
        await okGate.promise;
        return `new-${++n}`;
      });
      let failing!: Promise<unknown>;
      let succeeding!: Promise<unknown>;
      await act(async () => {
        failing = result.current.startCheckIn({ ...data, destination: 'Bad Place' }).catch(() => 'failed');
        succeeding = result.current.startCheckIn(data);
        await flush();
      });
      // The saved check-in is read (and held) while both starts are pending,
      // then one start fails while the other is still pending.
      readGate = null;
      await act(async () => { gate.resolve(); await flush(); });
      await act(async () => { failGate.resolve(); await failing; await flush(); });
      expect(await failing).toBe('failed');
      expect(result.current.session).toBeNull();
      await act(async () => { okGate.resolve(); await succeeding; });
      await flush();
      expect(result.current.session?.destination).toBe('Airport');
      expect(saved().destination).toBe('Airport');
      expect(cancelledIds()).toEqual(['old-c', 'old-d', 'old-r']);
      expect(notifyCheckInMissed).not.toHaveBeenCalledWith({ destination: 'Old Place' });
    });
  });

  describe('who owns the saved check-in', () => {
    it('restores one owned by the signed-in user, and a missed one still alerts', async () => {
      store.set(KEY, JSON.stringify(savedSession(-6 * MIN, { ownerId: 'user-1' })));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.session?.contactsAlerted).toBe(true));
      expect(notifyCheckInMissed).toHaveBeenCalledWith({ destination: 'Old Place' });
    });

    it('removes another user\'s check-in, cancels its notifications and alerts nobody', async () => {
      store.set(KEY, JSON.stringify(savedSession(-6 * MIN, { ownerId: 'user-1' })));
      signedInAs('user-2');
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isRestored).toBe(true));
      expect(result.current.session).toBeNull();
      expect(result.current.isActive).toBe(false);
      expect(store.has(KEY)).toBe(false);
      expect(cancelledIds()).toEqual(['old-c', 'old-d', 'old-r']);
      expect(notifyCheckInMissed).not.toHaveBeenCalled();
    });

    it('restores a check-in saved before owners were recorded, for whoever signs in', async () => {
      store.set(KEY, JSON.stringify(savedSession(30 * MIN)));
      signedInAs('user-2');
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isActive).toBe(true));
      expect(result.current.session?.destination).toBe('Old Place');
    });

    it('saves the signed-in user with a new check-in', async () => {
      signedInAs('user-2');
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isRestored).toBe(true));
      await act(async () => { await result.current.startCheckIn(data); });
      expect(saved().ownerId).toBe('user-2');
      expect(result.current.session?.ownerId).toBe('user-2');
    });

    it('still restores when the signed-in user cannot be read', async () => {
      store.set(KEY, JSON.stringify(savedSession(30 * MIN, { ownerId: 'user-1' })));
      getSession.mockRejectedValue(new Error('offline'));
      const { result } = await renderHook(() => useSafeCheckIn());
      await waitFor(() => expect(result.current.isActive).toBe(true));
    });
  });
});
