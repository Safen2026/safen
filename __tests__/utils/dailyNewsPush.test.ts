import {
  DEFAULT_CHANNEL_ID,
  SAFETY_UPDATES_CHANNEL_ID,
  formatDailyNewsNotification,
  pickBestDailyNewsItem,
  scoreNewsForUser,
  type DailyNewsCandidate,
  type DailyPushUser,
} from '../../supabase/functions/send-daily-news-push/rank';

const NOW_MS = Date.parse('2026-12-08T06:00:00.000Z'); // 7:00 AM WAT

function makeNews(overrides: Partial<DailyNewsCandidate> = {}): DailyNewsCandidate {
  return {
    id: 'news-1',
    headline: 'Heavy gridlock reported along Third Mainland Bridge inward Island',
    severity: 'warning',
    confidence: 0.9,
    state_code: 'LA',
    lga_code: 'LA-lagos-mainland',
    is_national: false,
    published_at: '2026-12-08T04:00:00.000Z',
    ...overrides,
  };
}

function makeUser(overrides: Partial<DailyPushUser> = {}): DailyPushUser {
  return {
    id: 'user-1',
    expo_push_token: 'ExponentPushToken[test123]',
    last_state_code: 'LA',
    last_lga_code: 'LA-eti-osa',
    ...overrides,
  };
}

describe('daily safety updates ranking & notification formatting', () => {
  it('ranks an item in the user’s exact LGA above another LGA in the same state', () => {
    const user = makeUser({ last_state_code: 'LA', last_lga_code: 'LA-eti-osa' });
    const otherLga = makeNews({ id: 'other-lga', lga_code: 'LA-ikeja', severity: 'warning' });
    const sameLga = makeNews({ id: 'same-lga', lga_code: 'LA-eti-osa', severity: 'caution' });

    expect(scoreNewsForUser(sameLga, user, NOW_MS)).toBeGreaterThan(
      scoreNewsForUser(otherLga, user, NOW_MS),
    );
    expect(pickBestDailyNewsItem([otherLga, sameLga], user, new Set(), NOW_MS)?.id).toBe(
      'same-lga',
    );
  });

  it('excludes news from unrelated states unless it is a warning/critical national item', () => {
    const user = makeUser({ last_state_code: 'LA', last_lga_code: 'LA-eti-osa' });
    const otherState = makeNews({ id: 'kano-item', state_code: 'KN', lga_code: 'KN-fagge', is_national: false });
    const lowNational = makeNews({ id: 'nat-info', state_code: null, lga_code: null, is_national: true, severity: 'info' });
    const warnNational = makeNews({ id: 'nat-warn', state_code: null, lga_code: null, is_national: true, severity: 'warning' });

    expect(scoreNewsForUser(otherState, user, NOW_MS)).toBe(0);
    expect(scoreNewsForUser(lowNational, user, NOW_MS)).toBe(0);
    expect(scoreNewsForUser(warnNational, user, NOW_MS)).toBeGreaterThan(0);
  });

  it('ignores stale news older than 30 hours', () => {
    const user = makeUser();
    const stale = makeNews({ published_at: '2026-12-06T12:00:00.000Z' });
    expect(scoreNewsForUser(stale, user, NOW_MS)).toBe(0);
    expect(pickBestDailyNewsItem([stale], user, new Set(), NOW_MS)).toBeNull();
  });

  it('skips news items already sent to the user', () => {
    const user = makeUser();
    const first = makeNews({ id: 'seen-item', lga_code: 'LA-eti-osa', severity: 'critical' });
    const second = makeNews({ id: 'fresh-item', lga_code: 'LA-ikeja', severity: 'warning' });

    const picked = pickBestDailyNewsItem([first, second], user, new Set(['seen-item']), NOW_MS);
    expect(picked?.id).toBe('fresh-item');
  });

  it('routes notification to safety_updates when channel is ready and falls back to default otherwise', () => {
    const readyUser = makeUser({ last_state_code: 'LA', last_lga_code: 'LA-eti-osa', updates_channel_ready: true });
    const legacyUser = makeUser({ last_state_code: 'LA', last_lga_code: 'LA-eti-osa', updates_channel_ready: false });
    const item = makeNews({ id: 'n1', lga_code: 'LA-eti-osa', headline: 'X'.repeat(200) });

    const payload = formatDailyNewsNotification(item, readyUser);
    expect(payload.channelId).toBe(SAFETY_UPDATES_CHANNEL_ID);
    expect(payload.priority).toBe('normal');
    expect(payload.ttl).toBe(12 * 60 * 60);
    expect(payload.title).toBe('Morning Update · Near You');
    expect((payload.body as string).length).toBeLessThanOrEqual(140);
    expect((payload.body as string).endsWith('...')).toBe(true);
    expect(payload.data).toEqual({
      type: 'safety_update',
      screen: 'updates',
      newsId: 'n1',
    });

    const legacyPayload = formatDailyNewsNotification(item, legacyUser);
    expect(legacyPayload.channelId).toBe(DEFAULT_CHANNEL_ID);
  });
});
