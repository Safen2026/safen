import {
  buildWeeklyTipMessages,
  DEFAULT_CHANNEL_ID,
  getMonotonicWeekIndex,
  pickWeeklyTip,
  SAFETY_UPDATES_CHANNEL_ID,
  WEEKLY_SAFETY_TIPS,
} from '../../supabase/functions/send-weekly-tip/tips';

describe('weekly safety tip rotation & push formatting', () => {
  it('has 12 concise tips under 110 characters', () => {
    expect(WEEKLY_SAFETY_TIPS).toHaveLength(12);
    for (const tip of WEEKLY_SAFETY_TIPS) {
      expect(tip.title.length).toBeGreaterThan(0);
      expect(tip.body.length).toBeLessThanOrEqual(110);
    }
  });

  it('rotates through consecutive tips week by week across year boundaries', () => {
    const dec28 = new Date('2026-12-28T06:00:00Z'); // Monday
    const jan04 = new Date('2027-01-04T06:00:00Z'); // Next Monday

    expect(getMonotonicWeekIndex(jan04) - getMonotonicWeekIndex(dec28)).toBe(1);
    expect(pickWeeklyTip(dec28).id).not.toBe(pickWeeklyTip(jan04).id);
  });

  it('filters opted-out or invalid tokens and routes channels safely', () => {
    const tip = WEEKLY_SAFETY_TIPS[0];
    const { messages, recipientIds } = buildWeeklyTipMessages(
      [
        {
          id: 'u1',
          expo_push_token: 'ExponentPushToken[ready]',
          push_enabled: true,
          news_push_enabled: true,
          updates_channel_ready: true,
        },
        {
          id: 'u2',
          expo_push_token: 'ExponentPushToken[legacy]',
          push_enabled: true,
          news_push_enabled: true,
          updates_channel_ready: false,
        },
        {
          id: 'u3',
          expo_push_token: 'ExponentPushToken[muted]',
          push_enabled: true,
          news_push_enabled: false,
          updates_channel_ready: true,
        },
        {
          id: 'u4',
          expo_push_token: 'not-an-expo-token',
          push_enabled: true,
          news_push_enabled: true,
          updates_channel_ready: true,
        },
      ],
      tip,
    );

    expect(recipientIds).toEqual(['u1', 'u2']);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      channelId: SAFETY_UPDATES_CHANNEL_ID,
      priority: 'normal',
      data: { type: 'weekly_tip', tipId: tip.id, screen: tip.screen },
    });
    expect(messages[1]).toMatchObject({
      channelId: DEFAULT_CHANNEL_ID,
    });
  });
});
