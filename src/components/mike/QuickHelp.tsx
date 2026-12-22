import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import type { ThemeColors } from '../../constants/Theme';
import type { GuidanceTopic } from '../../data/emergencyGuidance';
import GuidanceCard from './GuidanceCard';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TOPICS: { topic: GuidanceTopic; label: string; icon: IconName; tone: 'alert' | 'police' | 'warning' }[] = [
  { topic: 'kidnap_threat', label: 'Kidnap threat', icon: 'warning', tone: 'alert' },
  { topic: 'robbery', label: 'Robbery or break-in', icon: 'shield', tone: 'police' },
  { topic: 'accident', label: 'Accident', icon: 'car', tone: 'warning' },
  { topic: 'fire', label: 'Fire', icon: 'flame', tone: 'warning' },
];

/** The bundled emergency cards. They work offline and with the chat off. */
export default function QuickHelp() {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const [open, setOpen] = useState<GuidanceTopic | null>(null);

  const tone = (t: 'alert' | 'police' | 'warning') =>
    t === 'alert'
      ? { bg: colors.status.alertBackground, fg: colors.status.alertText }
      : t === 'police'
        ? { bg: colors.background, fg: colors.icon.police }
        : { bg: colors.status.warningBackground, fg: colors.status.warningText };

  return (
    <View style={styles.wrap} testID="mike-quick-help">
      <Text style={styles.title} accessibilityRole="header">{"What's happening?"}</Text>
      <View style={styles.grid}>
        {TOPICS.map(({ topic, label, icon, tone: t }) => {
          const c = tone(t);
          const selected = open === topic;
          return (
            <TouchableOpacity
              key={topic}
              style={[styles.tile, selected && { borderColor: colors.status.safeText, borderWidth: 2 }]}
              onPress={() => setOpen(selected ? null : topic)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ expanded: selected }}
            >
              <View style={[styles.tileIcon, { backgroundColor: c.bg }]}>
                <Ionicons name={icon} size={22} color={c.fg} />
              </View>
              <Text style={styles.tileText}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {open && <GuidanceCard topic={open} />}
    </View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 12 },
    title: { fontSize: 20, lineHeight: 26, fontWeight: '700', color: colors.text.primary },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    tile: {
      flexBasis: '47%',
      flexGrow: 1,
      minHeight: 110,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.white,
      padding: 14,
      justifyContent: 'space-between',
    },
    tileIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    tileText: { fontSize: 16, fontWeight: '700', color: colors.text.primary },
  });
