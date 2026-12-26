/**
 * Pure weekly safety tip selection & Expo message-building helpers.
 * Zero runtime imports so both Deno Edge Functions and Jest unit tests share it.
 */

export const DEFAULT_CHANNEL_ID = 'default';
export const SAFETY_UPDATES_CHANNEL_ID = 'safety_updates';
export const WEEKLY_TIP_TTL_SECONDS = 24 * 60 * 60;

export type TipTargetScreen =
  | 'home'
  | 'contacts'
  | 'medical-profile'
  | 'report'
  | 'updates'
  | 'helplines';

export interface WeeklySafetyTip {
  id: string;
  title: string;
  body: string;
  screen: TipTargetScreen;
}

export interface WeeklyTipRecipient {
  id: string;
  expo_push_token: string | null;
  push_enabled?: boolean | null;
  news_push_enabled?: boolean | null;
  updates_channel_ready?: boolean | null;
}

export const WEEKLY_SAFETY_TIPS: readonly WeeklySafetyTip[] = [
  {
    id: 'trusted-contacts',
    title: 'Monday Safety Check',
    body: 'New week, stay ready — make sure at least 2 trusted contacts are active in your SAFEN network.',
    screen: 'contacts',
  },
  {
    id: 'share-live-trip',
    title: 'Commuting This Week?',
    body: 'Use Share Live Trip on late rides or unfamiliar routes so trusted contacts can follow along.',
    screen: 'contacts',
  },
  {
    id: 'safe-check-in',
    title: 'Heading Out Late?',
    body: 'Start a Safe Check-In timer before you leave — contacts get alerted if you miss check-in.',
    screen: 'home',
  },
  {
    id: 'ice-card',
    title: 'Update Your ICE Card',
    body: 'Keep your blood type, allergies, and medical notes updated so responders can act faster.',
    screen: 'medical-profile',
  },
  {
    id: 'transport-awareness',
    title: 'Weekly Safety Tip',
    body: 'Stay alert at quiet stops and verify plate numbers before boarding. Keep SAFEN one swipe away.',
    screen: 'home',
  },
  {
    id: 'one-swipe-sos',
    title: 'SAFEN Readiness',
    body: 'In an emergency, one swipe sends your live location to your trusted circle — even on weak network.',
    screen: 'home',
  },
  {
    id: 'community-report',
    title: 'Look Out for Others',
    body: 'Spotted a hazard, roadblock, or incident? Post a quick report to warn people nearby.',
    screen: 'report',
  },
  {
    id: 'battery-location',
    title: 'Monday Safety Tip',
    body: 'Keep your phone charged above 20% and location enabled when traveling so alerts stay accurate.',
    screen: 'home',
  },
  {
    id: 'local-updates',
    title: 'Know Before You Go',
    body: 'Check SAFEN Updates for verified local safety alerts along your route before heading out.',
    screen: 'updates',
  },
  {
    id: 'helplines',
    title: 'Quick Help Access',
    body: 'Need 112 or state police contacts fast? Open SAFEN Helplines for one-tap emergency numbers.',
    screen: 'helplines',
  },
  {
    id: 'evening-routine',
    title: 'Stay Connected',
    body: 'Let someone you trust know when you leave and arrive — or automate it with Safe Check-In.',
    screen: 'home',
  },
  {
    id: 'safe-week-ahead',
    title: 'Safe Week Ahead',
    body: 'Wherever this week takes you, SAFEN is ready in the background whenever you need help.',
    screen: 'home',
  },
];

/**
 * Computes a monotonic week index (weeks since Unix epoch Monday 1970-01-05 UTC)
 * so the 12-tip rotation never repeats prematurely at year boundaries.
 */
export function getMonotonicWeekIndex(date: Date = new Date()): number {
  const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;
  // 1970-01-05T00:00:00Z was the first Monday after Unix epoch
  const FIRST_MONDAY_UTC_MS = 4 * 24 * 60 * 60 * 1000;
  const diff = date.getTime() - FIRST_MONDAY_UTC_MS;
  return Math.max(0, Math.floor(diff / MS_PER_WEEK));
}

/**
 * Deterministically picks this Monday's tip from the 12-week pool.
 */
export function pickWeeklyTip(date: Date = new Date()): WeeklySafetyTip {
  const index = getMonotonicWeekIndex(date) % WEEKLY_SAFETY_TIPS.length;
  return WEEKLY_SAFETY_TIPS[index];
}

/**
 * Builds Expo push payloads for eligible opted-in recipients without exposing PII.
 */
export function buildWeeklyTipMessages(
  recipients: readonly WeeklyTipRecipient[],
  tip: WeeklySafetyTip,
): { messages: Record<string, unknown>[]; recipientIds: string[] } {
  const messages: Record<string, unknown>[] = [];
  const recipientIds: string[] = [];

  for (const user of recipients) {
    if (user.push_enabled === false || user.news_push_enabled === false) continue;
    if (!user.expo_push_token?.startsWith('ExponentPushToken')) continue;

    recipientIds.push(user.id);
    messages.push({
      to: user.expo_push_token,
      sound: 'default',
      title: tip.title,
      body: tip.body,
      priority: 'normal',
      ttl: WEEKLY_TIP_TTL_SECONDS,
      channelId: user.updates_channel_ready ? SAFETY_UPDATES_CHANNEL_ID : DEFAULT_CHANNEL_ID,
      data: {
        type: 'weekly_tip',
        tipId: tip.id,
        screen: tip.screen,
      },
    });
  }

  return { messages, recipientIds };
}
