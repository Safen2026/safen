import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useAlertContext } from '../../context/AlertContext';
import { SOSButton } from '../SOSButton';
import { COMMUNITY_RADIUS_KM, SCOPE_OPTIONS, type BroadcastScope } from '../../utils/broadcastScope';
import { dialEmergencyNumber } from '../../utils/emergencyDial';

/** Who an SOS reaches for each audience setting. Never promises more than the app does. */
export const SOS_AUDIENCE_TEXT: Record<BroadcastScope, string> = {
  both: `Alerts your contacts who joined Safen and accepted, and Safen users within about ${COMMUNITY_RADIUS_KM} km, with your location.`,
  contacts_only: 'Alerts your contacts who joined Safen and accepted, with your location.',
};

interface SOSSheetProps {
  onClose: () => void;
}

/**
 * The existing SOS swipe in a sheet drawn inside Mike's screen. It is a plain view over
 * the chat, so it can never sit on top of the active SOS screen that a swipe opens.
 * The swipe triggers SOS the same way Home does, with the user's current audience.
 */
export default function SOSSheet({ onClose }: SOSSheetProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { broadcastScope, activeAlert } = useAlertContext();

  // Once SOS is on, the active SOS screen takes over.
  useEffect(() => {
    if (activeAlert) onClose();
  }, [activeAlert, onClose]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        style={styles.scrim}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close SOS sheet"
        importantForAccessibility="no-hide-descendants"
        accessible={false}
      />
      <View
        style={[styles.sheet, { backgroundColor: colors.white, paddingBottom: 24 + insets.bottom }]}
        accessibilityViewIsModal
        accessibilityLabel="Send SOS"
      >
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={[styles.title, { color: colors.text.primary }]} accessibilityRole="header">
              Send SOS
            </Text>
            <Text style={[styles.body, { color: colors.text.secondary }]}>{SOS_AUDIENCE_TEXT[broadcastScope]}</Text>
            <Text style={[styles.audience, { color: colors.text.secondary }]}>
              {`Audience: ${SCOPE_OPTIONS[broadcastScope].badge}`}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.close, { backgroundColor: colors.background }]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close SOS"
          >
            <Ionicons name="close" size={22} color={colors.text.primary} />
          </TouchableOpacity>
        </View>

        <SOSButton showAudience={false} />

        <TouchableOpacity
          style={[styles.call, { backgroundColor: colors.status.alertBackground }]}
          onPress={() => dialEmergencyNumber('112', 'Emergency services')}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Call 112"
        >
          <Ionicons name="call" size={18} color={colors.status.alertText} />
          <Text style={[styles.callText, { color: colors.status.alertText }]}>Call 112</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15,18,28,0.62)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 22,
    gap: 12,
  },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16 },
  headerText: { flex: 1 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  body: { marginTop: 4, fontSize: 15, lineHeight: 21 },
  audience: { marginTop: 4, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  call: {
    marginHorizontal: 16,
    minHeight: 52,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  callText: { fontSize: 17, fontWeight: '700' },
});
