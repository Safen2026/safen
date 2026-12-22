import React, { useMemo } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import type { ThemeColors } from '../../constants/Theme';
import { ASSISTANT_NAME, MAX_USER_CHARS } from '../../constants/mike';

/** The counter appears this close to the limit. */
const COUNTER_FROM = 900;

interface ComposerProps {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  /** True while a reply is pending: the words can still be typed, not sent. */
  pending: boolean;
}

export default function Composer({ value, onChangeText, onSend, pending }: ComposerProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const disabled = pending || value.trim() === '';

  return (
    <View style={styles.bar}>
      <View style={styles.field}>
        <TextInput
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          placeholder="Type a message"
          placeholderTextColor={colors.text.secondary}
          maxLength={MAX_USER_CHARS}
          multiline
          accessibilityLabel={`Message to ${ASSISTANT_NAME}`}
        />
        {value.length >= COUNTER_FROM && (
          <Text style={styles.counter} accessibilityLiveRegion="polite">
            {`${value.length}/${MAX_USER_CHARS}`}
          </Text>
        )}
      </View>
      <TouchableOpacity
        style={[styles.send, disabled && styles.sendDisabled]}
        onPress={onSend}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Send"
        accessibilityState={{ disabled }}
      >
        <Ionicons name="send" size={20} color="#FFFFFF" />
      </TouchableOpacity>
    </View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 10,
      paddingTop: 10,
      paddingHorizontal: 12,
      backgroundColor: colors.white,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    field: { flex: 1 },
    input: {
      minHeight: 48,
      maxHeight: 140,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 24,
      paddingHorizontal: 18,
      paddingTop: 13,
      paddingBottom: 13,
      backgroundColor: colors.background,
      color: colors.text.primary,
      fontSize: 16,
    },
    counter: { alignSelf: 'flex-end', marginTop: 4, marginRight: 8, fontSize: 12, color: colors.status.warningText },
    send: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: '#107C41',
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendDisabled: { opacity: 0.45 },
  });
