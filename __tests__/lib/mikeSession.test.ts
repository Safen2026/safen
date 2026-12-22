/**
 * Tests for src/lib/mikeSession.ts: the in-memory current chat. sendToMike is
 * mocked, so no network and no supabase.
 */
import type { ChatResponse } from '../../src/lib/mike';
import { mikeSession } from '../../src/lib/mikeSession';

const mockSend = jest.fn();
jest.mock('../../src/lib/mike', () => ({
  sendToMike: (...a: unknown[]) => mockSend(...a),
}));

const reply = (over: Partial<ChatResponse> = {}): ChatResponse => ({
  status: 'ok',
  text: 'Reply',
  immediate_danger: false,
  guidance_topic: null,
  actions: [],
  updates: null,
  remaining: 30,
  ...over,
});

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const MIN = 60_000;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
  mikeSession.close();
});

describe('open, close, draft', () => {
  it('has no state until opened, and a fresh one after', () => {
    expect(mikeSession.getState()).toBeNull();
    mikeSession.open('u1');
    expect(mikeSession.getState()).toMatchObject({
      userId: 'u1', items: [], pending: false, draft: '', error: null, showSafety: false,
    });
  });

  it('keeps the chat when opened again for the same user, replaces it for another', () => {
    mikeSession.open('u1');
    mikeSession.setDraft('half typed');
    const id = mikeSession.getState()!.sessionId;
    mikeSession.open('u1');
    expect(mikeSession.getState()).toMatchObject({ sessionId: id, draft: 'half typed' });
    mikeSession.open('u2');
    expect(mikeSession.getState()).toMatchObject({ userId: 'u2', draft: '' });
    expect(mikeSession.getState()!.sessionId).not.toBe(id);
  });

  it('notifies subscribers and stops after unsubscribe', () => {
    const cb = jest.fn();
    const off = mikeSession.subscribe(cb);
    mikeSession.open('u1');
    mikeSession.setDraft('a');
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    mikeSession.setDraft('b');
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('close clears everything', () => {
    mikeSession.open('u1');
    mikeSession.close();
    expect(mikeSession.getState()).toBeNull();
  });
});

describe('send', () => {
  it('adds the user message, then Mike reply, and fires onExchange once', async () => {
    mockSend.mockResolvedValue(reply({ text: 'Hi there' }));
    const exchanged = jest.fn();
    mikeSession.onExchange(exchanged);
    mikeSession.open('u1');
    mikeSession.setDraft('hello');
    const p = mikeSession.send('hello');
    expect(mikeSession.getState()).toMatchObject({ pending: true, draft: '' });
    await p;
    const s = mikeSession.getState()!;
    expect(s.pending).toBe(false);
    expect(s.items.map((i) => [i.role, i.text])).toEqual([['user', 'hello'], ['mike', 'Hi there']]);
    expect(s.items[1].reply?.status).toBe('ok');
    expect(exchanged).toHaveBeenCalledTimes(1);
    expect(exchanged.mock.calls[0][0]).toBe(s);
  });

  it('two sends together make one request', async () => {
    const d = deferred<ChatResponse>();
    mockSend.mockReturnValue(d.promise);
    mikeSession.open('u1');
    const a = mikeSession.send('one');
    const b = mikeSession.send('two');
    d.resolve(reply());
    await Promise.all([a, b]);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mikeSession.getState()!.items.filter((i) => i.role === 'user')).toHaveLength(1);
  });

  it('keeps the text of a refused second send in the draft', async () => {
    const d = deferred<ChatResponse>();
    mockSend.mockReturnValue(d.promise);
    mikeSession.open('u1');
    const a = mikeSession.send('one');
    const b = mikeSession.send('two');
    expect(mikeSession.getState()!.draft).toBe('two');
    d.resolve(reply());
    await Promise.all([a, b]);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mikeSession.getState()!.draft).toBe('two');
  });

  it('ignores blank text and does nothing when closed', async () => {
    await mikeSession.send('x');
    mikeSession.open('u1');
    await mikeSession.send('   ');
    expect(mockSend).not.toHaveBeenCalled();
    expect(mikeSession.getState()!.items).toEqual([]);
  });

  it('sends only the last 12 messages, starting with a user message', async () => {
    mockSend.mockResolvedValue(reply());
    mikeSession.open('u1');
    // 7 exchanges = 14 items, then the 8th user message makes 15.
    for (let i = 0; i < 7; i++) await mikeSession.send(`q${i}`);
    await mikeSession.send('q7');
    const sent = mockSend.mock.calls.at(-1)![0] as { role: string; text: string }[];
    expect(sent.length).toBeLessThanOrEqual(12);
    expect(sent[0].role).toBe('user');
    expect(sent.at(-1)).toEqual({ role: 'user', text: 'q7' });
    // 15 items, last 12 start at index 3 (a Mike reply), so that one is dropped: 11 sent.
    expect(sent).toHaveLength(11);
    expect(sent[0].text).toBe('q2');
    expect(sent.map((m) => m.role)).toEqual(
      ['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user'],
    );
  });

  it('cuts a message to 1000 characters', async () => {
    mockSend.mockResolvedValue(reply());
    mikeSession.open('u1');
    await mikeSession.send('a'.repeat(1500));
    expect((mockSend.mock.calls[0][0] as { text: string }[])[0].text).toHaveLength(1000);
  });
});

