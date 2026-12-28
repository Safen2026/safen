import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Platform } from 'react-native';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import { secureStorage } from '../lib/secureStorage';
import type { DateTriggerInput } from 'expo-notifications';
import {
  notifyCheckInMissed,
  notifyCheckInReminder,
  notifyCheckInDeadline,
  notifyLowBatteryCheckIn,
} from '../lib/notifications';
import { Notifications, isExpoGo } from '../lib/expoNotifications';
import { supabase } from '../lib/supabase';
import { shouldTriggerLowBatteryPing } from '../utils/vehicleUtils';
// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────
export interface CheckInSession {
  destination: string;
  durationMinutes: number;
  notifyContacts: boolean;
  startedAt: number;          // epoch ms
  deadlineAt: number;         // epoch ms  (startedAt + duration)
  reminderNotifId?: string;   // T-5 min reminder notification ID
  deadlineNotifId?: string;   // T+0 deadline notification ID
  contactAlertNotifId?: string; // T+5 min contact alert notification ID
  contactsAlerted?: boolean;  // true once notifyCheckInMissed has been called
  lowBatteryAlertSent?: boolean; // true once the one-time <= 8% low-battery ping has been sent
  ownerId?: string;           // the signed-in user who started it; absent on check-ins saved before this was recorded
}

const STORAGE_KEY = 'safen_active_check_in';

/** The signed-in user, read where notifyCheckInMissed reads it. Null if there is none or it cannot be read. */
async function currentUserId(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────
// Notification channel setup (Android only)
// ─────────────────────────────────────────────
async function ensureChannel() {
  if (!Notifications) return;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('check_in', {
      name: 'Safe Check-In',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      sound: 'default',
      description: 'Watchdog timer reminders and deadline alerts',
    });
  }
}

// ─────────────────────────────────────────────
// Schedule the two local notifications
//   1. Reminder — 5 minutes before deadline
//   2. Deadline — exactly at deadline
// ─────────────────────────────────────────────
async function scheduleCheckInNotifications(session: CheckInSession) {
  if (!Notifications) return {};

  await ensureChannel();

  const reminderAt = new Date(session.deadlineAt - 5 * 60 * 1000); // T-5 min
  const deadlineDate = new Date(session.deadlineAt);               // T+0
  const contactAlertAt = new Date(session.deadlineAt + 5 * 60 * 1000); // T+5 min

  // Each id is written onto the session as soon as it exists, so a failure
  // part-way still leaves the caller able to cancel what was scheduled.
  const ids = session;

  // Only schedule the T-5 reminder if the deadline is more than 6 mins away
  if (reminderAt.getTime() - Date.now() > 60 * 1000) {
    ids.reminderNotifId = await Notifications.scheduleNotificationAsync({
      content: {
        title: '⏰ Safe Check-In Reminder',
        body: `You're heading to ${session.destination}. You have 5 minutes left to confirm you're safe.`,
        sound: true,
        data: { type: 'check_in_reminder' },
      },
      trigger: { type: 'date', date: reminderAt, channelId: 'check_in' } as DateTriggerInput,
    });
  }

  // Deadline notification — always schedule this
  ids.deadlineNotifId = await Notifications.scheduleNotificationAsync({
    content: {
      title: '🚨 Safe Check-In Required',
      body: `Your check-in for ${session.destination} has expired. Tap to confirm you're safe before your contacts are alerted.`,
      sound: true,
      data: { type: 'check_in_deadline' },
    },
    trigger: { type: 'date', date: deadlineDate, channelId: 'check_in' } as DateTriggerInput,
  });

  // T+5 min — "Contacts have been alerted" notification to the user
  // This fires as a local push even if the app is killed
  if (contactAlertAt.getTime() > Date.now()) {
    ids.contactAlertNotifId = await Notifications.scheduleNotificationAsync({
      content: {
        title: '🚨 Contacts Have Been Alerted',
        body: `Your emergency contacts have been notified that you missed your check-in for ${session.destination}. Tap to confirm you're safe.`,
        sound: true,
        data: { type: 'check_in_contacts_alerted', destination: session.destination },
      },
      trigger: { type: 'date', date: contactAlertAt, channelId: 'check_in' } as DateTriggerInput,
    });
  }

  return ids;
}

// Cancel any previously scheduled check-in notifications
async function cancelCheckInNotifications(session: Partial<CheckInSession>) {
  if (!Notifications) return;
  if (session.reminderNotifId) {
    await Notifications.cancelScheduledNotificationAsync(session.reminderNotifId).catch(() => {});
  }
  if (session.deadlineNotifId) {
    await Notifications.cancelScheduledNotificationAsync(session.deadlineNotifId).catch(() => {});
  }
  if (session.contactAlertNotifId) {
    await Notifications.cancelScheduledNotificationAsync(session.contactAlertNotifId).catch(() => {});
  }
}

