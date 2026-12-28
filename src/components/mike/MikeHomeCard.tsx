import React, { useCallback, useRef } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useMikeAccess } from '../../hooks/useMikeAccess';
import { ASSISTANT_NAME } from '../../constants/mike';
import MikeRobot from './MikeRobot';

export const MIKE_BUTTON_SIZE = 64;

/**
 * Mike's round button, floating at the bottom right of Home. While the chat is off, or
 * not known yet, it opens quick help: the Mike screen with no chat box.
 */
export default function MikeHomeCard() {
  const router = useRouter();
  const access = useMikeAccess();
  const chat = access === 'chat';
  // A fast double tap would push two Mike screens; one press per visit to Home.
  const opening = useRef(false);
  useFocusEffect(useCallback(() => { opening.current = false; }, []));
  const open = useCallback(() => {
    if (opening.current) return;
    opening.current = true;
    router.push('/mike');
  }, [router]);

  return (
    <TouchableOpacity
      testID="mike-button"
      style={styles.button}
      onPress={open}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel={
        chat
          ? `Chat with ${ASSISTANT_NAME}, your Safen AI assistant`
          : `Quick help from ${ASSISTANT_NAME}: safety steps, SOS and 112`
      }
    >
      <View style={styles.robot} pointerEvents="none">
        <MikeRobot size={MIKE_BUTTON_SIZE - 10} />
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    width: MIKE_BUTTON_SIZE,
    height: MIKE_BUTTON_SIZE,
    borderRadius: MIKE_BUTTON_SIZE / 2,
    borderWidth: 2,
    borderColor: '#4CCB78',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
    shadowColor: '#107C41',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 8,
  },
  robot: { width: MIKE_BUTTON_SIZE - 10, height: MIKE_BUTTON_SIZE - 10 },
});
