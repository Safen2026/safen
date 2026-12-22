/**
 * The current chat with Mike: one module-level, in-memory store, so opening a form from
 * the chat does not lose it. Nothing here is saved anywhere and no message text is logged.
 * `onExchange` is the one hook for what comes next (the encrypted record, Task 12); it
 * fires after every completed send, including failed ones.
 *
 * A reply that arrives after close(), or after open() for another person, is ignored.
 */
import { sendToMike, type ChatMessage, type ChatResponse } from './mike';
import { BACKGROUND_CLOSE_MS, MAX_MESSAGES, MAX_USER_CHARS } from '../constants/mike';

export type MikeItem = {
  id: string;
  role: 'user' | 'mike';
  text: string;
  at: number;
  reply?: ChatResponse;
};

export type MikeError = 'offline' | 'unavailable' | 'limited' | 'disabled';

export interface SessionState {
  sessionId: string;
  userId: string;
  items: MikeItem[];
  pending: boolean;
  draft: string;
  error: MikeError | null;
  /**
   * SOS and 112 show in the chat only when needed. Once true it stays true until the
   * chat closes: after danger, after any failure, and after no answer in time.
   */
  showSafety: boolean;
}

let state: SessionState | null = null;
let inflight: Promise<void> | null = null;
let backgroundedAt: number | null = null;
let counter = 0;
const listeners = new Set<() => void>();
const exchangeListeners = new Set<(s: SessionState) => void>();

const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function update(patch: Partial<SessionState>): void {
  if (!state) return;
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/** The last 12 messages, starting with a user message (a leading Mike reply is dropped). */
function buildMessages(items: MikeItem[]): ChatMessage[] {
  const recent = items.slice(-MAX_MESSAGES).map<ChatMessage>((i) => ({
    role: i.role === 'user' ? 'user' : 'assistant',
    text: i.text,
  }));
  const first = recent.findIndex((m) => m.role === 'user');
  return first === -1 ? [] : recent.slice(first);
}

function notifyExchange(): void {
  const snapshot = state!;
  exchangeListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // a listener's failure must not break the chat
    }
  });
}

function dispatch(): Promise<void> {
  const current = state!;
  const sessionId = current.sessionId;
  const run = (async () => {
    let res: ChatResponse;
    try {
      res = await sendToMike(buildMessages(current.items));
    } catch {
      res = { status: 'unavailable', text: '', immediate_danger: false, guidance_topic: null, actions: [], updates: null, remaining: null };
    }
    if (!state || state.sessionId !== sessionId) return; // closed, or another person's chat

    if (res.status !== 'ok') {
      update({ pending: false, error: res.status, showSafety: true });
      notifyExchange(); // the user's message is recorded even when no reply came
      return;
    }
    const danger = res.immediate_danger || res.actions.some((a) => a.type === 'show_sos');
    update({
      pending: false,
      error: null,
      showSafety: state.showSafety || danger,
      items: [...state.items, { id: newId('m'), role: 'mike', text: res.text, at: Date.now(), reply: res }],
    });
    notifyExchange();
  })();
  inflight = run;
  void run.finally(() => {
    if (inflight === run) inflight = null;
  });
  return run;
}

export const mikeSession = {
  /** Starts a chat for this person, or keeps the one already open for them. */
  open(userId: string): void {
    if (state && state.userId === userId) return;
    inflight = null;
    backgroundedAt = null;
    state = { sessionId: newId('s'), userId, items: [], pending: false, draft: '', error: null, showSafety: false };
    listeners.forEach((l) => l());
  },

  getState(): SessionState | null {
    return state;
  },

  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  },

  setDraft(text: string): void {
    update({ draft: text });
  },

  /** Adds the message and asks Mike. A send while one is pending joins it: one request. */
  send(text: string): Promise<void> {
    if (!state) return Promise.resolve();
    if (state.pending) {
      update({ draft: text }); // refused, so the words stay in the box
      return inflight ?? Promise.resolve();
    }
    const clean = text.trim().slice(0, MAX_USER_CHARS).trim();
    if (clean === '') return Promise.resolve();
    update({
      items: [...state.items, { id: newId('u'), role: 'user', text: clean, at: Date.now() }],
      draft: '',
      pending: true,
      error: null,
    });
    return dispatch();
  },

  /** Sends the unanswered message again, without adding it twice. */
  retry(): Promise<void> {
    if (!state) return Promise.resolve();
    if (state.pending) return inflight ?? Promise.resolve();
    if (state.error === null || state.items.at(-1)?.role !== 'user') return Promise.resolve();
    update({ pending: true, error: null });
    return dispatch();
  },

  close(): void {
    inflight = null;
    backgroundedAt = null;
    if (!state) return;
    state = null;
    listeners.forEach((l) => l());
  },

  /** Called after every completed send, answered or not. Not called for a chat that was closed. */
  onExchange(cb: (s: SessionState) => void): () => void {
    exchangeListeners.add(cb);
    return () => {
      exchangeListeners.delete(cb);
    };
  },

  /** In the background for 5 minutes or more, the chat closes when the app comes back. */
  handleAppState(next: string, now: number = Date.now()): void {
    if (next === 'background') {
      backgroundedAt = now;
    } else if (next === 'active') {
      const since = backgroundedAt;
      backgroundedAt = null;
      if (since !== null && now - since >= BACKGROUND_CLOSE_MS) mikeSession.close();
    }
  },
};
