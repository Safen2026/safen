import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTheme } from '../../context/ThemeContext';
import type { ThemeColors } from '../../constants/Theme';
import type { MikeAction } from '../../lib/mike';
import { describeAction, helplineFor, runAction } from '../../lib/mikeActions';
import { dialEmergencyNumber } from '../../utils/emergencyDial';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const ICONS: Record<MikeAction['type'], IconName> = {
  add_contact: 'person-add',
  start_check_in: 'time',
  share_trip: 'navigate',
  draft_report: 'document-text',
  show_helpline: 'call',
  open_screen: 'open',
  show_sos: 'alert-circle',
};

interface ActionCardProps {
  action: MikeAction;
  onOpenSos: () => void;
}

/** One suggestion from Mike. Nothing happens until its button is pressed. */
export default function ActionCard({ action, onOpenSos }: ActionCardProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const router = useRouter();
  const text = describeAction(action);
  const police = action.type === 'show_helpline' ? helplineFor(action.state_code) : null;
  const urgent = action.type === 'show_sos' || (action.type === 'show_helpline' && !police);

  const buttonLabel = police
    ? `Call ${police.state} police public relations`
    : action.type === 'show_helpline'
      ? 'Call 112'
      : `${text.button}: ${text.title}`;

  return (
    <View style={styles.card}>
      <View style={styles.headRow}>
        <View style={[styles.icon, urgent && { backgroundColor: colors.status.alertBackground }]}>
          <Ionicons name={ICONS[action.type]} size={22} color={urgent ? colors.status.alertText : colors.status.safeText} />
        </View>
        <View style={styles.headText}>
          <Text style={styles.title}>{text.title}</Text>
          {text.detail !== '' && <Text style={styles.detail}>{text.detail}</Text>}
        </View>
      </View>
      <TouchableOpacity
        style={[styles.button, urgent && { backgroundColor: '#C81E1E' }]}
        onPress={() => void runAction(action, router, { openSos: onOpenSos })}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={buttonLabel}
      >
        <Text style={styles.buttonText}>{text.button}</Text>
      </TouchableOpacity>
      {police && (
        <TouchableOpacity
          style={[styles.button, styles.secondary]}
          onPress={() => void dialEmergencyNumber('112', 'Emergency services')}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Call 112"
        >
          <Text style={[styles.buttonText, { color: colors.status.alertText }]}>Call 112</Text>
        </TouchableOpacity>
      )}
      {text.note && <Text style={styles.note}>{text.note}</Text>}
    </View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.white,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 14,
      gap: 12,
    },
    headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    icon: {
      width: 44,
      height: 44,
      borderRadius: 12,
      backgroundColor: colors.status.safeBackground,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headText: { flex: 1 },
    title: { fontSize: 16, lineHeight: 21, fontWeight: '700', color: colors.text.primary },
    detail: { fontSize: 14, lineHeight: 19, color: colors.text.secondary },
    button: {
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: '#107C41',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    secondary: { backgroundColor: colors.status.alertBackground },
    buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
    note: { fontSize: 13, lineHeight: 18, color: colors.text.secondary },
  });
