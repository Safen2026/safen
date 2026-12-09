jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn() }));

import { showToast } from '../../src/utils/toast';
import { markSeen, resetSeenForTests } from '../../src/lib/newsAlerts';
import { foregroundBehaviour, newsAlertFromPush } from '../../src/lib/newsPush';

beforeEach(() => {
  jest.clearAllMocks();
  resetSeenForTests();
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
      headline: '',
      severity: 'warning',
    });
  });
});
