import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, Image, AppState } from 'react-native';
import { Session } from '@supabase/supabase-js';
import { supabase, getAuthSessionWithOfflineFallback } from '../src/lib/supabase';
import { SessionContext } from '../src/context/SessionContext';
import { ThemeProvider, useTheme } from '../src/context/ThemeContext';
import { usePushNotifications } from '../src/hooks/usePushNotifications';
import { TopToast } from '../src/components/TopToast';
import { toastRef } from '../src/utils/toast';
import { CustomAlertModal } from '../src/components/CustomAlertModal';
import { customAlertRef } from '../src/utils/customAlert';
import { ActiveSOSHost } from '../src/components/ActiveSOSHost';
import { useAppUpdates } from '../src/hooks/useAppUpdates';
import { AppUpdateModal } from '../src/components/AppUpdateModal';
import { HapticsProvider } from '../src/context/HapticsContext';
import { AlertProvider } from '../src/context/AlertContext';
import { NotificationsProvider } from '../src/context/NotificationsContext';
import { clearPrefills } from '../src/lib/prefill';
import { mikeSession } from '../src/lib/mikeSession';
import { startMikeRecording, purgeExpiredRecords } from '../src/lib/mikeRecord';
import '../src/services/backgroundLocation';

export default function RootLayout() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  // NOTE: usePushNotifications is intentionally NOT called here.
  // Calling it at the root would trigger Notifications.requestPermissionsAsync()
  // before the user has been through the /permissions onboarding screen,
  // creating a confusing OS dialog at the wrong moment (e.g. after reinstall
  // on Samsung devices that restore AsyncStorage via Auto Backup).
  // It is called inside RootNavigator, which only renders after loading clears.

  useEffect(() => {
    let isMounted = true;

    // Get current session immediately on mount (preserving cached session when offline)
    getAuthSessionWithOfflineFallback().then((resolvedSession) => {
      if (!isMounted) return;
      setSession(resolvedSession);
      setLoading(false);
    });

    // Also listen for future auth changes without dropping offline sessions on refresh failure
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;
      if (event === 'SIGNED_OUT') {
        clearPrefills();
        mikeSession.close();
        setSession(null);
        return;
      }
      if (nextSession) {
        setSession(nextSession);
        return;
      }
      getAuthSessionWithOfflineFallback().then((fallback) => {
        if (isMounted) setSession(fallback);
      });
    });

    const appState = AppState.addEventListener('change', (next) => mikeSession.handleAppState(next));
    const stopRecording = startMikeRecording();

    return () => {
      isMounted = false;
      appState.remove();
      stopRecording();
      subscription.unsubscribe();
    };
  }, []);

  // Clean up expired Mike records when the app opens with a session, and when someone signs in.
  const userId = session?.user?.id;
  useEffect(() => {
    if (userId) void purgeExpiredRecords(userId);
  }, [userId]);

  return (
    <ThemeProvider>
      <HapticsProvider>
        <SessionContext.Provider value={session}>
          <NotificationsProvider>
            <AlertProvider>
              <RootNavigator loading={loading} session={session} />
            </AlertProvider>
          </NotificationsProvider>
        </SessionContext.Provider>
      </HapticsProvider>
    </ThemeProvider>
  );
}

import { ThemeProvider as NavThemeProvider, DefaultTheme, DarkTheme as NavDarkTheme } from '@react-navigation/native';

// We extract this into its own component so it sits *inside* the ThemeProvider
// and can safely call useTheme() to dynamically control the StatusBar and Loading colors.
function RootNavigator({ loading, session }: { loading: boolean; session: Session | null }) {
  const { isDark, colors } = useTheme();
  const { isUpdateReady, applyUpdate, dismissUpdate } = useAppUpdates();

  // Register for push notifications here — safely deferred until after the
  // loading gate so the OS permission dialog never fires before onboarding.
  usePushNotifications(session?.user?.id);

  if (loading) {
    // Seamless splash transition: render the app logo without any spinner
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background }}>
        <Image
          source={require('../assets/logo.png')}
          style={{ width: 140, height: 140, resizeMode: 'contain' }}
        />
      </View>
    );
  }

  const navTheme = {
    ...(isDark ? NavDarkTheme : DefaultTheme),
    colors: {
      ...(isDark ? NavDarkTheme.colors : DefaultTheme.colors),
      background: colors.background,
    },
  };

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <NavThemeProvider value={navTheme}>
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="auth" />
            <Stack.Screen name="verify" />
            <Stack.Screen name="permissions" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="history" options={{ headerShown: false }} />
            <Stack.Screen name="feed/index" options={{ headerShown: false }} />
            <Stack.Screen name="medical-profile" />
            <Stack.Screen name="safety-guidelines" />
            {/* A plain stack screen, never a modal: an SOS opened from it must show on top. Swiping back is off so the chat only ends from X or Android back. */}
            <Stack.Screen name="mike" options={{ gestureEnabled: false }} />
            <Stack.Screen name="mike-records" options={{ headerShown: false }} />
            <Stack.Screen name="community-alert/[alertId]" options={{ headerShown: false }} />
          </Stack>
        </View>
      </NavThemeProvider>
      <TopToast ref={toastRef} />
      <CustomAlertModal ref={customAlertRef} />
      <ActiveSOSHost />
      
      {/* Global In-App OTA Update Prompt */}
      <AppUpdateModal 
        visible={isUpdateReady} 
        onApply={applyUpdate} 
        onDismiss={dismissUpdate} 
      />
    </>
  );
}
