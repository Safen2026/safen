import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import { ASSISTANT_NAME } from '../../constants/mike';

interface MessageBubbleProps {
  role: 'user' | 'mike';
  text: string;
  /** Mike's replies are read out when they arrive; the greeting is not. */
  announce?: boolean;
}

export default function MessageBubble({ role, text, announce = true }: MessageBubbleProps) {
  const { colors, isDark } = useTheme();
  const mine = role === 'user';
  return (
    <View
      style={[
        styles.bubble,
        mine
          ? [styles.user, { backgroundColor: isDark ? '#2A3350' : '#111A35' }]
          : [styles.mike, { backgroundColor: colors.white, borderColor: colors.border }],
      ]}
      accessible
      accessibilityLabel={mine ? `You: ${text}` : `${ASSISTANT_NAME}: ${text}`}
      accessibilityLiveRegion={!mine && announce ? 'polite' : 'none'}
    >
      <Text style={[styles.text, { color: mine ? '#FFFFFF' : colors.text.primary }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '85%', paddingHorizontal: 15, paddingVertical: 11 },
  user: { alignSelf: 'flex-end', borderRadius: 18, borderBottomRightRadius: 4 },
  mike: { alignSelf: 'flex-start', borderRadius: 18, borderBottomLeftRadius: 4, borderWidth: 1 },
  text: { fontSize: 16, lineHeight: 23 },
});
