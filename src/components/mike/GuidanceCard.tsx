import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import type { ThemeColors } from '../../constants/Theme';
import { dialEmergencyNumber } from '../../utils/emergencyDial';
import { getGuidance, type GuidanceTopic } from '../../data/emergencyGuidance';

interface GuidanceCardProps {
  topic: GuidanceTopic;
  /** Test hook. Defaults to __DEV__ inside getGuidance, so release builds show approved cards only. */
  allowDrafts?: boolean;
}

export const NO_CARD_TEXT = 'Call 112. If you can, swipe SOS to alert your contacts.';

export default function GuidanceCard({ topic, allowDrafts }: GuidanceCardProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const card = getGuidance(topic, allowDrafts);

  const callButton = (
    <TouchableOpacity
      style={styles.callButton}
      onPress={() => dialEmergencyNumber('112', 'Emergency services')}
      accessibilityRole="button"
      accessibilityLabel="Call 112"
      activeOpacity={0.8}
    >
      <Ionicons name="call" size={18} color="#FFFFFF" />
      <Text style={styles.callText}>Call 112</Text>
    </TouchableOpacity>
  );

  if (!card) {
    return (
      <View style={styles.container}>
        <Text style={styles.fallback}>{NO_CARD_TEXT}</Text>
        {callButton}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {card.status === 'draft' && <Text style={styles.draft}>Draft, not approved</Text>}
      <Text style={styles.title} accessibilityRole="header">{card.title}</Text>
      {card.steps.map((step, i) => (
        <View key={step} style={styles.stepRow}>
          <View style={styles.badge}><Text style={styles.badgeText}>{i + 1}</Text></View>
          <Text style={styles.stepText}>{step}</Text>
        </View>
      ))}
      {card.avoid.length > 0 && (
        <View style={styles.avoidBox}>
          <Text style={styles.avoidTitle}>Do not</Text>
          {card.avoid.map((item) => (
            <Text key={item} style={styles.avoidText}>{`\u2022 ${item}`}</Text>
          ))}
        </View>
      )}
      {callButton}
    </View>
  );
}

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  container: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 12,
  },
  draft: {
    alignSelf: 'flex-start',
    backgroundColor: colors.status.warningBackground,
    color: colors.status.warningText,
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.text.primary },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  badge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  stepText: { flex: 1, fontSize: 16, lineHeight: 22, color: colors.text.primary },
  avoidBox: {
    backgroundColor: colors.status.alertBackground,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  avoidTitle: { fontSize: 15, fontWeight: '700', color: colors.status.alertText },
  avoidText: { fontSize: 15, lineHeight: 21, color: colors.status.alertText },
  fallback: { fontSize: 16, lineHeight: 22, color: colors.text.primary },
  callButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: colors.primary,
  },
  callText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
