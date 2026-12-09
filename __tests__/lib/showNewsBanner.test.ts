jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));
jest.mock('../../src/utils/toast', () => ({ showToast: jest.fn() }));

import { router } from 'expo-router';
import { showToast } from '../../src/utils/toast';
import { resetSeenForTests, type NewsAlert } from '../../src/lib/newsAlerts';
import { openFeed, showNewsBanner } from '../../src/lib/showNewsBanner';

const a = (id: string, headline = `Headline ${id}`): NewsAlert => ({ id, headline, severity: 'warning' });

beforeEach(() => {
  jest.clearAllMocks();
  resetSeenForTests();
});

describe('showNewsBanner', () => {
  it('shows once per story', () => {
    const open = jest.fn();
    expect(showNewsBanner([a('1')], open)).toBe(true);
    expect(showNewsBanner([a('1')], open)).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith({
      title: 'Headline 1',
      icon: 'warning',
      duration: 6000,
      onPress: open,
    });
  });

  it('only unseen alerts count toward the summary', () => {
    showNewsBanner([a('1')], jest.fn());
    (showToast as jest.Mock).mockClear();
    expect(showNewsBanner([a('2', 'Newest'), a('1'), a('3')], jest.fn())).toBe(true);
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '2 new safety alerts near you', subtitle: 'Newest' }),
    );
  });

  it('empty list shows nothing', () => {
    expect(showNewsBanner([], jest.fn())).toBe(false);
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('openFeed', () => {
  it('pushes the feed route', () => {
    openFeed();
    expect(router.navigate).toHaveBeenCalledWith('/feed');
  });
});
