import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { router, useRootNavigationState } from 'expo-router';
import { supabase } from '../lib/supabase';
import { Notifications, isExpoGo } from '../lib/expoNotifications';
import { foregroundBehaviour, handleNewsPushTap } from '../lib/newsPush';

/** High-priority channel reserved strictly for SOS, check-in, and emergency alerts. */
export const EMERGENCY_CHANNEL_ID = 'default';

/** Separate lower-priority channel for optional 7:00 AM daily local safety briefings. */
export const SAFETY_UPDATES_CHANNEL_ID = 'safety_updates';

// Foreground behavior: show a banner + play a sound even while the app
// is open. Without this handler, Expo suppresses notifications whenever
// the app is in the foreground.
if (!isExpoGo && Notifications) {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const { showOsBanner } = foregroundBehaviour(
        n.request.content.data,
        n.request.content.title,
      );
      return {
        shouldShowAlert: showOsBanner,
        shouldPlaySound: showOsBanner,
        shouldSetBadge: false,
        shouldShowBanner: showOsBanner,
        shouldShowList: true,
      };
    },
  });
}

const SCREEN_ROUTES = {
  home: '/(tabs)',
  contacts: '/(tabs)/contacts',
  report: '/(tabs)/report',
  updates: '/(tabs)/updates',
  helplines: '/(tabs)/helplines',
  'medical-profile': '/medical-profile',
} as const;

function handleNotificationRoute(data: Record<string, unknown> | undefined) {
  if (!data) return;
  if (data.type === 'safety_update') {
    router.push('/(tabs)/updates');
    return;
  }
  const screen = typeof data.screen === 'string' ? data.screen : '';
  const target = SCREEN_ROUTES[screen as keyof typeof SCREEN_ROUTES];
  if (target) {
    router.push(target);
  }
}

// Registers this device for push, creates separate emergency vs. updates
// Android channels, re-syncs when permissions are granted, and routes notification taps.
export function usePushNotifications(userId: string | null | undefined) {
  const navReady = !!useRootNavigationState()?.key;

  useEffect(() => {
    if (!userId) return;
    registerForPushNotifications(userId);

    // Re-check when returning from OS Settings or permission screens so
    // granting notification permission later immediately saves expo_push_token.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        registerForPushNotifications(userId);
      }
    });

    return () => {
      sub.remove();
    };
  }, [userId]);

  // News pushes open the feed; other pushes are routed by the effect below.
  // Tap handling does not depend on the session, but needs the navigator
  // mounted so router.navigate('/feed') is not lost on a cold start.
  useEffect(() => {
    if (!navReady || isExpoGo || !Notifications) return;
    const open = (r: { notification: { request: { identifier: string; content: { data: unknown } } } }) =>
      handleNewsPushTap(r.notification.request.content.data, r.notification.request.identifier);
    // Tap on a push while the app is running or backgrounded.
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    // Cold start: the app was launched by tapping a push.
    Notifications.getLastNotificationResponseAsync()
      .then((r) => {
        if (r) open(r);
      })
      .catch(() => {});
    return () => sub.remove();
  }, [navReady]);

  useEffect(() => {
    if (isExpoGo || !Notifications) return;

    // Handle notification tap when app was completely closed (cold start)
    Notifications.getLastNotificationResponseAsync?.()
      .then((response) => {
        const data = response?.notification?.request?.content?.data as
          | Record<string, unknown>
          | undefined;
        handleNotificationRoute(data);
      })
      .catch(() => {});

    // Handle notification tap while app is backgrounded or foregrounded
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response?.notification?.request?.content?.data as
        | Record<string, unknown>
        | undefined;
      handleNotificationRoute(data);
    });

    return () => {
      subscription.remove();
    };
  }, []);
}

/**
 * Registers the current logged-in user's Expo push token immediately.
 * Safe to call right after granting notification permission during onboarding.
 */
export async function syncPushTokenForCurrentUser(): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (userId) {
      await registerForPushNotifications(userId);
    }
  } catch (err) {
    console.warn('syncPushTokenForCurrentUser error:', err);
  }
}

export async function registerForPushNotifications(userId: string) {
  if (isExpoGo || !Notifications) return;

  try {
    let updatesChannelReady = Platform.OS !== 'android';

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(EMERGENCY_CHANNEL_ID, {
        name: 'Emergency & SOS Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        sound: 'default',
      });

      await Notifications.setNotificationChannelAsync(SAFETY_UPDATES_CHANNEL_ID, {
        name: 'Local Safety Updates',
        description: 'Optional daily safety briefing from your area at 7:00 AM',
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 150],
        sound: 'default',
      });
      updatesChannelReady = true;

      // News pushes use their own channel so muting news never mutes SOS.
      await Notifications.setNotificationChannelAsync('news', {
        name: 'Safety news',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
      });
    }

    if (!Device.isDevice) {
      console.warn('Push notifications require a physical device — skipping registration.');
      return;
    }

    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      return;
    }

    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    if (!projectId) {
      console.warn('No EAS projectId in app.json — cannot fetch an Expo push token.');
      return;
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });

    let { error } = await supabase
      .from('profiles')
      .update({
        expo_push_token: token,
        updates_channel_ready: updatesChannelReady,
      })
      .eq('id', userId);

    // Resilience: if DB migration adding updates_channel_ready hasn't been pushed yet,
    // still save expo_push_token so SOS push notifications never fail.
    if (error && error.message?.includes('updates_channel_ready')) {
      const retry = await supabase
        .from('profiles')
        .update({ expo_push_token: token })
        .eq('id', userId);
      error = retry.error;
    }

    if (error) console.warn('Failed to save push token:', error.message);
  } catch (err) {
    console.warn('registerForPushNotifications error:', err);
  }
}
