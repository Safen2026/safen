jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn() }));

import { showToast } from '../../src/utils/toast';
import { markSeen, resetSeenForTests } from '../../src/lib/newsAlerts';
import { router } from 'expo-router';
import {
  foregroundBehaviour,
  handleNewsPushTap,
  newsAlertFromPush,
  resetHandledTapsForTests,
} from '../../src/lib/newsPush';

beforeEach(() => {
  jest.clearAllMocks();
  resetSeenForTests();
  resetHandledTapsForTests();
});

describe('foregroundBehaviour', () => {
  it('non-news push keeps the OS banner', () => {
    expect(foregroundBehaviour({ type: 'sos' }, 'SOS')).toEqual({ showOsBanner: true });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('foreground news push becomes an in-app banner', () => {
    const r = foregroundBehaviour({ type: 'news_alert', newsId: 'n1' }, 'Flood warning');
    expect(r).toEqual({ showOsBanner: false });
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Flood warning' }));
  });

  it('foreground news push for an already-seen story is silent', () => {
    markSeen('n1');
    const r = foregroundBehaviour({ type: 'news_alert', newsId: 'n1' }, 'Flood warning');
    expect(showToast).not.toHaveBeenCalled();
    expect(r).toEqual({ showOsBanner: false });
  });
});

describe('newsAlertFromPush', () => {
  it('malformed news data is ignored', () => {
    expect(newsAlertFromPush({ type: 'news_alert' }, 'x')).toBeNull();
    expect(newsAlertFromPush(null, 'x')).toBeNull();
    expect(newsAlertFromPush({ type: 'sos', newsId: 'n1' }, 'x')).toBeNull();
  });

  it('builds a warning alert from a valid push', () => {
    expect(newsAlertFromPush({ type: 'news_alert', newsId: 'n1' }, null)).toEqual({
      id: 'n1',
      headline: 'New safety alert near you',
      severity: 'warning',
    });
  });

  it('falls back to the default headline for an empty title', () => {
    expect(newsAlertFromPush({ type: 'news_alert', newsId: 'n1' }, '')?.headline).toBe(
      'New safety alert near you',
    );
    expect(newsAlertFromPush({ type: 'news_alert', newsId: 'n1' }, 'Real title')?.headline).toBe(
      'Real title',
    );
  });
});

describe('handleNewsPushTap', () => {
  const news = { type: 'news_alert', newsId: 'n1' };

  it('marks the story seen and opens the feed', () => {
    handleNewsPushTap(news, 'req-1');
    expect(router.navigate).toHaveBeenCalledWith('/feed');
    expect(markSeen('n1')).toBe(false);
  });

  it('ignores non-news pushes', () => {
    handleNewsPushTap({ type: 'sos' }, 'req-2');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('handles a repeated identifier once', () => {
    handleNewsPushTap(news, 'req-1');
    handleNewsPushTap(news, 'req-1');
    expect(router.navigate).toHaveBeenCalledTimes(1);
  });

  it('handles distinct identifiers separately', () => {
    handleNewsPushTap(news, 'req-1');
    handleNewsPushTap(news, 'req-2');
    expect(router.navigate).toHaveBeenCalledTimes(2);
  });
});
