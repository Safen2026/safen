import { router } from 'expo-router';
import { showToast } from '../utils/toast';
import { bannerContent, markSeen, type NewsAlert } from './newsAlerts';

/** Opens the feed screen. Imperative so it also works outside React. */
export const openFeed = () => router.navigate('/feed');

/**
 * Pops a tappable banner for alerts not shown before. Returns whether one was shown.
 */
export function showNewsBanner(alerts: NewsAlert[], open: () => void): boolean {
  const unseen = alerts.filter((a) => markSeen(a.id));
  const content = bannerContent(unseen);
  if (!content) return false;
  showToast({ ...content, icon: 'warning', duration: 6000, onPress: open });
  return true;
}
