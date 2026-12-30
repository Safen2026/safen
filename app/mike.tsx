/**
 * Mike's screen: the chat, quick help and the first-use notice. It is a plain stack route
 * above the tabs, so it mounts afresh on every visit and the access check runs each time.
 *
 * SOS and 112 show under the header whenever Mike cannot help (quick help, checking,
 * any failure) and from the first danger reply until the chat closes. X and Android back
 * end the chat; opening a form from a suggestion does not.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../src/context/ThemeContext';
import { useSession } from '../src/context/SessionContext';
import { useMike } from '../src/hooks/useMike';
import { useMikeAccess } from '../src/hooks/useMikeAccess';
import { mikeSession, type MikeItem, type SessionState } from '../src/lib/mikeSession';
import type { MikeAction } from '../src/lib/mike';
import { ASSISTANT_LABEL, ASSISTANT_NAME, MIKE_ERROR_TEXT } from '../src/constants/mike';
import { PERMISSIONS_FROM_MIKE } from '../src/lib/mikeActions';
import { resolveAreaFromCoords, syncPresenceLocation, syncProfileArea } from '../src/utils/areaResolver';
import MikeRobot from '../src/components/mike/MikeRobot';
import EmergencyBar from '../src/components/mike/EmergencyBar';
import SOSSheet from '../src/components/mike/SOSSheet';
import MessageBubble from '../src/components/mike/MessageBubble';
import ActionCard from '../src/components/mike/ActionCard';
import UpdatesCard from '../src/components/mike/UpdatesCard';
import QuickHelp from '../src/components/mike/QuickHelp';
import ConsentScreen, { consentKey } from '../src/components/mike/ConsentScreen';
import Composer from '../src/components/mike/Composer';
import GuidanceCard from '../src/components/mike/GuidanceCard';

type Mode = 'checking' | 'consent' | 'quick_help' | 'chat';

const GREETING = `Hi, I'm ${ASSISTANT_NAME}. What do you need?`;
const SLOW_CHECK_MS = 2000;

/**
 * Refreshes the saved area and position if location is already allowed. Never asks for
 * permission. Returns whether permission is granted.
 */
async function refreshArea(userId: string): Promise<boolean> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') return false;
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: 60000 }).catch(() => null)) ??
      (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null));
    if (pos) {
      const { latitude, longitude } = pos.coords;
      void syncPresenceLocation(latitude, longitude);
      const area = await resolveAreaFromCoords(latitude, longitude);
      if (area.stateCode) await syncProfileArea(userId, area.stateCode, area.lgaCode);
    }
    return true;
  } catch {
    return false;
  }
}

/** SOS and the 112 card are in the bar when it shows, so they are not repeated in the chat. */
const visibleActions = (actions: MikeAction[], barShown: boolean) =>
  barShown
    ? actions.filter((a) => a.type !== 'show_sos' && !(a.type === 'show_helpline' && a.state_code === null))
    : actions;

