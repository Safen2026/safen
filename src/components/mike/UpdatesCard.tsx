import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import type { ThemeColors } from '../../constants/Theme';
import type { UpdateItem, UpdatesResult } from '../../lib/mike';
import { timeAgo } from '../../utils/dateUtils';

export const NO_LOCAL_TEXT = "No recent reports for your area. That doesn't mean it's safe, so stay alert.";
const STALE_MS = 24 * 60 * 60 * 1000;

const isStale = (iso: string | null) => {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && Date.now() - t > STALE_MS;
};

interface UpdatesCardProps {
  updates: UpdatesResult;
  /** False when location permission is missing; then the card offers the permissions screen. */
  locationGranted?: boolean | null;
  onOpenPermissions?: () => void;
}

/** Safety updates drawn from the rows the server returned, never from the AI's words. */
export default function UpdatesCard({ updates, locationGranted, onOpenPermissions }: UpdatesCardProps) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);

  const renderItem = (item: UpdateItem) => (
    <View key={item.id} style={styles.item}>
      <Text style={styles.headline}>{item.headline}</Text>
      {item.summary !== '' && <Text style={styles.summary}>{item.summary}</Text>}
      <Text style={styles.meta}>
        {timeAgo(item.occurred_at)}
        {item.scope === 'state' ? ' · Across your state' : ''}
      </Text>
      <Text style={styles.source}>{item.source_label}</Text>
    </View>
  );

  const stale: string[] = [];
  if (updates.areaKnown && updates.newsAreaUpdatedAt && isStale(updates.newsAreaUpdatedAt)) {
    stale.push(`Your area was last updated ${timeAgo(updates.newsAreaUpdatedAt).toLowerCase()}.`);
  }
  if (updates.nearbySearched && updates.positionUpdatedAt && isStale(updates.positionUpdatedAt)) {
    stale.push(`Your location was last updated ${timeAgo(updates.positionUpdatedAt).toLowerCase()}.`);
  }

  return (
    <View style={styles.wrap}>
      {updates.areaKnown ? (
        <View style={styles.section} testID="updates-local">
          <View style={styles.sectionHead}>
            <Ionicons name="location" size={16} color={colors.text.primary} />
            <Text style={styles.sectionTitle} accessibilityRole="header">Near you</Text>
          </View>
          {stale.map((line) => (
            <Text key={line} style={styles.stale}>{line}</Text>
          ))}
          {updates.local.length > 0 ? updates.local.map(renderItem) : <Text style={styles.empty}>{NO_LOCAL_TEXT}</Text>}
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={styles.empty}>{"Your area isn't known yet, so only updates from across Nigeria are shown."}</Text>
          {locationGranted === false && onOpenPermissions && (
            <TouchableOpacity
              style={styles.permission}
              onPress={onOpenPermissions}
              accessibilityRole="button"
              accessibilityLabel="Turn on location"
            >
              <Text style={styles.permissionText}>Turn on location</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
      {updates.national.length > 0 && (
        <View style={styles.section} testID="updates-national">
          <View style={styles.sectionHead}>
            <Ionicons name="globe-outline" size={16} color={colors.text.primary} />
            <Text style={styles.sectionTitle} accessibilityRole="header">Across Nigeria</Text>
          </View>
          {updates.national.map(renderItem)}
        </View>
      )}
    </View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 12 },
    section: {
      backgroundColor: colors.white,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: 16,
      overflow: 'hidden',
    },
    sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 12 },
    sectionTitle: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.text.primary },
    stale: {
      paddingHorizontal: 14,
      paddingBottom: 10,
      fontSize: 13,
      lineHeight: 18,
      color: colors.status.warningText,
    },
    item: { paddingHorizontal: 14, paddingVertical: 13, borderTopWidth: 1, borderTopColor: colors.border },
    headline: { fontSize: 16, lineHeight: 21, fontWeight: '700', color: colors.text.primary },
    summary: { marginTop: 3, fontSize: 14, lineHeight: 19, color: colors.text.primary },
    meta: { marginTop: 3, fontSize: 14, lineHeight: 19, color: colors.text.secondary },
    source: {
      alignSelf: 'flex-start',
      marginTop: 7,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '500',
      borderRadius: 8,
      overflow: 'hidden',
      paddingHorizontal: 9,
      paddingVertical: 2,
      backgroundColor: colors.background,
      color: colors.text.primary,
    },
    empty: { padding: 14, fontSize: 15, lineHeight: 21, color: colors.text.primary },
    permission: {
      marginHorizontal: 14,
      marginBottom: 14,
      minHeight: 44,
      borderRadius: 12,
      backgroundColor: colors.status.safeBackground,
      alignItems: 'center',
      justifyContent: 'center',
    },
    permissionText: { fontSize: 15, fontWeight: '700', color: colors.status.safeText },
  });
