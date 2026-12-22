import { customAlert } from '../utils/customAlert';
import React, { useState, useMemo, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { Shadows } from '../constants/Theme';
import type { ThemeColors } from '../constants/Theme';
import { QuickActionModal, ActionConfig } from './QuickActionModal';
import { showToast } from '../utils/toast';
import { useAlertContext } from '../context/AlertContext';
import type { AlertType } from '../hooks/useAlert';
import { useTheme } from '../context/ThemeContext';

export type ActionType = 'medical' | 'police' | 'fire';

export const QuickActions = React.memo(() => {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  
  const [selectedAction, setSelectedAction] = useState<ActionType | null>(null);
  const [description, setDescription] = useState('');
  const { loading, triggerAlert } = useAlertContext();

  const ACTION_CONFIG = useMemo<Record<ActionType, ActionConfig & { cardBg: string }>>(() => ({
    medical: {
      label  : 'Medical',
      color  : colors.icon.medical,
      cardBg : colors.icon.medical + '1A',
      icon   : (size: number, color: string) => <MaterialCommunityIcons name="medical-bag" size={size} color={color} />,
      message: 'Alert your emergency contacts about a medical situation.',
      detail : 'Your contacts will receive your location and a medical alert.',
      placeholder: 'e.g. "Chest pain, need ambulance" (optional)',
    },
    police: {
      label  : 'Security',
      color  : colors.icon.police,
      cardBg : colors.icon.police + '1A',
      icon   : (size: number, color: string) => <MaterialCommunityIcons name="shield-check-outline" size={size} color={color} />,
      message: 'Alert your emergency contacts about a security situation.',
      detail : 'Your contacts will receive your location and a security alert.',
      placeholder: 'e.g. "Suspicious person following me" (optional)',
    },
    fire: {
      label  : 'Fire',
      color  : colors.icon.fire,
      cardBg : colors.icon.fire + '1A',
      icon   : (size: number, color: string) => <MaterialIcons name="local-fire-department" size={size} color={color} />,
      message: 'Alert your emergency contacts about a fire situation.',
      detail : 'Your contacts will receive your location and a fire alert.',
      placeholder: 'e.g. "Building fire, evacuation in progress" (optional)',
    },
  }), [colors]);

  const handleOpen = useCallback((type: ActionType) => {
    setDescription('');
    setSelectedAction(type);
  }, []);

  const handleClose = useCallback(() => {
    setSelectedAction(null);
    setDescription('');
  }, []);

  const handleConfirm = useCallback(async () => {
    if (!selectedAction) return;

    const actionToTrigger = selectedAction;
    const config = ACTION_CONFIG[actionToTrigger];

    const result = await triggerAlert(actionToTrigger as AlertType, description.trim() || undefined);

    handleClose();

    if (result === 'ok') {
      setTimeout(() => {
        showToast({
          title: `${config.label} Alert Sent`,
          subtitle: description.trim()
            ? `Notified: "${description.trim()}"`
            : `Your emergency contacts have been notified.`,
          icon: 'checkmark-circle',
        });
      }, 300);
    } else if (result === 'sms') {
      setTimeout(() => {
        showToast({
          title: 'SMS Opened (Offline)',
          subtitle: 'No internet. A pre-filled message was opened.',
          icon: 'chatbubble-ellipses',
        });
      }, 300);
    } else if (result === 'no_contacts') {
      customAlert(
        'No Contacts Available Offline',
        'You are offline and no emergency contacts were found in your local cache. Please open the Contacts tab at least once while online to enable offline SMS alerts.',
        [{ text: 'OK' }]
      );
    } else {
      customAlert('Could not send request', 'Please check your connection and try again.');
    }
  }, [selectedAction, ACTION_CONFIG, triggerAlert, description, handleClose]);

  return (
    <View style={styles.container}>
      <Text style={styles.sectionTitle} accessible={true} accessibilityRole="header">Quick Actions</Text>

      <View style={styles.row}>
        {(Object.keys(ACTION_CONFIG) as ActionType[]).map(type => {
          const config = ACTION_CONFIG[type];
          return (
            <TouchableOpacity
              key={type}
              style={[styles.actionCard, { backgroundColor: config.cardBg }]}
              onPress={() => handleOpen(type)}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={`${config.label} quick action`}
            >
              <View style={[styles.iconCircle, { backgroundColor: `${config.color}20` }]} aria-hidden={true}>
                {config.icon(24, config.color)}
              </View>
              <Text style={styles.actionText}>{config.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <QuickActionModal
        visible={selectedAction !== null}
        config={selectedAction ? ACTION_CONFIG[selectedAction] : null}
        description={description}
        setDescription={setDescription}
        onClose={handleClose}
        onConfirm={handleConfirm}
        loading={loading}
        colors={colors}
      />
    </View>
  );
});

QuickActions.displayName = 'QuickActions';

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  // No card behind the row: the heading and the three tiles sit on the page.
  container: {
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.text.primary,
    marginBottom: 8,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
  },
  actionCard: {
    flex: 1,
    backgroundColor: colors.white,
    borderRadius: 12,
    paddingVertical: 18,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 8,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text.primary,
  },
});