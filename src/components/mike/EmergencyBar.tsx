import React, { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import { dialEmergencyNumber } from '../../utils/emergencyDial';

export const SAFETY_BAR_ANNOUNCEMENT = 'SOS and Call 112 are now at the top of the screen.';

interface EmergencyBarProps {
  onOpenSos: () => void;
}

/**
 * SOS and Call 112 under the chat header. Announced once when it appears, with
 * announceForAccessibility (iOS and Android); no live region, which would repeat it.
 */
export default function EmergencyBar({ onOpenSos }: EmergencyBarProps) {
  const { colors } = useTheme();

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(SAFETY_BAR_ANNOUNCEMENT);
  }, []);

  return (
    <View style={styles.row} testID="mike-safety-bar">
      <TouchableOpacity
        style={[styles.button, styles.sos]}
        onPress={onOpenSos}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="Open SOS"
        accessibilityHint="Opens the SOS swipe. Nothing is sent until you swipe."
      >
        <Text style={styles.sosText}>SOS</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.button, { backgroundColor: colors.status.alertBackground }]}
        onPress={() => dialEmergencyNumber('112', 'Emergency services')}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="Call 112"
      >
        <Ionicons name="call" size={18} color={colors.status.alertText} />
        <Text style={[styles.callText, { color: colors.status.alertText }]}>Call 112</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  button: {
    flex: 1,
    minHeight: 52,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  sos: { backgroundColor: '#C81E1E' },
  sosText: { color: '#FFFFFF', fontSize: 17, fontWeight: '900', letterSpacing: 1 },
  callText: { fontSize: 17, fontWeight: '700' },
});
