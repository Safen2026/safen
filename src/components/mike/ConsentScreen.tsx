import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import type { ThemeColors } from '../../constants/Theme';
import { ASSISTANT_NAME } from '../../constants/mike';
import MikeRobot from './MikeRobot';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** Stored per user once they accept. */
export const consentKey = (userId: string) => `mike_consent_v1_${userId}`;

// The approved wording, split so each point leads with its first sentence.
const POINTS: { icon: IconName; lead: string; rest: string }[] = [
  {
    icon: 'sparkles',
    lead: `${ASSISTANT_NAME} is an AI assistant and can be wrong.`,
    rest: 'In danger, use SOS or call 112.',
  },
  {
    icon: 'globe-outline',
    lead: 'Your messages are processed by an AI company outside Nigeria to create replies.',
    rest: 'It normally deletes them within 30 days.',
  },
  {
    icon: 'lock-closed',
    lead: 'An encrypted copy stays on this phone for 30 days.',
    rest: `You can view or delete it in Profile → ${ASSISTANT_NAME} records. If you lose this phone or uninstall Safen, it's gone.`,
  },
];

interface ConsentScreenProps {
  onAccept: () => void;
  onDecline: () => void;
}

export default function ConsentScreen({ onAccept, onDecline }: ConsentScreenProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);

  return (
    <View style={styles.wrap}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.banner}>
          <MikeRobot size={100} />
          <Text style={styles.heading} accessibilityRole="header">{`Before you chat with ${ASSISTANT_NAME}`}</Text>
        </View>
        <View style={styles.card}>
          {POINTS.map((p) => (
            <View key={p.lead} style={styles.point}>
              <View style={styles.icon}>
                <Ionicons name={p.icon} size={22} color={colors.status.safeText} />
              </View>
              <View style={styles.pointText}>
                <Text style={styles.lead}>{p.lead}</Text>
                <Text style={styles.rest}>{p.rest}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
      <View style={styles.buttons}>
        <TouchableOpacity style={styles.accept} onPress={onAccept} accessibilityRole="button" activeOpacity={0.85}>
          <Text style={styles.acceptText}>I understand, start</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.decline} onPress={onDecline} accessibilityRole="button">
          <Text style={styles.declineText}>Not now</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { flex: 1 },
    scroll: { padding: 16, paddingTop: 22, gap: 16 },
    banner: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 12,
      minHeight: 112,
      borderRadius: 18,
      backgroundColor: '#B9F5C9',
      overflow: 'hidden',
      paddingLeft: 6,
      paddingRight: 16,
    },
    heading: { flex: 1, alignSelf: 'center', fontSize: 23, lineHeight: 29, fontWeight: '700', color: '#111A35' },
    card: {
      backgroundColor: colors.white,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      paddingVertical: 18,
      paddingHorizontal: 16,
      gap: 20,
    },
    point: { flexDirection: 'row', gap: 14 },
    icon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      backgroundColor: colors.status.safeBackground,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pointText: { flex: 1 },
    lead: { fontSize: 16, lineHeight: 21, fontWeight: '700', color: colors.text.primary },
    rest: { marginTop: 2, fontSize: 15, lineHeight: 21, color: colors.text.secondary },
    buttons: { paddingHorizontal: 16, paddingBottom: 8, gap: 6 },
    accept: { minHeight: 52, borderRadius: 14, backgroundColor: '#107C41', alignItems: 'center', justifyContent: 'center' },
    acceptText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
    decline: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    declineText: { color: colors.text.primary, fontSize: 16, fontWeight: '500' },
  });
