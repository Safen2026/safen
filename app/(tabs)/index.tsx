import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, View, Text, TouchableOpacity } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../src/context/ThemeContext';
import { Header }           from '../../src/components/Header';
import { WelcomeCard }      from '../../src/components/WelcomeCard';
import { SOSButton }        from '../../src/components/SOSButton';
import { SafeCheckInCard }  from '../../src/components/SafeCheckInCard';
import { SafeCheckInModal } from '../../src/components/SafeCheckInModal';
import { SafetyNetworkRow } from '../../src/components/SafetyNetworkRow';
import { QuickActions }     from '../../src/components/QuickActions';
import { useSafeCheckIn }   from '../../src/hooks/useSafeCheckIn';
import { ProtectionStatusCard }  from '../../src/components/ProtectionStatusCard';
import { LocationCard }          from '../../src/components/LocationCard';
import { PermissionWarningBanner } from '../../src/components/PermissionWarningBanner';
import { CommunityAlertBanner } from '../../src/components/CommunityAlertBanner';
import MikeHomeCard from '../../src/components/mike/MikeHomeCard';
import { isStampFresh, onPrefill, takePrefillWithStamp, toCheckInForm, type PrefillStamp } from '../../src/lib/prefill';
import { customAlert } from '../../src/utils/customAlert';
import { showToast } from '../../src/utils/toast';

type CheckInPrefill = { destination: string; minutes: number };

