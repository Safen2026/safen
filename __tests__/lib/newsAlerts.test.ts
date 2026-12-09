import {
  bannerContent,
  markSeen,
  parseAlerts,
  resetSeenForTests,
  type NewsAlert,
} from '../../src/lib/newsAlerts';

beforeEach(() => resetSeenForTests());

describe('parseAlerts', () => {
  it('drops malformed and info entries', () => {
    const data = [
      { id: 'a', headline: 'H1', severity: 'critical' },
      { id: 'b', headline: 'H2', severity: 'warning', extra: 1 },
      { id: 'c', headline: 'H3', severity: 'info' },
      { id: 'd', headline: 'H4', severity: 'caution' },
      { id: 1, headline: 'H5', severity: 'critical' },
      { id: 'e', severity: 'critical' },
      { id: '', headline: 'H6', severity: 'critical' },
      null,
      'x',
    ];
    expect(parseAlerts(data)).toEqual([
      { id: 'a', headline: 'H1', severity: 'critical' },
      { id: 'b', headline: 'H2', severity: 'warning' },
    ]);
  });

  it('returns [] for a non-array', () => {
    expect(parseAlerts(undefined)).toEqual([]);
    expect(parseAlerts({})).toEqual([]);
  });
});

describe('markSeen', () => {
  it('returns false the second time', () => {
    expect(markSeen('x')).toBe(true);
    expect(markSeen('x')).toBe(false);
  });

  it('keeps at most 200 ids, forgetting the oldest', () => {
    for (let i = 0; i < 201; i++) markSeen(`id-${i}`);
    expect(markSeen('id-0')).toBe(true);
    expect(markSeen('id-200')).toBe(false);
  });
});

describe('bannerContent', () => {
  const a = (id: string): NewsAlert => ({ id, headline: `Headline ${id}`, severity: 'critical' });

  it('is null for an empty list', () => {
    expect(bannerContent([])).toBeNull();
  });

  it('single alert banner is the headline', () => {
    expect(bannerContent([a('1')])).toEqual({ title: 'Headline 1' });
  });

  it('several alerts collapse into one summary', () => {
    expect(bannerContent([a('1'), a('2'), a('3')])).toEqual({
      title: '3 new safety alerts near you',
      subtitle: 'Headline 1',
    });
  });
});