// ─────────────────────────────────────────────
// Format time-left string for the Home card
// ─────────────────────────────────────────────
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

// ─────────────────────────────────────────────
// Main hook
// ─────────────────────────────────────────────
export function useSafeCheckIn() {
  const [session, setSession] = useState<CheckInSession | null>(null);
  const [timeLeftStr, setTimeLeftStr] = useState<string>('');
  const [isExpired, setIsExpired] = useState(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // True once the saved session has been looked up, so callers know whether "no session" is real.
  const [isRestored, setIsRestored] = useState(false);
  // True when a saved check-in exists but could not be read, so "no session" may not be true.
  const [restoreFailed, setRestoreFailed] = useState(false);
  // The session a new one would replace, readable without re-creating startCheckIn.
  // Every place that calls setSession sets this in the same step, so it is the
  // up-to-date current session even before React has re-rendered.
  const sessionRef = useRef<CheckInSession | null>(null);
  // Starts that have been asked for and have not finished, and a saved check-in
  // read while one was pending (kept as "the previous one" but not shown or alerted).
  const pendingStartsRef = useRef(0);
  const unappliedRestoreRef = useRef<CheckInSession | null>(null);
  // Every write to the saved check-in (start, replace, missed alert, "I'm
  // safe", cancel) runs through this one queue, one step at a time, in the
  // order they were asked for. Each step checks whether its session is STILL
  // current when it runs, not when it was queued: secureStorage also runs its
  // writes in order, so a check made before queuing can be out of date by then.
  const writeQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const enqueueWrite = useCallback(<T,>(step: () => Promise<T>): Promise<T> => {
    const run = writeQueueRef.current.catch(() => {}).then(step);
    writeQueueRef.current = run;
    return run;
  }, []);

  // ── Restore persisted session on mount ────────────────────────
  // A step in the same write queue, so a check-in started meanwhile runs after
  // it (and treats the saved one as the previous one) instead of being undone.
  useEffect(() => {
    enqueueWrite(async () => {
      let raw: string | null;
      try {
        raw = await secureStorage.getItem(STORAGE_KEY);
      } catch (e: unknown) {
        console.warn('[useSafeCheckIn] Failed to read saved session:', e);
        setRestoreFailed(true);
        return;
      }
      if (!raw) return;
      let restored: CheckInSession;
      try {
        restored = JSON.parse(raw);
      } catch (e: unknown) {
        console.error('[useSafeCheckIn] Failed to parse restored session:', e);
        setRestoreFailed(true);
        return;
      }

      // Another account's check-in is never restored: its contacts must not be alerted.
      const me = await currentUserId();
      if (restored.ownerId && me && restored.ownerId !== me) {
        await cancelCheckInNotifications(restored);
        await secureStorage.removeItem(STORAGE_KEY);
        return;
      }

      // Something is already current (it cannot be, at start-up, but be safe).
      if (sessionRef.current) return;
      sessionRef.current = restored;
      if (pendingStartsRef.current > 0) {
        // A new check-in is on its way. Hold the saved one as the one it replaces,
        // without showing it or letting it alert; it comes back if the start fails.
        unappliedRestoreRef.current = restored;
        return;
      }
      setSession(restored);
      // Deadline already passed: treat as expired. The storage key is NOT removed
      // here: the contact-alert effect must still be able to record contactsAlerted.
      if (restored.deadlineAt <= Date.now()) setIsExpired(true);
    }).catch((e: unknown) => {
      console.warn('[useSafeCheckIn] Restore failed:', e);
      setRestoreFailed(true);
    }).finally(() => setIsRestored(true));
  }, [enqueueWrite]);

  // Shows a saved check-in that was held back for a start that then failed.
  const applyUnappliedRestore = useCallback(() => {
    const held = unappliedRestoreRef.current;
    unappliedRestoreRef.current = null;
    if (!held || sessionRef.current?.startedAt !== held.startedAt) return;
    setSession(held);
    if (held.deadlineAt <= Date.now()) setIsExpired(true);
  }, []);

  // ── Tick timer every second ────────────────────────────────────
  useEffect(() => {
    if (!session) {
      if (tickRef.current) clearInterval(tickRef.current);
      setTimeLeftStr('');
      setIsExpired(false);
      return;
    }

    const tick = () => {
      const msLeft = session.deadlineAt - Date.now();
      setTimeLeftStr(formatTimeLeft(msLeft));
      if (msLeft <= 0 && !isExpired) {
        setIsExpired(true);
        // T+5 min: in a real app this triggers the SMS / Supabase edge function call.
        // We schedule that effect separately in useEffect below.
      }
    };

    tick(); // Run once immediately
    tickRef.current = setInterval(tick, 1_000); // Update every second for smooth countdown

    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, [session]); // isExpired is only written inside tick — removing it prevents interval from resetting at deadline

  // ── At T-5 min → self-notify via Supabase (works in Expo Go) ──────────
  useEffect(() => {
    if (!session) return;
    const msUntilReminder = session.deadlineAt - 5 * 60 * 1000 - Date.now();
    if (msUntilReminder < 0) return; // Already past the reminder window
    const timer = setTimeout(() => {
      notifyCheckInReminder(session.destination);
    }, msUntilReminder);
    return () => clearTimeout(timer);
  }, [session]);

  // ── At T+0 → self-notify via Supabase (works in Expo Go) ────────────
  useEffect(() => {
    if (!session) return;
    const msUntilDeadline = session.deadlineAt - Date.now();
    if (msUntilDeadline < 0) return; // Already expired
    const timer = setTimeout(() => {
      notifyCheckInDeadline(session.destination);
    }, msUntilDeadline);
    return () => clearTimeout(timer);
  }, [session]);

  // ── At T+5 min → alert emergency contacts via Supabase ──────────
  // Uses BOTH a setTimeout (when app is in foreground) AND checks on every
  // app-foreground resume (via AppState in useNotifications) so it fires
  // even if the app was backgrounded/killed when the deadline passed.
  useEffect(() => {
    if (!session || !session.notifyContacts || session.contactsAlerted) return;

    const contactAlertTime = session.deadlineAt + 5 * 60 * 1000;
    const msUntilContactAlert = contactAlertTime - Date.now();

    const dispatchMissedAlert = async () => {
      if (__DEV__) console.log('[SafeCheckIn] T+5 min elapsed — alerting contacts for:', session.destination);
      const sent = await notifyCheckInMissed({ destination: session.destination }).catch((err) => {
        console.warn('[SafeCheckIn] notifyCheckInMissed failed:', err);
        return false;
      });
      // The alert itself has gone out and is never undone. Recording it is
      // skipped only if another check-in has since become the current one.
      if (!sent) return;

      const marked = { ...session, contactsAlerted: true };
      try {
        await enqueueWrite(async () => {
          if (sessionRef.current?.startedAt !== session.startedAt) return;
          await secureStorage.setItem(STORAGE_KEY, JSON.stringify(marked));
          sessionRef.current = marked;
          setSession(marked);
        });
      } catch (err) {
        console.warn('[SafeCheckIn] Failed to persist contactsAlerted:', err);
      }
    };

    if (msUntilContactAlert <= 0) {
      void dispatchMissedAlert();
      return;
    }

    const timer = setTimeout(() => {
      void dispatchMissedAlert();
    }, msUntilContactAlert);

    return () => clearTimeout(timer);
  }, [session, enqueueWrite]);

  // ── One-time low-battery auto-ping (<= 8%, unplugged) ──────────
  useEffect(() => {
    if (!session || !session.notifyContacts || session.lowBatteryAlertSent) return;

    let active = true;
    let checking = false;
    const sessionStartedAt = session.startedAt;
    const destination = session.destination;

    const maybeSendLowBatteryPing = async (batteryLevel: number | null) => {
      if (!active || checking) return;
      checking = true;
      try {
        const batteryState = await Battery.getBatteryStateAsync().catch(() => Battery.BatteryState.UNKNOWN);
        const isCharging =
          batteryState === Battery.BatteryState.CHARGING ||
          batteryState === Battery.BatteryState.FULL;

        if (!shouldTriggerLowBatteryPing({
          isActive: active && sessionRef.current?.startedAt === sessionStartedAt,
          alreadySent: Boolean(sessionRef.current?.lowBatteryAlertSent),
          batteryLevel,
          isCharging,
        })) {
          return;
        }

        // Persist flag through the write queue BEFORE sending so rapid events
        // or concurrent check-in replacements can never double-ping.
        let claimed = false;
        await enqueueWrite(async () => {
          const current = sessionRef.current;
          if (!current || current.startedAt !== sessionStartedAt || current.lowBatteryAlertSent) return;
          const marked: CheckInSession = { ...current, lowBatteryAlertSent: true };
          await secureStorage.setItem(STORAGE_KEY, JSON.stringify(marked));
          sessionRef.current = marked;
          setSession(marked);
          claimed = true;
        });
        if (!claimed) return;

        let lat: number | null = null;
        let lng: number | null = null;
        try {
          const { status } = await Location.getForegroundPermissionsAsync();
          if (status === 'granted') {
            const lastKnown = await Location.getLastKnownPositionAsync({});
            lat = lastKnown?.coords.latitude ?? null;
            lng = lastKnown?.coords.longitude ?? null;
          }
        } catch {
          // Best-effort coordinates only — never drain extra battery here
        }

        await notifyLowBatteryCheckIn({
          destination,
          batteryPercent: Math.max(1, Math.round((batteryLevel ?? 0) * 100)),
          latitude: lat,
          longitude: lng,
        });
      } catch (err) {
        console.warn('[SafeCheckIn] Low-battery ping failed:', err);
      } finally {
        checking = false;
      }
    };

    Battery.getBatteryLevelAsync()
      .then((level) => { void maybeSendLowBatteryPing(level); })
      .catch(() => {});

    const sub = Battery.addBatteryLevelListener?.(({ batteryLevel }) => {
      void maybeSendLowBatteryPing(batteryLevel);
    });

    return () => {
      active = false;
      sub?.remove?.();
    };
  }, [session?.startedAt, session?.notifyContacts, session?.lowBatteryAlertSent, enqueueWrite]);

  // ── Start a new session ────────────────────────────────────────
  const startCheckIn = useCallback(async (data: {
    destination: string;
    durationMinutes: number;
    notifyContacts: boolean;
  }) => {
    const now = Date.now();
    pendingStartsRef.current += 1;
    const ownerId = (await currentUserId()) ?? undefined;
    const newSession: CheckInSession = {
      ownerId,
      destination: data.destination,
      durationMinutes: data.durationMinutes,
      notifyContacts: data.notifyContacts,
      startedAt: now,
      deadlineAt: now + data.durationMinutes * 60 * 1000,
    };

    // Schedule notifications (their ids are written onto newSession) and
    // persist them so every one can be cancelled if the user confirms safe early.
    // If anything fails, drop what this attempt scheduled and leave any
    // running check-in, its storage and its notifications exactly as they were.
    let previous: CheckInSession | null = null;
    try {
      await scheduleCheckInNotifications(newSession);
      // One queued step saves the new session and, only once the save has
      // succeeded, makes it current: nothing else can run in between. If the
      // save fails the old session stays current and its own writes still run.
      previous = await enqueueWrite(async () => {
        const replaced = sessionRef.current;
        await secureStorage.setItem(STORAGE_KEY, JSON.stringify(newSession));
        sessionRef.current = newSession;
        unappliedRestoreRef.current = null;
        setSession(newSession);
        setIsExpired(false);
        setRestoreFailed(false);
        return replaced;
      });
    } catch (err) {
      await cancelCheckInNotifications(newSession);
      throw err;
    } finally {
      pendingStartsRef.current -= 1;
      // A saved check-in held back while starts were pending is shown once none
      // is (a successful start has already replaced it, so then this does nothing).
      if (pendingStartsRef.current === 0) applyUnappliedRestore();
    }

    // The replaced check-in's notifications must not outlive it.
    if (previous) await cancelCheckInNotifications(previous);
  }, [enqueueWrite, applyUnappliedRestore]);

  // Ends the given check-in. A newer check-in may have replaced it by the time
  // this step runs; then it is left alone.
  const endSession = useCallback(async (ending: CheckInSession | null) => {
    if (ending) await cancelCheckInNotifications(ending);
    await enqueueWrite(async () => {
      if (ending) {
        if (sessionRef.current?.startedAt !== ending.startedAt) return;
        await secureStorage.removeItem(STORAGE_KEY);
      }
      sessionRef.current = null;
      setSession(null);
      setIsExpired(false);
      setRestoreFailed(false);
    });
  }, [enqueueWrite]);

  // ── Confirm safe — cancel the session & notifications ──────────
  const confirmSafe = useCallback(async () => {
    await endSession(session);
  }, [session, endSession]);

  // ── Cancel without confirming ──────────────────────────────────
  const cancelCheckIn = useCallback(async () => {
    await endSession(session);
  }, [session, endSession]);

  return useMemo(() => ({
    session,
    timeLeftStr,
    isExpired,
    startCheckIn,
    confirmSafe,
    cancelCheckIn,
    isActive: !!session,
    isRestored,
    restoreFailed,
  }), [session, isRestored, restoreFailed, timeLeftStr, isExpired, startCheckIn, confirmSafe, cancelCheckIn]);
}