export default function MikeScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const userId = useSession()?.user?.id ?? null;
  const access = useMikeAccess();
  const chat = useMike();
  const [consent, setConsent] = useState<'loading' | 'yes' | 'no'>('loading');
  const [declined, setDeclined] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const [locationGranted, setLocationGranted] = useState<boolean | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  // Android draws this app edge to edge, so the system no longer shrinks the screen for the
  // keyboard. Tracking it also stops Android leaving a gap under the message box once it closes.
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const subs = [
      Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true)),
      Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    AsyncStorage.getItem(consentKey(userId))
      .then((v) => live && setConsent(v ? 'yes' : 'no'))
      .catch(() => live && setConsent('no'));
    void refreshArea(userId).then((granted) => live && setLocationGranted(granted));
    return () => {
      live = false;
    };
  }, [userId]);

  let view: Mode;
  if (!userId || access === 'quick_help' || declined) view = 'quick_help';
  else if (access === 'checking' || consent === 'loading') view = 'checking';
  else if (consent === 'no') view = 'consent';
  else view = 'chat';

  // A check still running after 2 s shows SOS and 112, and they then stay until the chat
  // closes. A quick check into a normal chat never shows them.
  const [slowCheck, setSlowCheck] = useState(false);
  const checking = view === 'checking';
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setSlowCheck(true), SLOW_CHECK_MS);
    return () => clearTimeout(timer);
  }, [checking]);

  // X and Android back end the chat for good; any other close (5 minutes in the background)
  // while this screen is up starts a fresh chat, so the screen never goes dead.
  const endingRef = useRef(false);
  const hadChatRef = useRef(false);
  const hasChat = !!chat && chat.userId === userId;
  useEffect(() => {
    if (view !== 'chat' || !userId || endingRef.current) return;
    if (hasChat) {
      hadChatRef.current = true;
      return;
    }
    if (hadChatRef.current) setSlowCheck(false); // the old chat is gone, and its bar with it
    mikeSession.open(userId);
  }, [view, userId, hasChat]);

  // The chat state belongs to this person; anything else is not shown.
  const session: SessionState | null = view === 'chat' && hasChat ? chat : null;
  const showSafety = view === 'quick_help' || slowCheck || !!session?.showSafety;

  const endChat = useCallback(() => {
    endingRef.current = true;
    mikeSession.close();
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  }, [router]);

  const closeSos = useCallback(() => setSosOpen(false), []);
  const openSos = useCallback(() => setSosOpen(true), []);

  const sosOpenRef = useRef(sosOpen);
  sosOpenRef.current = sosOpen;
  // Only while Mike is the screen on top: under a pushed screen, back belongs to that screen.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (sosOpenRef.current) setSosOpen(false);
        else endChat();
        return true;
      });
      return () => sub.remove();
    }, [endChat]),
  );

  const accept = useCallback(async () => {
    if (!userId) return;
    try {
      await AsyncStorage.setItem(consentKey(userId), new Date().toISOString());
    } catch {
      // Not saved: the notice shows again next time, the chat still opens now.
    }
    setConsent('yes');
  }, [userId]);

  const renderItem = (item: MikeItem) => {
    if (item.role === 'user') return <MessageBubble key={item.id} role="user" text={item.text} />;
    const reply = item.reply;
    return (
      <View key={item.id} style={styles.reply}>
        <MessageBubble role="mike" text={item.text} />
        {reply?.guidance_topic && <GuidanceCard topic={reply.guidance_topic} />}
        {reply?.updates && (
          <UpdatesCard
            updates={reply.updates}
            locationGranted={locationGranted}
            onOpenPermissions={() => router.push(PERMISSIONS_FROM_MIKE)}
          />
        )}
        {reply &&
          visibleActions(reply.actions, showSafety).map((action, i) => (
            <ActionCard key={`${item.id}-a${i}`} action={action} onOpenSos={openSos} />
          ))}
      </View>
    );
  };

  const error = session?.error ?? null;
  const canRetry = (error === 'offline' || error === 'unavailable') && session?.items.at(-1)?.role === 'user';
  const canType = !!session && error !== 'limited' && error !== 'disabled';

  let body: React.ReactNode;
  if (view === 'checking') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={colors.status.safeText} />
        <Text style={[styles.muted, { color: colors.text.secondary }]}>Getting ready…</Text>
      </View>
    );
  } else if (view === 'consent') {
    body = <ConsentScreen onAccept={accept} onDecline={() => setDeclined(true)} />;
  } else if (view === 'quick_help') {
    body = (
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.notice, { color: colors.text.secondary }]}>
          {declined
            ? 'Quick help, SOS and 112 work without the chat.'
            : `Chat with ${ASSISTANT_NAME} isn't available right now. SOS, 112 and quick help still work.`}
        </Text>
        <QuickHelp />
        {declined && (
          <TouchableOpacity
            style={[styles.secondaryButton, { borderColor: colors.border }]}
            onPress={() => setDeclined(false)}
            accessibilityRole="button"
          >
            <Text style={[styles.secondaryText, { color: colors.text.primary }]}>{`Chat with ${ASSISTANT_NAME}`}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    );
  } else {
    body = (
      <>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.content}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
          onLayout={() => scrollRef.current?.scrollToEnd({ animated: true })}
          keyboardShouldPersistTaps="handled"
        >
          <MessageBubble role="mike" text={GREETING} announce={false} />
          {session?.items.map(renderItem)}
          {session?.pending && (
            <View style={styles.typing} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={colors.status.safeText} />
              <Text style={[styles.muted, { color: colors.text.secondary }]}>{`${ASSISTANT_NAME} is replying…`}</Text>
            </View>
          )}
          {error && (
            <View style={styles.reply}>
              <View
                style={[styles.errorBox, { backgroundColor: colors.status.warningBackground }]}
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
              >
                <Ionicons name="cloud-offline" size={20} color={colors.status.warningText} />
                <Text style={[styles.errorText, { color: colors.status.warningText }]}>{MIKE_ERROR_TEXT[error]}</Text>
              </View>
              {canRetry && (
                <TouchableOpacity
                  style={styles.retry}
                  onPress={() => void mikeSession.retry()}
                  accessibilityRole="button"
                  accessibilityHint="Sends your saved message again"
                >
                  <Text style={styles.retryText}>Try again</Text>
                </TouchableOpacity>
              )}
              <QuickHelp />
            </View>
          )}
        </ScrollView>
        {canType && session && (
          <View style={{ paddingBottom: keyboardOpen ? 12 : Math.max(insets.bottom, 12), backgroundColor: colors.white }}>
            <Composer
              value={session.draft}
              onChangeText={(t) => mikeSession.setDraft(t)}
              onSend={() => void mikeSession.send(session.draft)}
              pending={session.pending}
            />
          </View>
        )}
      </>
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* While the SOS sheet is open, the chat behind it is hidden from Android screen readers. */}
      <View
        style={styles.flex}
        testID="mike-content"
        importantForAccessibility={sosOpen ? 'no-hide-descendants' : 'auto'}
      >
      <View style={[styles.header, { paddingTop: insets.top + 8, backgroundColor: colors.white, borderBottomColor: colors.border }]}>
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={styles.closeButton}
            onPress={endChat}
            accessibilityRole="button"
            accessibilityLabel="Close chat"
          >
            <Ionicons name="close" size={26} color={colors.text.primary} />
          </TouchableOpacity>
          <View style={styles.avatar}>
            <MikeRobot size={38} calm={showSafety} />
          </View>
          <View style={styles.headerText}>
            <Text style={[styles.name, { color: colors.text.primary }]} accessibilityRole="header">
              {ASSISTANT_NAME}
            </Text>
            <Text style={[styles.label, { color: colors.text.secondary }]}>{ASSISTANT_LABEL}</Text>
          </View>
        </View>
        {showSafety && <EmergencyBar onOpenSos={openSos} />}
      </View>
      <KeyboardAvoidingView
        testID="mike-keyboard-area"
        style={styles.flex}
        behavior="padding"
        enabled={Platform.OS === 'ios' || keyboardOpen}
      >
        {body}
      </KeyboardAvoidingView>
      </View>
      {sosOpen && <SOSSheet onClose={closeSos} />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  closeButton: { width: 44, height: 44, marginLeft: -8, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#C6F4D3',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: { flex: 1 },
  name: { fontSize: 18, lineHeight: 22, fontWeight: '700' },
  label: { fontSize: 13, lineHeight: 17 },
  content: { padding: 16, gap: 14 },
  reply: { gap: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  muted: { fontSize: 14 },
  notice: { fontSize: 15, lineHeight: 21 },
  typing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  errorBox: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, padding: 13 },
  errorText: { flex: 1, fontSize: 15, lineHeight: 21 },
  retry: { minHeight: 48, borderRadius: 12, backgroundColor: '#107C41', alignItems: 'center', justifyContent: 'center' },
  retryText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  secondaryButton: { minHeight: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { fontSize: 16, fontWeight: '700' },
});
