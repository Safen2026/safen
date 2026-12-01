import React, { useCallback, Component, ErrorInfo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import { useSafetyFeed } from '../../hooks/useSafetyFeed';
import { FeedEmptyState } from './FeedEmptyState';
import { timeAgo } from '../../utils/dateUtils';
import { openCoordinateInMaps, openSafeHttpUrl } from '../../utils/location';
import { Shadows } from '../../constants/Theme';
import type { FeedRow, FeedSeverity } from '../../lib/feed';

const SEVERITY_COLOR: Record<FeedSeverity, string> = {
  critical: '#EF4444',
  warning : '#F97316',
  caution : '#F59E0B',
  info    : '#3B82F6',
};

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

const CATEGORY_ICON: Record<string, IconName> = {
  armed_robbery  : 'pistol',
  kidnapping     : 'account-alert-outline',
  banditry       : 'shield-alert-outline',
  unrest_protest : 'bullhorn-outline',
  road_incident  : 'car-emergency',
  fire           : 'fire',
  security       : 'shield-outline',
  medical        : 'medical-bag',
  missing_person : 'account-search-outline',
  flood          : 'waves',
  cult_clash     : 'account-group-outline',
  police_activity: 'police-badge-outline',
  fraud_scam     : 'credit-card-off-outline',
  terrorism      : 'alert-octagon-outline',
  herder_farmer  : 'cow',
  other          : 'information-outline',
};

type FeedCardProps = {
  item: FeedRow;
  onPress: (item: FeedRow) => void;
};

const FeedCard = React.memo(({ item, onPress }: FeedCardProps) => {
  const { colors } = useTheme();
  const accent = SEVERITY_COLOR[item.severity] ?? SEVERITY_COLOR.info;
  const handlePress = useCallback(() => onPress(item), [item, onPress]);

  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={handlePress}
      style={[
        styles.card,
        {
          backgroundColor: colors.white,
          borderColor    : colors.border,
          borderLeftColor: accent,
        },
      ]}
      accessibilityLabel={`${item.headline}: ${item.summary}`}
      accessibilityRole="button"
    >
      <MaterialCommunityIcons
        name={CATEGORY_ICON[item.category] ?? 'information-outline'}
        size={22}
        color={accent}
        style={styles.icon}
      />
      <View style={styles.content}>
        <Text style={[styles.alertTitle, { color: colors.text.primary }]}>
          {item.headline}
        </Text>
        <Text style={[styles.alertDesc, { color: colors.text.secondary }]}>
          {item.summary}
        </Text>
        {item.advice ? (
          <Text style={[styles.advice, { color: accent }]}>{item.advice}</Text>
        ) : null}
        <View style={styles.metaRow}>
          <Text
            style={[
              styles.badge,
              { color: colors.text.secondary, borderColor: colors.border },
            ]}
          >
            {item.source_label}
          </Text>
          <Text style={[styles.alertTime, { color: colors.text.secondary }]}>
            {timeAgo(item.occurred_at)}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
});
FeedCard.displayName = 'FeedCard';

class ErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('FeedScreen Crash:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: '#fff' }}>
          <Text style={{ color: 'red', fontSize: 18, fontWeight: 'bold', marginBottom: 10 }}>
            Feed Screen Crashed
          </Text>
          <Text style={{ color: '#333', textAlign: 'center' }}>
            {this.state.error?.message || 'Unknown Error'}
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

interface SafetyFeedContentProps {
  showBackButton?: boolean;
}

const keyExtractor = (item: FeedRow) => `${item.kind}-${item.id}`;

function SafetyFeedContent({ showBackButton = false }: SafetyFeedContentProps) {
  const { colors } = useTheme();
  const router = useRouter();
  const { items, loading, refreshing, isNationalOnly, refresh, loadMore } = useSafetyFeed(20);

  const handleBack = useCallback(() => {
    router.back();
  }, [router]);

  const handleRefresh = useCallback(() => {
    void refresh();
  }, [refresh]);

  const handleOpen = useCallback((row: FeedRow) => {
    if (row.deep_link) {
      void openSafeHttpUrl(row.deep_link);
    } else if (row.lat != null && row.lng != null) {
      void openCoordinateInMaps(row.lat, row.lng, row.headline);
    }
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: FeedRow }) => <FeedCard item={item} onPress={handleOpen} />,
    [handleOpen],
  );

  const renderEmpty = useCallback(() => {
    if (loading) {
      return <ActivityIndicator style={styles.loader} color={colors.text.secondary} />;
    }
    return <FeedEmptyState nationalOnly={isNationalOnly} />;
  }, [loading, isNationalOnly, colors.text.secondary]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.header,
          !showBackButton && styles.tabHeader,
          { backgroundColor: colors.white, borderBottomColor: colors.border },
        ]}
      >
        {showBackButton ? (
          <TouchableOpacity onPress={handleBack} accessibilityLabel="Go back" accessibilityRole="button" style={styles.backBtn}>
            <MaterialCommunityIcons name="chevron-left" size={28} color={colors.text.primary} />
          </TouchableOpacity>
        ) : null}
        <Text
          style={[
            styles.headerTitle,
            !showBackButton && styles.tabHeaderTitle,
            { color: colors.text.primary },
          ]}
          accessibilityRole="header"
        >
          {isNationalOnly ? 'Security Updates' : 'Recent in Your Area'}
        </Text>
        {showBackButton ? <View style={styles.spacer} /> : null}
      </View>

      <FlatList
        data={items}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        ListEmptyComponent={renderEmpty}
        contentContainerStyle={styles.scrollContent}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        initialNumToRender={10}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      />
    </View>
  );
}

/**
 * Reusable area safety & security updates feed.
 * Rendered directly in Tab 2 (`updates.tsx`) and on `/feed` for backwards compatibility.
 */
export function SafetyFeedView({ showBackButton = false }: SafetyFeedContentProps) {
  return (
    <ErrorBoundary>
      <SafetyFeedContent showBackButton={showBackButton} />
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 50, // Hardcoded top padding to avoid SafeAreaInsets crash
    paddingBottom: 16,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  tabHeader: {
    justifyContent: 'flex-start',
    paddingHorizontal: 20,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  tabHeaderTitle: {
    fontSize: 24,
    fontWeight: '800',
  },
  spacer: {
    width: 36,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  loader: {
    marginVertical: 40,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 12,
    borderWidth: 1,
    borderLeftWidth: 4,
    padding: 14,
    marginBottom: 12,
    gap: 12,
    ...Shadows.sm,
  },
  icon: {
    marginTop: 2,
  },
  content: {
    flex: 1,
  },
  alertTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  alertDesc: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 8,
  },
  advice: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badge: {
    fontSize: 11,
    fontWeight: '600',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  alertTime: {
    fontSize: 12,
  },
});