export default function HomeScreen() {
  const { colors } = useTheme();
  const [checkInModalVisible, setCheckInModalVisible] = useState(false);
  const router = useRouter();

  const {
    session,
    timeLeftStr,
    isExpired,
    isActive,
    isRestored,
    restoreFailed,
    startCheckIn,
    confirmSafe,
    cancelCheckIn,
  } = useSafeCheckIn();

  // Performance Fix: Memoize these handlers so we don't recreate them 
  // every 30 seconds when the timeLeftStr timer ticks and causes a re-render.
  const openCheckInModal = useCallback(() => {
    setCheckInPrefill(null);
    setCheckInModalVisible(true);
  }, []);
  const closeCheckInModal = useCallback(() => {
    setCheckInModalVisible(false);
    setCheckInPrefill(null);
  }, []);

  // A check-in Mike prepared waits here until the saved check-in has been
  // looked up, so we know whether it would replace a running one.
  const [pendingCheckIn, setPendingCheckIn] = useState<{ form: CheckInPrefill; stamp: PrefillStamp } | null>(null);
  const [checkInPrefill, setCheckInPrefill] = useState<CheckInPrefill | null>(null);
  const isFocusedRef = useRef(false);
  const [isFocused, setIsFocused] = useState(false);

  const takeCheckInPrefill = useCallback(() => {
    const taken = takePrefillWithStamp('checkIn');
    if (taken) setPendingCheckIn({ form: toCheckInForm(taken.value), stamp: taken.stamp });
  }, []);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      setIsFocused(true);
      takeCheckInPrefill();
      return () => {
        isFocusedRef.current = false;
        setIsFocused(false);
      };
    }, [takeCheckInPrefill])
  );

  // A prefill can also arrive while Home is already open.
  useEffect(
    () => onPrefill('checkIn', () => { if (isFocusedRef.current) takeCheckInPrefill(); }),
    [takeCheckInPrefill]
  );

  useEffect(() => {
    // Only while Home is on screen: a waiting form never opens over another tab.
    if (!pendingCheckIn || !isRestored || !isFocused) return;
    setPendingCheckIn(null);
    // A form that waited more than 2 minutes, or across a sign-out, is dropped.
    if (!isStampFresh(pendingCheckIn.stamp)) return;
    // A form the user already has open is never replaced.
    if (checkInModalVisible) {
      showToast({ title: 'Finish this form first, then ask Mike again.', icon: 'information-circle' });
      return;
    }
    const open = () => {
      setCheckInPrefill(pendingCheckIn.form);
      setCheckInModalVisible(true);
    };
    // A saved check-in that could not be read may still exist, so it counts as running.
    if (!isActive && !restoreFailed) {
      open();
      return;
    }
    // Declining does nothing: the running check-in and its notifications stay as they are.
    customAlert(
      'Replace your current check-in?',
      'You already have a check-in running. Starting the new one will replace it. Nothing changes unless you press Start Check-In on the next screen.',
      [
        { text: 'Keep Current', style: 'cancel' },
        { text: 'Replace', onPress: open },
      ]
    );
  }, [pendingCheckIn, isRestored, isFocused, isActive, restoreFailed, checkInModalVisible]);

  // Resolves to null when the check-in started, or the message to show when it did not.
  // A failed start leaves any earlier check-in exactly as it was.
  const handleStartCheckIn = useCallback(async (data: { destination: string; durationMinutes: number; notifyContacts: boolean }) => {
    try {
      await startCheckIn(data);
      return null;
    } catch {
      return `Your check-in did not start. Please try again.${isActive ? ' Your earlier check-in is still on.' : ''}`;
    }
  }, [startCheckIn, isActive]);
  const handleOpenSafetyGuidelines = useCallback(() => router.push('/safety-guidelines'), [router]);

  // Memoize activeCheckIn so SafeCheckInCard's React.memo actually works.
  // Without this, the inline object literal was recreated every second by the
  // tick timer in useSafeCheckIn, causing the whole card tree to re-render.
  const activeCheckIn = useMemo(() => {
    if (!isActive) return null;
    return {
      destination: session?.destination ?? '',
      timeLeftStr: isExpired
        ? '🚨 Deadline passed — confirm you\'re safe!'
        : `${timeLeftStr} • Watchdog on`,
    };
  }, [isActive, session?.destination, isExpired, timeLeftStr]);

  // Memoize initialSession for the same reason — inline object would be
  // a new reference every second, forcing SafeCheckInModal to re-render.
  const initialSession = useMemo(() => {
    if (!isActive) return null;
    return {
      destination: session?.destination ?? '',
      notifyContacts: session?.notifyContacts ?? true,
    };
  }, [isActive, session?.destination, session?.notifyContacts]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* 1. Welcome + GPS / Network / Battery — one joined card */}
        <View
          testID="home-status-card"
          style={[styles.topRow, { backgroundColor: colors.white }]}
        >
          <View style={styles.topRowLeft}><WelcomeCard /></View>
          <View style={[styles.topRowRight, { borderLeftColor: colors.border }]}><ProtectionStatusCard /></View>
        </View>

        {/* 1a. Permission warning banner — only shown when Location or Notifications
              have been revoked post-onboarding. Non-blocking, 1-tap fix. */}
        <PermissionWarningBanner />

        {/* 1b. High-visibility community alert banner — shown when a nearby broadcast is active */}
        <CommunityAlertBanner />

        {/* 2. SOS — always above the fold, always accessible */}
        <SOSButton />

        {/* 2a. Mike — the AI assistant, or quick help while the chat is off */}
        <MikeHomeCard />

        {/* 3. Quick Actions — Security, Medical, Fire */}
        <QuickActions />

        {/* 4. Safe Check-In status (idle CTA or active watchdog info) */}
        <SafeCheckInCard 
          onStart={openCheckInModal}
          activeCheckIn={activeCheckIn}
          onConfirmSafe={confirmSafe}
          onCancel={cancelCheckIn}
          onEdit={openCheckInModal}
          isExpired={isExpired}
        />

        {/* 5. Location */}
        <View style={styles.sectionPad}>
          <LocationCard />
        </View>

        {/* 6. Safety Network - horizontal contact row */}
        <SafetyNetworkRow />
        {/* Safety Guidelines Card */}
        <TouchableOpacity
          style={[styles.safetyCard, { backgroundColor: colors.white, borderColor: colors.border }]}
          onPress={handleOpenSafetyGuidelines}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Read safety tips and real-time updates"
        >
          <View style={styles.safetyCardContent}>
            <View style={styles.safetyIconContainer}>
              <Ionicons name="newspaper" size={24} color="#EF4444" />
            </View>
            <View style={styles.safetyTextContainer}>
              <Text style={[styles.safetyTitle, { color: colors.text.primary }]}>Stay Safe, Stay Informed</Text>
              <Text style={[styles.safetySubtitle, { color: colors.text.secondary }]}>Read safety tips and real-time updates</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.text.secondary} />
          </View>
        </TouchableOpacity>

      </ScrollView>

      {/* Full-Screen Safe Check-In Modal */}
      <SafeCheckInModal
        visible={checkInModalVisible}
        onClose={closeCheckInModal}
        onStartCheckIn={handleStartCheckIn}
        initialSession={checkInPrefill ? null : initialSession}
        prefill={checkInPrefill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 40,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 10,
    marginTop: 8,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 16,
    shadowColor: '#111A35',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 1,
  },
  topRowLeft: { flex: 55 },
  topRowRight: { flex: 45, borderLeftWidth: 1, paddingLeft: 18 },
  sectionPad: {
    marginHorizontal: 16,
    marginBottom: 6,
  },
  safetyCard: {
    marginHorizontal: 16,
    marginBottom: 6,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
  },
  safetyCardContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  safetyIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  safetyTextContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  safetyTitle: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 4,
  },
  safetySubtitle: {
    fontSize: 12,
  },
});