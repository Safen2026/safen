import React, { useCallback, useRef } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useMikeAccess } from '../../hooks/useMikeAccess';
import { ASSISTANT_NAME } from '../../constants/mike';
import MikeRobot from './MikeRobot';

/**
 * The green robot banner on Home, under SOS. While the chat is off, or not known yet,
 * it reads "Quick help" and the screen it opens has no chat box.
 */
export default function MikeHomeCard() {
  const router = useRouter();
  const access = useMikeAccess();
  const chat = access === 'chat';
  const cta = chat ? `Chat with ${ASSISTANT_NAME}` : 'Quick help';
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
      style={styles.card}
      onPress={open}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel={
        chat
          ? `Chat with ${ASSISTANT_NAME}, your Safen AI assistant`
          : `Quick help from ${ASSISTANT_NAME}: safety steps, SOS and 112`
      }
    >
      <View style={styles.robot}>
        <MikeRobot size={128} />
      </View>
      <View style={styles.text}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{ASSISTANT_NAME}</Text>
          <Text style={styles.badge}>AI</Text>
        </View>
        <Text style={styles.line1}>Your SAFEN AI assistant.</Text>
        <Text style={styles.line2}>Get help or safety tips.</Text>
        <View style={styles.cta}>
          <Text style={styles.ctaText}>{cta}</Text>
          <Ionicons name="chevron-forward" size={15} color="#FFFFFF" />
        </View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    height: 130,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 8,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#4CCB78',
    backgroundColor: '#A6F0BC',
    overflow: 'hidden',
    flexDirection: 'row',
    shadowColor: '#107C41',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.24,
    shadowRadius: 20,
    elevation: 6,
  },
  robot: { width: 132, justifyContent: 'flex-end', paddingLeft: 4 },
  text: { flex: 1, paddingTop: 10, paddingRight: 12, paddingBottom: 9 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 24, lineHeight: 28, fontWeight: '900', color: '#111A35' },
  badge: {
    backgroundColor: '#148A46',
    color: '#FFFFFF',
    borderRadius: 6,
    overflow: 'hidden',
    paddingHorizontal: 5,
    paddingVertical: 2,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
  },
  line1: { marginTop: 3, fontSize: 14, lineHeight: 18, fontWeight: '700', color: '#111A35' },
  line2: { fontSize: 13, lineHeight: 17, color: '#25324A' },
  cta: {
    marginTop: 'auto',
    alignSelf: 'flex-start',
    minHeight: 32,
    borderRadius: 16,
    backgroundColor: '#0B6B35',
    paddingLeft: 14,
    paddingRight: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  ctaText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
});