describe('failure and retry', () => {
  it('keeps the user message on failure and retry sends it once', async () => {
    mockSend.mockResolvedValueOnce(reply({ status: 'unavailable' }));
    mikeSession.open('u1');
    await mikeSession.send('please help');
    let s = mikeSession.getState()!;
    expect(s.error).toBe('unavailable');
    expect(s.pending).toBe(false);
    expect(s.items.map((i) => i.text)).toEqual(['please help']);

    mockSend.mockResolvedValueOnce(reply({ text: 'ok now' }));
    const exchanged = jest.fn();
    mikeSession.onExchange(exchanged);
    await mikeSession.retry();
    s = mikeSession.getState()!;
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect((mockSend.mock.calls[1][0] as unknown[])).toEqual([{ role: 'user', text: 'please help' }]);
    expect(s.error).toBeNull();
    expect(s.items.map((i) => i.text)).toEqual(['please help', 'ok now']);
    expect(exchanged).toHaveBeenCalledTimes(1);
  });

  it('retry does nothing when there is no error or while pending', async () => {
    mikeSession.open('u1');
    await mikeSession.retry();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('two retries together make one request', async () => {
    mockSend.mockResolvedValueOnce(reply({ status: 'unavailable' }));
    mikeSession.open('u1');
    await mikeSession.send('x');
    const d = deferred<ChatResponse>();
    mockSend.mockReturnValueOnce(d.promise);
    const a = mikeSession.retry();
    const b = mikeSession.retry();
    d.resolve(reply());
    await Promise.all([a, b]);
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['offline', 'offline'],
    ['unavailable', 'unavailable'],
    ['limited', 'limited'],
    ['disabled', 'disabled'],
  ] as const)('maps a %s response to error %s and still fires onExchange with the user message', async (status, error) => {
    mockSend.mockResolvedValue(reply({ status }));
    const exchanged = jest.fn();
    mikeSession.onExchange(exchanged);
    mikeSession.open('u1');
    await mikeSession.send('x');
    expect(mikeSession.getState()!.error).toBe(error);
    expect(exchanged).toHaveBeenCalledTimes(1);
    const seen = exchanged.mock.calls[0][0];
    expect(seen.error).toBe(error);
    expect(seen.items.map((i: { role: string }) => i.role)).toEqual(['user']);
  });

  it('a send after a failure clears the error', async () => {
    mockSend.mockResolvedValueOnce(reply({ status: 'offline' }));
    mikeSession.open('u1');
    await mikeSession.send('a');
    mockSend.mockResolvedValueOnce(reply());
    await mikeSession.send('b');
    expect(mikeSession.getState()!.error).toBeNull();
  });
});

describe('stale replies', () => {
  it('a reply after close() changes nothing and does not fire onExchange', async () => {
    const d = deferred<ChatResponse>();
    mockSend.mockReturnValue(d.promise);
    const exchanged = jest.fn();
    mikeSession.onExchange(exchanged);
    mikeSession.open('u1');
    const p = mikeSession.send('x');
    mikeSession.close();
    d.resolve(reply());
    await p;
    expect(mikeSession.getState()).toBeNull();
    expect(exchanged).not.toHaveBeenCalled();
  });

  it('a reply after open() with another user changes nothing', async () => {
    const d = deferred<ChatResponse>();
    mockSend.mockReturnValue(d.promise);
    const exchanged = jest.fn();
    mikeSession.onExchange(exchanged);
    mikeSession.open('u1');
    const p = mikeSession.send('x');
    mikeSession.open('u2');
    d.resolve(reply({ immediate_danger: true }));
    await p;
    expect(mikeSession.getState()).toMatchObject({ userId: 'u2', items: [], pending: false, showSafety: false });
    expect(exchanged).not.toHaveBeenCalled();
  });

  it('a failure after close() does not touch a new chat', async () => {
    const d = deferred<ChatResponse>();
    mockSend.mockReturnValue(d.promise);
    mikeSession.open('u1');
    const p = mikeSession.send('x');
    mikeSession.close();
    mikeSession.open('u1');
    d.resolve(reply({ status: 'unavailable' }));
    await p;
    expect(mikeSession.getState()).toMatchObject({ error: null, showSafety: false, items: [] });
  });

  it('onExchange unsubscribes', async () => {
    mockSend.mockResolvedValue(reply());
    const exchanged = jest.fn();
    const off = mikeSession.onExchange(exchanged);
    off();
    mikeSession.open('u1');
    await mikeSession.send('x');
    expect(exchanged).not.toHaveBeenCalled();
  });

  it('a throwing onExchange listener does not break the chat', async () => {
    mockSend.mockResolvedValue(reply());
    mikeSession.onExchange(() => { throw new Error('bad'); });
    mikeSession.open('u1');
    await mikeSession.send('x');
    expect(mikeSession.getState()!.items).toHaveLength(2);
  });
});

describe('background rule', () => {
  const setup = () => {
    jest.useFakeTimers();
    mikeSession.open('u1');
  };

  it('closes after 5 minutes in the background', () => {
    setup();
    mikeSession.handleAppState('background', 1_000);
    mikeSession.handleAppState('active', 1_000 + 5 * MIN);
    expect(mikeSession.getState()).toBeNull();
  });

  it('does not close at 4 minutes 59 seconds', () => {
    setup();
    mikeSession.handleAppState('background', 1_000);
    mikeSession.handleAppState('active', 1_000 + 5 * MIN - 1_000);
    expect(mikeSession.getState()).not.toBeNull();
  });

  it('inactive alone does not start the clock, and an active with no background does nothing', () => {
    setup();
    mikeSession.handleAppState('inactive', 1_000);
    mikeSession.handleAppState('active', 1_000 + 10 * MIN);
    expect(mikeSession.getState()).not.toBeNull();
  });

  it('a short trip resets the clock', () => {
    setup();
    mikeSession.handleAppState('background', 0);
    mikeSession.handleAppState('active', MIN);
    mikeSession.handleAppState('active', 20 * MIN);
    expect(mikeSession.getState()).not.toBeNull();
  });

  it('uses the real clock when no time is given', () => {
    setup();
    jest.setSystemTime(0);
    mikeSession.handleAppState('background');
    jest.setSystemTime(5 * MIN);
    mikeSession.handleAppState('active');
    expect(mikeSession.getState()).toBeNull();
  });
});

describe('showSafety (SOS and 112 appear when needed, then stay)', () => {
  const normalReply = reply({ text: 'Fine' });

  async function stays(first: ChatResponse) {
    mockSend.mockResolvedValueOnce(first);
    mikeSession.open('u1');
    await mikeSession.send('one');
    expect(mikeSession.getState()!.showSafety).toBe(true);
    mockSend.mockResolvedValueOnce(normalReply);
    await mikeSession.send('two');
    expect(mikeSession.getState()!.showSafety).toBe(true);
    // And a fresh chat starts clean.
    mikeSession.close();
    mikeSession.open('u1');
    expect(mikeSession.getState()!.showSafety).toBe(false);
  }

  it('is false after ordinary replies', async () => {
    mockSend.mockResolvedValue(normalReply);
    mikeSession.open('u1');
    await mikeSession.send('hi');
    expect(mikeSession.getState()!.showSafety).toBe(false);
  });

  it('turns on for immediate_danger and stays', async () => {
    await stays(reply({ immediate_danger: true }));
  });

  it('turns on for a show_sos action and stays', async () => {
    await stays(reply({ actions: [{ type: 'show_sos' }] }));
  });

  it.each(['offline', 'unavailable', 'limited', 'disabled'] as const)('turns on for %s and stays', async (status) => {
    await stays(reply({ status }));
  });

  it('turns on when sendToMike reports unavailable (what it returns after 25 seconds), and stays', async () => {
    // The 25 s timer itself is tested in mike.test.ts; here the mocked sendToMike returns its result.
    await stays(reply({ status: 'unavailable', actions: [{ type: 'show_sos' }] }));
  });

  it('is on while the request is still pending after a failure retried', async () => {
    mockSend.mockResolvedValueOnce(reply({ status: 'offline' }));
    mikeSession.open('u1');
    await mikeSession.send('x');
    const d = deferred<ChatResponse>();
    mockSend.mockReturnValueOnce(d.promise);
    const p = mikeSession.retry();
    expect(mikeSession.getState()!.showSafety).toBe(true);
    d.resolve(normalReply);
    await p;
    expect(mikeSession.getState()!.showSafety).toBe(true);
  });
});

describe('no storage', () => {
  it('writes nothing to AsyncStorage', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const AsyncStorage = require('@react-native-async-storage/async-storage');
    const spy = jest.spyOn(AsyncStorage, 'setItem');
    mockSend.mockResolvedValue(reply());
    mikeSession.open('u1');
    await mikeSession.send('private words');
    expect(spy).not.toHaveBeenCalled();
  });
});
