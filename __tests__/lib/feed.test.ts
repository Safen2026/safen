/**
 * Tests for requestAreaNews in feed.ts. supabase is mocked; no network.
 */
const mockInvoke = jest.fn();
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

import {
  REQUEST_TIMEOUT_MS,
  RESUME_REFRESH_MIN_MS,
  requestAreaNews,
  shouldRefreshOnResume,
  type AreaRef,
} from '../../src/lib/feed';

const NONE = { inserted: 0, alerts: [] };
const AREA: AreaRef = { stateCode: 'LA', lgaCode: 'LA-ikeja', lat: 6.6, lng: 3.35 };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('requestAreaNews', () => {
  it('sends only state and lga codes', async () => {
    mockInvoke.mockResolvedValue({ data: { inserted: 0 }, error: null });
    await requestAreaNews(AREA);
    expect(mockInvoke).toHaveBeenCalledWith('fetch-area-news', {
      body: { stateCode: 'LA', lgaCode: 'LA-ikeja' },
    });
  });

  it('returns inserted count', async () => {
    mockInvoke.mockResolvedValue({ data: { inserted: 3 }, error: null });
    await expect(requestAreaNews(AREA)).resolves.toEqual({ inserted: 3, alerts: [] });
  });

  it('returns parsed alerts', async () => {
    mockInvoke.mockResolvedValue({
      data: {
        inserted: 2,
        alerts: [
          { id: 'a', headline: 'H', severity: 'critical' },
          { id: 'b', headline: 'bad', severity: 'info' },
        ],
      },
      error: null,
    });
    await expect(requestAreaNews(AREA)).resolves.toEqual({
      inserted: 2,
      alerts: [{ id: 'a', headline: 'H', severity: 'critical' }],
    });
  });

  it('returns 0 on error', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: new Error('boom') });
    await expect(requestAreaNews(AREA)).resolves.toEqual(NONE);
  });

  it('returns 0 when invoke rejects', async () => {
    mockInvoke.mockRejectedValue(new Error('network'));
    await expect(requestAreaNews(AREA)).resolves.toEqual(NONE);
  });

  it('returns 0 on malformed payload', async () => {
    mockInvoke.mockResolvedValue({ data: { inserted: 'many' }, error: null });
    await expect(requestAreaNews(AREA)).resolves.toEqual(NONE);
  });

  it('returns 0 after timeout', async () => {
    jest.useFakeTimers();
    mockInvoke.mockReturnValue(new Promise(() => {}));
    const p = requestAreaNews(AREA);
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await expect(p).resolves.toEqual(NONE);
  });

  it('clears the timeout timer once invoke settles', async () => {
    jest.useFakeTimers();
    mockInvoke.mockResolvedValue({ data: { inserted: 2 }, error: null });
    await expect(requestAreaNews(AREA)).resolves.toEqual({ inserted: 2, alerts: [] });
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('shouldRefreshOnResume', () => {
  const T = 1_000_000;

  it('refreshes when nothing has been fetched yet', () => {
    expect(shouldRefreshOnResume(null, T)).toBe(true);
  });

  it('skips when the last refresh started under 60 s ago', () => {
    expect(RESUME_REFRESH_MIN_MS).toBe(60_000);
    expect(shouldRefreshOnResume(T - 59_999, T)).toBe(false);
  });

  it('refreshes once 60 s have passed', () => {
    expect(shouldRefreshOnResume(T - 60_000, T)).toBe(true);
  });
});
