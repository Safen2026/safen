/**
 * The private record of chats with Mike: view, keep, export and delete.
 *
 * Contents are read only after the phone's screen lock succeeds, on every visit and again
 * after the app has been in the background. Leaving the foreground drops them from memory.
 * Deleting never needs the lock to be open, so a lost key cannot trap the user.
 * Nothing here logs message text.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, ScrollView, Share, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as LocalAuthentication from 'expo-local-authentication';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../src/context/ThemeContext';
import type { ThemeColors } from '../src/constants/Theme';
import { useSession } from '../src/context/SessionContext';
import { ASSISTANT_NAME } from '../src/constants/mike';
import { formatExport, formatLagosTime, mikeRecords, type MikeRecord } from '../src/lib/mikeRecord';
import { mikeSession } from '../src/lib/mikeSession';
import { useHaptics } from '../src/context/HapticsContext';
import { customAlert, customAlertRef } from '../src/utils/customAlert';
import { showToast } from '../src/utils/toast';

type Status = 'checking' | 'locked' | 'no_lock' | 'open';

const EXPORT_WARNING = "The exported copy isn't protected. Anyone who has it can read it.";

export default function MikeRecordsScreen() {
  const { colors } = useTheme();
  const styles = React.useMemo(() => getStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { triggerHaptic } = useHaptics();
  const userId = useSession()?.user?.id ?? null;

  const [status, setStatus] = useState<Status>('checking');
  const [records, setRecords] = useState<MikeRecord[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);

  // Each unlock attempt and each lock gets a new number; a result from an older one is dropped.
  const attempt = useRef(0);
  const authenticating = useRef(false); // an unlock is running (prompt or read)
  const prompting = useRef(false); // only while the system's prompt is on screen
  // Set only when the app really left the foreground; only then does coming back prompt again.
  const leftApp = useRef(false);
  const statusRef = useRef<Status>('checking');
  const setBoth = useCallback((s: Status) => {
    statusRef.current = s;
    setStatus(s);
  }, []);

  const clearContents = useCallback(() => {
    setRecords([]);
    setUnreadable([]);
    setExpanded(null);
  }, []);

  const lock = useCallback(() => {
    attempt.current += 1;
    authenticating.current = false; // an unlock still reading is dropped; a new one may start
    clearContents();
    customAlertRef.current?.hide(); // a dialog still open may hold a decrypted chat
    setBoth('locked');
  }, [clearContents, setBoth]);

  const unlock = useCallback(async () => {
    if (!userId || authenticating.current) return;
    const mine = ++attempt.current;
    leftApp.current = false;
    authenticating.current = true;
    clearContents();
    setBoth('checking');
    try {
      const level = await LocalAuthentication.getEnrolledLevelAsync();
      if (mine !== attempt.current) return;
      if (level === LocalAuthentication.SecurityLevel.NONE) {
        setBoth('no_lock'); // nothing is read; Delete all still works
        return;
      }
      prompting.current = true;
      let result;
      try {
        result = await LocalAuthentication.authenticateAsync({
          promptMessage: `Open your private ${ASSISTANT_NAME} records`,
          disableDeviceFallback: false, // the passcode works without biometrics
        });
      } finally {
        prompting.current = false;
      }
      if (mine !== attempt.current) return;
      if (!result.success) {
        setBoth('locked');
        return;
      }
      const found = await mikeRecords.list(userId);
      if (mine !== attempt.current) return; // locked or left while reading: drop it
      setRecords(found.records);
      setUnreadable(found.unreadable);
      setBoth('open');
    } catch {
      if (mine === attempt.current) setBoth('locked');
    } finally {
      if (mine === attempt.current) authenticating.current = false;
    }
  }, [userId, clearContents, setBoth]);

  useEffect(() => {
    void unlock();
    const sub = AppState.addEventListener('change', (next) => {
      // The system's own prompt can pause the app (iOS inactive, Android 10 and older background)
      // while it is open; that is not leaving the app.
      if (prompting.current) return;
      if (next !== 'active') {
        // 'inactive' (app switcher, a pulled-down shade) hides the chats but only 'background'
        // prompts again on return, so a cancelled prompt cannot loop.
        if (next === 'background') leftApp.current = true;
        lock();
      } else if (leftApp.current) {
        void unlock();
      }
    });
    return () => {
      attempt.current += 1; // anything still running when the screen closes is dropped
      sub.remove();
    };
  }, [unlock, lock]);

  const confirmDeleteAll = useCallback(() => {
    if (!userId) return;
    customAlert(
      'Delete all records?',
      `This permanently deletes every chat with ${ASSISTANT_NAME} saved on this phone, including ones you chose to keep.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete all',
          style: 'destructive',
          onPress: async () => {
            triggerHaptic();
            try {
              mikeSession.close(); // otherwise an open chat would save a new copy right after
              await mikeRecords.removeAll(userId);
              clearContents();
              if (statusRef.current === 'locked') setBoth('open'); // nothing is left to show
              showToast({ title: 'All saved chats deleted' });
            } catch {
              customAlert('Error', "Couldn't delete the records. Please try again.");
            }
          },
        },
      ],
    );
  }, [userId, clearContents, setBoth, triggerHaptic]);

  const confirmDeleteOne = useCallback(
    (id: string) => {
      if (!userId) return;
      customAlert('Delete this chat?', 'It will be permanently deleted from this phone.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            triggerHaptic();
            try {
              await mikeRecords.remove(userId, id);
              setRecords((rs) => rs.filter((r) => r.id !== id));
              setUnreadable((us) => us.filter((u) => u !== id));
            } catch {
              customAlert('Error', "Couldn't delete the chat. Please try again.");
            }
          },
        },
      ]);
    },
    [userId, triggerHaptic],
  );

  const toggleKeep = useCallback(
    async (id: string, kept: boolean) => {
      if (!userId) return;
      try {
        await mikeRecords.setKept(userId, id, kept);
        setRecords((rs) => rs.map((r) => (r.id === id ? { ...r, kept } : r)));
      } catch {
        customAlert('Error', "Couldn't change this chat. Please try again.");
      }
    },
    [userId],
  );

  const confirmExport = useCallback((r: MikeRecord) => {
    const opened = attempt.current;
    customAlert('Export this chat?', EXPORT_WARNING, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Export',
        onPress: async () => {
          // Locked or left since the dialog opened: share nothing.
          if (opened !== attempt.current || statusRef.current !== 'open') return;
          try {
            await Share.share({ message: formatExport(r) });
          } catch {
            // the share sheet closed or failed; nothing was saved or sent
          }
        },
      },
    ]);
  }, []);

  const nothingSaved = status === 'open' && records.length === 0 && unreadable.length === 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={22} color={colors.text.primary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} accessibilityRole="header">{`${ASSISTANT_NAME} records`}</Text>
        <View style={styles.iconBtn} />
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        <Text style={styles.note}>Deleted after 30 days unless you keep it.</Text>

        {status === 'checking' && <ActivityIndicator color={colors.text.secondary} style={styles.spinner} />}

        {status === 'locked' && (
          <View style={styles.center}>
            <Text style={styles.message}>{`Your ${ASSISTANT_NAME} records are locked.`}</Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={() => void unlock()} accessibilityRole="button" accessibilityLabel="Unlock">
              <Text style={styles.primaryText}>Unlock</Text>
            </TouchableOpacity>
          </View>
        )}

        {status === 'no_lock' && (
          <View style={styles.center}>
            <Text style={styles.message}>Set a screen lock on your phone to view these</Text>
          </View>
        )}

        {status === 'open' && unreadable.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{`${unreadable.length} ${unreadable.length === 1 ? 'chat' : 'chats'} can't be opened`}</Text>
            {unreadable.map((id) => (
              <TouchableOpacity
                key={id}
                style={styles.dangerBtn}
                onPress={() => confirmDeleteOne(id)}
                accessibilityRole="button"
                accessibilityLabel={unreadable.length === 1 ? "Delete chat that can't be opened" : `Delete chat ${id} that can't be opened`}
              >
                <Text style={styles.dangerText}>Delete</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {nothingSaved && <Text style={styles.message}>No saved chats.</Text>}

        {status === 'open' &&
          records.map((r) => (
            <View key={r.id} style={styles.card}>
              <Text style={styles.cardTitle}>{formatLagosTime(r.startedAt)}</Text>
              <Text style={styles.cardSub}>{`${r.items.length} ${r.items.length === 1 ? 'message' : 'messages'}`}</Text>
              <View style={styles.keepRow}>
                <Text style={styles.keepLabel}>Keep</Text>
                <Switch
                  value={r.kept}
                  onValueChange={(v) => void toggleKeep(r.id, v)}
                  trackColor={{ true: colors.icon.activeTab }}
                  accessibilityLabel="Keep this chat"
                />
              </View>
              {expanded === r.id &&
                r.items.map((i, n) => (
                  <Text key={n} style={styles.line}>{`${i.role === 'user' ? 'You' : ASSISTANT_NAME}: ${i.text}`}</Text>
                ))}
              <View style={styles.actions}>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => setExpanded(expanded === r.id ? null : r.id)}
                  accessibilityRole="button"
                  accessibilityLabel={expanded === r.id ? 'Hide chat' : 'View chat'}
                >
                  <Text style={styles.actionText}>{expanded === r.id ? 'Hide' : 'View'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.actionBtn} onPress={() => confirmExport(r)} accessibilityRole="button" accessibilityLabel="Export chat">
                  <Text style={styles.actionText}>Export</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.actionBtn} onPress={() => confirmDeleteOne(r.id)} accessibilityRole="button" accessibilityLabel="Delete chat">
                  <Text style={styles.dangerText}>Delete</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}

        {(status === 'no_lock' || status === 'locked' || (status === 'open' && !nothingSaved)) && (
          <TouchableOpacity style={styles.deleteAll} onPress={confirmDeleteAll} accessibilityRole="button" accessibilityLabel="Delete all">
            <Text style={styles.dangerText}>Delete all</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.text.primary },
    content: { padding: 20, gap: 14 },
    note: { fontSize: 13, color: colors.text.secondary },
    spinner: { marginTop: 24 },
    center: { alignItems: 'center', gap: 16, paddingVertical: 24 },
    message: { fontSize: 15, color: colors.text.primary, textAlign: 'center' },
    primaryBtn: { minHeight: 44, paddingHorizontal: 24, borderRadius: 12, backgroundColor: colors.icon.activeTab, alignItems: 'center', justifyContent: 'center' },
    primaryText: { color: colors.text.inverse, fontSize: 16, fontWeight: '600' },
    card: { backgroundColor: colors.white, borderRadius: 16, padding: 16, gap: 8, borderWidth: 1, borderColor: colors.border },
    cardTitle: { fontSize: 15, fontWeight: '600', color: colors.text.primary },
    cardSub: { fontSize: 13, color: colors.text.secondary },
    keepRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
    keepLabel: { fontSize: 15, color: colors.text.primary },
    line: { fontSize: 14, color: colors.text.primary, lineHeight: 20 },
    actions: { flexDirection: 'row', gap: 8 },
    actionBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
    actionText: { fontSize: 15, fontWeight: '600', color: colors.text.primary },
    dangerBtn: { minHeight: 44, justifyContent: 'center' },
    dangerText: { fontSize: 15, fontWeight: '600', color: colors.status.alertText },
    deleteAll: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  });
