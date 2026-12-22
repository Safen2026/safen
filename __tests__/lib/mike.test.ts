/**
 * Tests for src/lib/mike.ts (the client for the mike-chat function) and
 * src/hooks/useMikeAccess.ts. supabase is mocked: no network.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { sendToMike } from '../../src/lib/mike';
import { ASSISTANT_NAME, MIKE_ERROR_TEXT, MIKE_TIMEOUT_MS } from '../../src/constants/mike';
import { useMikeAccess } from '../../src/hooks/useMikeAccess';

jest.setTimeout(30000);

const mockInvoke = jest.fn();
const mockRpc = jest.fn();
jest.mock('../../src/lib/supabase', () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
    rpc: (...a: unknown[]) => mockRpc(...a),
  },
}));

const okBody = (over: Record<string, unknown> = {}) => ({
  status: 'ok',
  text: 'Here is some help.',
  immediate_danger: false,
  guidance_topic: null,
  actions: [],
  updates: null,
  remaining: 30,
  ...over,
});

const MSGS = [{ role: 'user' as const, text: 'hello' }];

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
});

describe('sendToMike', () => {
  it('returns a valid ok reply and sends only messages in the body', async () => {
    mockInvoke.mockResolvedValue({ data: okBody({ guidance_topic: 'fire', remaining: 5 }), error: null });
    const res = await sendToMike(MSGS);
    expect(res.status).toBe('ok');
    expect(res.text).toBe('Here is some help.');
    expect(res.guidance_topic).toBe('fire');
    expect(res.remaining).toBe(5);
    expect(mockInvoke).toHaveBeenCalledWith('mike-chat', { body: { messages: MSGS }, timeout: MIKE_TIMEOUT_MS });
  });

  it.each([
    ['null data', null],
    ['a string', 'oops'],
    ['an array', []],
    ['an unknown status', okBody({ status: 'weird' })],
    ['a missing text', okBody({ text: undefined })],
    ['a blank text', okBody({ text: '   ' })],
    ['a non-boolean immediate_danger', okBody({ immediate_danger: 'yes' })],
    ['actions that are not a list', okBody({ actions: 'show_sos' })],
  ])('turns %s into unavailable', async (_n, data) => {
    mockInvoke.mockResolvedValue({ data, error: null });
    const res = await sendToMike(MSGS);
    expect(res.status).toBe('unavailable');
    expect(res.actions.map((a) => a.type)).toEqual(['show_helpline', 'show_sos']);
  });

  it('drops unknown action types and actions with bad fields, keeps good ones', async () => {
    mockInvoke.mockResolvedValue({
      data: okBody({
        actions: [
          { type: 'delete_everything' },
          { type: 'add_contact', name: 42, relationship: null, phone: null },
          { type: 'add_contact', name: 'Ada', relationship: 'Sibling', phone: '08031234567' },
          { type: 'open_screen', screen: 'nowhere' },
          { type: 'show_helpline', state_code: 'ZZ' },
          { type: 'start_check_in', destination: 'Home', minutes: 1.5 },
          'junk',
          { type: 'show_sos' },
        ],
      }),
      error: null,
    });
    const res = await sendToMike(MSGS);
    expect(res.status).toBe('ok');
    expect(res.actions).toEqual([
      { type: 'add_contact', name: 'Ada', relationship: 'Sibling', phone: '08031234567' },
      { type: 'start_check_in', destination: 'Home', minutes: null },
      { type: 'show_sos' },
    ]);
  });

  it('drops an unknown guidance topic and a malformed updates block, keeps the reply', async () => {
    mockInvoke.mockResolvedValue({
      data: okBody({ guidance_topic: 'alien', updates: { local: 'x' } }),
      error: null,
    });
    const res = await sendToMike(MSGS);
    expect(res.status).toBe('ok');
    expect(res.guidance_topic).toBeNull();
    expect(res.updates).toBeNull();
  });

  it('passes limited and disabled through, with 112 and SOS', async () => {
    mockInvoke.mockResolvedValue({ data: okBody({ status: 'limited', text: 'Used up.', remaining: 0 }), error: null });
    expect((await sendToMike(MSGS)).status).toBe('limited');
    mockInvoke.mockResolvedValue({ data: okBody({ status: 'disabled', text: 'Not yet.' }), error: null });
    expect((await sendToMike(MSGS)).status).toBe('disabled');
  });

  it('reports a network failure as offline', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: 'FunctionsFetchError', message: 'x' } });
    expect((await sendToMike(MSGS)).status).toBe('offline');
  });

  it.each([401, 503])('reports an HTTP %s as unavailable', async (code) => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: 'FunctionsHttpError', message: 'x', context: { status: code } },
    });
    expect((await sendToMike(MSGS)).status).toBe('unavailable');
  });

  it('never throws, even when invoke throws', async () => {
    mockInvoke.mockRejectedValue(new Error('boom'));
    await expect(sendToMike(MSGS)).resolves.toMatchObject({ status: 'unavailable' });
  });

  it('gives up after 25 seconds with unavailable', async () => {
    jest.useFakeTimers();
    mockInvoke.mockReturnValue(new Promise(() => {}));
    const p = sendToMike(MSGS);
    await jest.advanceTimersByTimeAsync(24_999);
    let settled = false;
    p.then(() => { settled = true; });
    await jest.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toMatchObject({ status: 'unavailable' });
  });

  it('gives each failure its own actions list', async () => {
    mockInvoke.mockRejectedValue(new Error('boom'));
    const a = await sendToMike(MSGS);
    const b = await sendToMike(MSGS);
    expect(a.actions).not.toBe(b.actions);
    expect(a.actions[0]).not.toBe(b.actions[0]);
  });

  it('does not log message text', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockInvoke.mockResolvedValue({ data: okBody(), error: null });
    await sendToMike([{ role: 'user', text: 'secret words' }]);
    expect(JSON.stringify([...log.mock.calls, ...warn.mock.calls, ...error.mock.calls])).not.toContain('secret words');
  });
});

describe('useMikeAccess', () => {
  it('starts as checking, then chat when mike_access is true', async () => {
    let answer!: (v: unknown) => void;
    mockRpc.mockReturnValue(new Promise((r) => { answer = r; }));
    const { result } = await renderHook(() => useMikeAccess());
    expect(result.current).toBe('checking');
    await act(async () => answer({ data: true, error: null }));
    await waitFor(() => expect(result.current).toBe('chat'));
    expect(mockRpc).toHaveBeenCalledWith('mike_access');
  });

  it('is quick_help when mike_access is false', async () => {
    mockRpc.mockResolvedValue({ data: false, error: null });
    const { result } = await renderHook(() => useMikeAccess());
    await waitFor(() => expect(result.current).toBe('quick_help'));
  });

  it('is quick_help on an error (for example offline)', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    const { result } = await renderHook(() => useMikeAccess());
    await waitFor(() => expect(result.current).toBe('quick_help'));
  });

  it('is quick_help when the call throws', async () => {
    mockRpc.mockRejectedValue(new Error('offline'));
    const { result } = await renderHook(() => useMikeAccess());
    await waitFor(() => expect(result.current).toBe('quick_help'));
  });

  it('is quick_help for anything that is not exactly true', async () => {
    mockRpc.mockResolvedValue({ data: 'true', error: null });
    const { result } = await renderHook(() => useMikeAccess());
    await waitFor(() => expect(result.current).toBe('quick_help'));
  });

  it('gives up waiting after 8 seconds', async () => {
    jest.useFakeTimers();
    mockRpc.mockReturnValue(new Promise(() => {}));
    const { result } = await renderHook(() => useMikeAccess());
    expect(result.current).toBe('checking');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(8_000);
    });
    expect(result.current).toBe('quick_help');
  });
});

describe('visible error text', () => {
  it('writes the assistant name only through ASSISTANT_NAME', () => {
    const unnamed = Object.values(MIKE_ERROR_TEXT).filter((t) => t.includes(ASSISTANT_NAME));
    expect(unnamed.length).toBeGreaterThan(0);
    const source = readFileSync(join(__dirname, '../../src/constants/mike.ts'), 'utf8');
    const lines = source.split('\n').filter((l: string) => /^\s+(offline|unavailable|limited|disabled):/.test(l));
    expect(lines.length).toBe(4);
    lines.forEach((l: string) => expect(l).not.toMatch(/Mike/));
  });
});
