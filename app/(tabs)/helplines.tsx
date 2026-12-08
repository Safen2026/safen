import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  FlatList,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../../src/context/ThemeContext';
import { Shadows, type ThemeColors } from '../../src/constants/Theme';
import { useHaptics } from '../../src/context/HapticsContext';
import { useSession } from '../../src/context/SessionContext';
import { supabase } from '../../src/lib/supabase';
import {
  NATIONAL_HELPLINES,
  POLICE_PRO_NUMBERS,
  type NationalHelpline,
  type PoliceProContact,
} from '../../src/data/policeNumbers';
import {
  dialEmergencyNumber,
  filterPoliceNumbers,
  findPoliceContactByStateCode,
  formatDisplayPhone,
} from '../../src/utils/emergencyDial';

export default function HelplinesScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { triggerHaptic } = useHaptics();
  const session = useSession();
  const styles = useMemo(() => getStyles(colors), [colors]);

  const [query, setQuery] = useState('');
  const [userStateCode, setUserStateCode] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const userId = session?.user?.id;
    if (!userId) return;

    supabase
      .from('profiles')
      .select('last_state_code')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (active && data?.last_state_code) {
          setUserStateCode(data.last_state_code);
        }
      });

    return () => {
      active = false;
    };
  }, [session?.user?.id]);

  const detectedContact = useMemo(
    () => findPoliceContactByStateCode(POLICE_PRO_NUMBERS, userStateCode),
    [userStateCode],
  );

  const filteredContacts = useMemo(
    () => filterPoliceNumbers(POLICE_PRO_NUMBERS, query),
    [query],
  );

  const handleCallPolice = useCallback(
    async (item: PoliceProContact) => {
      triggerHaptic();
      await dialEmergencyNumber(item.phone, `${item.state} Police PRO`);
    },
    [triggerHaptic],
  );

  const handleCallNational = useCallback(
    async (item: NationalHelpline) => {
      triggerHaptic();
      await dialEmergencyNumber(item.phone, item.title);
    },
    [triggerHaptic],
  );

  const handleClearSearch = useCallback(() => {
    setQuery('');
  }, []);

  const renderHeader = useMemo(() => {
    const isSearching = query.trim().length > 0;
    return (
      <View>
        {!isSearching && (
          <>
            {/* National Toll-Free 112 Card */}
            {NATIONAL_HELPLINES.map((item) => (
              <TouchableOpacity
                key={item.id}
                style={[styles.featuredCard, { borderLeftColor: colors.primary }]}
                onPress={() => handleCallNational(item)}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`Call ${item.title} ${item.phone}`}
              >
                <View style={[styles.badgeCircle, { backgroundColor: colors.status.alertBackground }]}>
                  <Ionicons name="warning" size={20} color={colors.primary} />
                </View>
                <View style={styles.featuredInfo}>
                  <Text style={styles.featuredTitle}>{item.title}</Text>
                  <Text style={styles.featuredSubtitle}>{item.subtitle}</Text>
                </View>
                <View style={[styles.callPill, { backgroundColor: colors.primary }]}>
                  <Ionicons name="call" size={14} color="#FFFFFF" />
                  <Text style={styles.callPillText}>Call {item.phone}</Text>
                </View>
              </TouchableOpacity>
            ))}

            {/* Auto-detected User State Card */}
            {detectedContact && (
              <TouchableOpacity
                style={[styles.featuredCard, { borderLeftColor: colors.status.safeText }]}
                onPress={() => handleCallPolice(detectedContact)}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`Call your state Police PRO for ${detectedContact.state}, ${formatDisplayPhone(detectedContact.phone)}`}
              >
                <View style={[styles.badgeCircle, { backgroundColor: colors.status.safeBackground }]}>
                  <MaterialCommunityIcons
                    name="police-badge-outline"
                    size={20}
                    color={colors.status.safeText}
                  />
                </View>
                <View style={styles.featuredInfo}>
                  <View style={styles.yourStatePill}>
                    <Text style={styles.yourStateText}>YOUR STATE</Text>
                  </View>
                  <Text style={styles.featuredTitle}>{detectedContact.state} Police PRO</Text>
                  <Text style={styles.featuredPhone}>
                    {formatDisplayPhone(detectedContact.phone)}
                  </Text>
                </View>
                <View style={[styles.callPill, { backgroundColor: colors.status.safeText }]}>
                  <Ionicons name="call" size={14} color="#FFFFFF" />
                  <Text style={styles.callPillText}>Call</Text>
                </View>
              </TouchableOpacity>
            )}
          </>
        )}

        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionLabel}>POLICE PRO BY STATE</Text>
          <Text style={styles.countLabel}>
            {filteredContacts.length} {filteredContacts.length === 1 ? 'state' : 'states'}
          </Text>
        </View>
      </View>
    );
  }, [
    query,
    styles,
    colors,
    detectedContact,
    filteredContacts.length,
    handleCallNational,
    handleCallPolice,
  ]);

  const renderItem = useCallback(
    ({ item }: { item: PoliceProContact }) => (
      <TouchableOpacity
        style={styles.rowCard}
        onPress={() => handleCallPolice(item)}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={`Call ${item.state} Police PRO, ${formatDisplayPhone(item.phone)}`}
      >
        <View style={styles.rowLeft}>
          <View style={[styles.policeIconBox, { backgroundColor: `${colors.icon.police}18` }]}>
            <MaterialCommunityIcons
              name="police-badge-outline"
              size={20}
              color={colors.icon.police}
            />
          </View>
          <View style={styles.rowTextWrap}>
            <Text style={styles.stateName}>{item.state}</Text>
            <Text style={styles.phoneText}>{formatDisplayPhone(item.phone)}</Text>
          </View>
        </View>

        <View style={styles.rowActions}>
          <View style={[styles.callChip, { backgroundColor: colors.icon.police }]}>
            <Ionicons name="call" size={13} color="#FFFFFF" />
            <Text style={styles.callChipText}>Call</Text>
          </View>
        </View>
      </TouchableOpacity>
    ),
    [styles, colors, handleCallPolice],
  );

  const renderEmpty = useCallback(
    () => (
      <View style={styles.emptyCard}>
        <Ionicons name="search-outline" size={32} color={colors.text.secondary} />
        <Text style={styles.emptyTitle}>No matching state found</Text>
        <Text style={styles.emptySubtitle}>
          Try typing a Nigerian state name like Lagos, Abuja, Rivers, or Kano.
        </Text>
        <TouchableOpacity
          style={styles.resetButton}
          onPress={handleClearSearch}
          accessibilityRole="button"
          accessibilityLabel="Clear search and show all states"
        >
          <Text style={styles.resetButtonText}>Show all states</Text>
        </TouchableOpacity>
      </View>
    ),
    [styles, colors.text.secondary, handleClearSearch],
  );

  const renderFooter = useCallback(
    () => (
      <Text style={styles.footerNote}>
        Force Public Relations Department (Nigeria Police Force) · Works offline
      </Text>
    ),
    [styles],
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Emergency Helplines</Text>
        <Text style={styles.subtitle}>Tap any Police PRO line to dial immediately</Text>

        <View style={styles.searchBar}>
          <Ionicons name="search" size={18} color={colors.text.secondary} />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search state (e.g. Lagos, Abuja, Rivers)..."
            placeholderTextColor={colors.text.secondary}
            returnKeyType="search"
            autoCorrect={false}
            clearButtonMode="never"
            accessibilityLabel="Search Police numbers by Nigerian state"
          />
          {query.length > 0 && (
            <TouchableOpacity
              onPress={handleClearSearch}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Clear state search"
            >
              <Ionicons name="close-circle" size={18} color={colors.text.secondary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <FlatList
        data={filteredContacts}
        keyExtractor={(item) => item.stateCode}
        renderItem={renderItem}
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={renderEmpty}
        ListFooterComponent={renderFooter}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        initialNumToRender={16}
        maxToRenderPerBatch={16}
      />
    </View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 12,
      backgroundColor: colors.background,
    },
    title: {
      fontSize: 26,
      fontWeight: '800',
      color: colors.text.primary,
    },
    subtitle: {
      marginTop: 4,
      fontSize: 13,
      color: colors.text.secondary,
    },
    searchBar: {
      marginTop: 14,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: colors.white,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 10,
      ...Shadows.sm,
    },
    searchInput: {
      flex: 1,
      fontSize: 15,
      color: colors.text.primary,
      paddingVertical: 0,
    },
    listContent: {
      paddingHorizontal: 20,
      paddingTop: 4,
    },
    featuredCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.white,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      borderLeftWidth: 4,
      padding: 14,
      marginBottom: 10,
      ...Shadows.sm,
    },
    badgeCircle: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    featuredInfo: {
      flex: 1,
    },
    yourStatePill: {
      alignSelf: 'flex-start',
      backgroundColor: colors.status.safeBackground,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      marginBottom: 4,
    },
    yourStateText: {
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.6,
      color: colors.status.safeText,
    },
    featuredTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text.primary,
    },
    featuredSubtitle: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 2,
    },
    featuredPhone: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.status.safeText,
      marginTop: 2,
    },
    callPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 20,
    },
    callPillText: {
      color: '#FFFFFF',
      fontSize: 12,
      fontWeight: '700',
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 8,
      marginBottom: 10,
      paddingHorizontal: 2,
    },
    sectionLabel: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.8,
      color: colors.text.secondary,
    },
    countLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    rowCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.white,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginBottom: 8,
      ...Shadows.sm,
    },
    rowLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      flex: 1,
    },
    policeIconBox: {
      width: 38,
      height: 38,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    rowTextWrap: {
      flex: 1,
    },
    stateName: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text.primary,
    },
    phoneText: {
      marginTop: 2,
      fontSize: 13,
      fontWeight: '600',
      color: colors.text.secondary,
    },
    rowActions: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 0,
    },
    callChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 18,
    },
    callChipText: {
      color: '#FFFFFF',
      fontSize: 12,
      fontWeight: '700',
    },
    emptyCard: {
      alignItems: 'center',
      backgroundColor: colors.white,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 28,
      marginTop: 8,
    },
    emptyTitle: {
      marginTop: 10,
      fontSize: 16,
      fontWeight: '700',
      color: colors.text.primary,
    },
    emptySubtitle: {
      marginTop: 6,
      fontSize: 13,
      color: colors.text.secondary,
      textAlign: 'center',
      lineHeight: 19,
    },
    resetButton: {
      marginTop: 14,
      backgroundColor: colors.status.safeBackground,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 18,
    },
    resetButtonText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.status.safeText,
    },
    footerNote: {
      marginTop: 10,
      marginBottom: 8,
      textAlign: 'center',
      fontSize: 11,
      color: colors.text.secondary,
    },
  });
