/**
 * The private record of chats with Mike: each chat is one encrypted file on this phone,
 * per person (own folder, own key). The chat itself shows no sign of it.
 *
 * Never log or throw message text, keys or file contents from this file.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { mikeSession, type SessionState } from './mikeSession';
import { showToast } from '../utils/toast';

export interface MikeRecord {
  id: string;
  startedAt: number;
  updatedAt: number;
  kept: boolean;
  items: { role: 'user' | 'mike'; text: string; at: number }[];
}

export interface RecordDeps {
  files: {
    list(dir: string): Promise<string[]>;
    read(p: string): Promise<Uint8Array>;
    writeAtomic(p: string, b: Uint8Array): Promise<void>;
    remove(p: string): Promise<void>;
    /** When the file was last written (ms since epoch), or null when that is not known. */
    modifiedAt?(p: string): Promise<number | null>;
  };
  keys: {
    get(userId: string): Promise<Uint8Array | null>;
    create(userId: string): Promise<Uint8Array>;
    remove(userId: string): Promise<void>;
  };
  randomBytes(n: number): Promise<Uint8Array>;
}

const ROOT = 'mike-records';
const EXT = '.bin';
const NONCE_BYTES = 24;
const KEY_BYTES = 32;
const READ_FAILED = Symbol('read failed');
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const SAFE_SEGMENT = /^[A-Za-z0-9-]{1,80}$/;
const SAVE_FAILED_TITLE = "This chat couldn't be saved on your phone";

function segment(value: string): string {
  if (!SAFE_SEGMENT.test(value)) throw new Error('invalid record path');
  return value;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function createRecordStore(deps: RecordDeps) {
  const dirOf = (userId: string) => `${ROOT}/${segment(userId)}`;
  const pathOf = (userId: string, id: string) => `${dirOf(userId)}/${segment(id)}${EXT}`;
  const aad = (userId: string, id: string) => encoder.encode(`${userId}:${id}`);

  // Saves, keep changes and removals for one record run one after another.
  const queueKey = (userId: string, id: string) => `${userId}/${id}`;
  const queues = new Map<string, Promise<unknown>>();
  function enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(key) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    queues.set(key, tail);
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return run;
  }

  // removeAll holds a gate so no new save for that person starts until it is done.
  const gates = new Map<string, Promise<void>>();
  function enqueueFor<T>(userId: string, id: string, task: () => Promise<T>): Promise<T> {
    const gate = gates.get(userId);
    const key = queueKey(userId, id);
    return gate ? gate.then(() => enqueue(key, task)) : enqueue(key, task);
  }

  async function recordIds(userId: string): Promise<string[]> {
    const names = await deps.files.list(dirOf(userId));
    return names.filter((n) => n.endsWith(EXT)).map((n) => n.slice(0, -EXT.length));
  }

  /** The stored key, or null when there is none or it is not a 32-byte key. Rethrows if the key store fails. */
  async function usableKey(userId: string): Promise<Uint8Array | null> {
    const k = await deps.keys.get(userId);
    return k && k.length === KEY_BYTES ? k : null;
  }

  // One key per person. A new one is made only when the key store answered and has no usable key
  // (if it throws, e.g. the phone is locked, the save is refused and nothing is replaced).
  const keyWork = new Map<string, Promise<Uint8Array>>();
  function keyForWriting(userId: string): Promise<Uint8Array> {
    const pending = keyWork.get(userId);
    if (pending) return pending;
    const work = (async () => (await usableKey(userId)) ?? (await deps.keys.create(userId)))();
    keyWork.set(userId, work);
    const clear = () => {
      if (keyWork.get(userId) === work) keyWork.delete(userId);
    };
    work.then(clear, clear);
    return work;
  }

  async function encrypt(key: Uint8Array, userId: string, r: MikeRecord): Promise<Uint8Array> {
    const nonce = await deps.randomBytes(NONCE_BYTES);
    const sealed = xchacha20poly1305(key, nonce, aad(userId, r.id)).encrypt(encoder.encode(JSON.stringify(r)));
    const out = new Uint8Array(nonce.length + sealed.length);
    out.set(nonce, 0);
    out.set(sealed, nonce.length);
    return out;
  }

  /** Opens bytes already read: null when they fail to decrypt or parse (tampered, other key). */
  function decode(key: Uint8Array, userId: string, id: string, bytes: Uint8Array): MikeRecord | null {
    try {
      const plain = xchacha20poly1305(key, bytes.slice(0, NONCE_BYTES), aad(userId, id)).decrypt(bytes.slice(NONCE_BYTES));
      const r = JSON.parse(decoder.decode(plain)) as MikeRecord;
      return r && r.id === id && Array.isArray(r.items) ? r : null;
    } catch {
      return null;
    }
  }

  /** The record; null if its bytes were read but cannot be opened; READ_FAILED if reading itself failed. */
  async function open(key: Uint8Array, userId: string, id: string): Promise<MikeRecord | null | typeof READ_FAILED> {
    let bytes: Uint8Array;
    try {
      bytes = await deps.files.read(pathOf(userId, id));
    } catch {
      return READ_FAILED;
    }
    return decode(key, userId, id, bytes);
  }

  async function write(userId: string, key: Uint8Array, r: MikeRecord): Promise<void> {
    await deps.files.writeAtomic(pathOf(userId, r.id), await encrypt(key, userId, r));
  }

  async function readAll(userId: string) {
    segment(userId);
    const ids = await recordIds(userId);
    if (ids.length === 0) return { records: [] as MikeRecord[], unreadable: [] as string[] };
    const key = await usableKey(userId);
    if (!key) return { records: [], unreadable: ids.sort() };
    const records: MikeRecord[] = [];
    const unreadable: string[] = [];
    for (const id of ids) {
      if (!SAFE_SEGMENT.test(id)) continue; // not ours; never opened
      const r = await open(key, userId, id);
      if (r && r !== READ_FAILED) records.push(r);
      else unreadable.push(id);
    }
    records.sort((a, b) => b.updatedAt - a.updatedAt);
    return { records, unreadable: unreadable.sort() };
  }

  async function removeRecord(userId: string, id: string): Promise<void> {
    const path = pathOf(userId, id);
    await enqueueFor(userId, id, () => deps.files.remove(path));
  }

  return {
    async save(userId: string, r: MikeRecord): Promise<void> {
      pathOf(userId, r.id); // validates both
      await enqueueFor(userId, r.id, async () => {
        const key = await keyForWriting(userId);
        const exists = (await recordIds(userId)).includes(r.id);
        const stored = exists ? await open(key, userId, r.id) : null;
        if (stored === READ_FAILED) throw new Error('record could not be read'); // never overwrite what we could not check
        await write(userId, key, { ...r, kept: stored ? stored.kept : r.kept });
      });
    },

    list: readAll,

    async setKept(userId: string, id: string, kept: boolean): Promise<void> {
      pathOf(userId, id);
      await enqueueFor(userId, id, async () => {
        const key = await usableKey(userId);
        const stored = key ? await open(key, userId, id) : null;
        if (!key || !stored || stored === READ_FAILED) throw new Error('record cannot be opened');
        await write(userId, key, { ...stored, kept });
      });
    },

    remove: removeRecord,

    /** Waits for saves in flight, deletes every file, then the key. */
    async removeAll(userId: string): Promise<void> {
      const dir = dirOf(userId);
      const work = (async () => {
        const prefix = `${userId}/`;
        for (;;) {
          const live = [...queues.entries()].filter(([k]) => k.startsWith(prefix)).map(([, q]) => q);
          const keyBusy = keyWork.get(userId);
          if (live.length === 0 && !keyBusy) break;
          await Promise.all(live);
          await keyBusy?.catch(() => undefined);
        }
        for (const name of await deps.files.list(dir)) {
          if (name.includes('/') || name.includes('..')) continue;
          await deps.files.remove(`${dir}/${name}`);
        }
        await deps.keys.remove(userId); // only after the files are gone
      })();
      const gate = work.then(() => undefined, () => undefined);
      gates.set(userId, gate);
      try {
        await work;
      } finally {
        if (gates.get(userId) === gate) gates.delete(userId);
      }
    },

    /**
     * Deletes unkept records last updated over 30 days ago. A file whose bytes were read but
     * cannot be opened with the current key goes once the file itself is over 30 days old; a
     * file that could not be read is never deleted. Leftover .tmp files follow the same age rule.
     * Each file is checked and removed inside its own queue.
     */
    async purgeExpired(userId: string, now: number): Promise<number> {
      segment(userId);
      const key = await usableKey(userId);
      const old = async (path: string) => {
        const at = deps.files.modifiedAt ? await deps.files.modifiedAt(path) : null;
        return at !== null && now - at > RETENTION_MS;
      };
      let removed = 0;
      for (const id of await recordIds(userId)) {
        if (!SAFE_SEGMENT.test(id)) continue;
        const path = pathOf(userId, id);
        removed += await enqueueFor(userId, id, async () => {
          let bytes: Uint8Array;
          try {
            bytes = await deps.files.read(path);
          } catch {
            return 0; // could not read: keep it
          }
          const r = key ? decode(key, userId, id, bytes) : null;
          const expired = r ? !r.kept && now - r.updatedAt > RETENTION_MS : await old(path);
          if (!expired) return 0;
          await deps.files.remove(path);
          return 1;
        });
      }
      const dir = dirOf(userId);
      for (const name of await deps.files.list(dir)) {
        if (!/^[A-Za-z0-9-]{1,80}\.bin\.tmp$/.test(name)) continue;
        if (await old(`${dir}/${name}`)) {
          await deps.files.remove(`${dir}/${name}`);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

// ---- Real dependencies -------------------------------------------------------------------

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const keyName = (userId: string) => `mike_record_key_${segment(userId)}`;
const keyOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

// expo-file-system moves rewrite the moved object's uri and never overwrite, so every step
// builds its own File and nothing is reused after a move.
const target = (rel: string) => new File(Paths.document, rel);
const parentOf = (rel: string) => rel.slice(0, rel.lastIndexOf('/'));

/** A save that stopped between its two moves leaves only the older copy: put it back. */
function recover(dirRel: string): void {
  const d = new Directory(Paths.document, dirRel);
  if (!d.exists) return;
  for (const item of d.list()) {
    if (item instanceof File && item.uri.endsWith(`${EXT}.old`)) {
      const liveUri = item.uri.slice(0, -'.old'.length);
      if (!new File(liveUri).exists) new File(item.uri).move(new File(liveUri));
    }
  }
}

const realDeps: RecordDeps = {
  files: {
    async list(dir) {
      const d = new Directory(Paths.document, dir);
      if (!d.exists) return [];
      recover(dir);
      return d.list().filter((i): i is File => i instanceof File).map((f) => decodeURIComponent(f.uri.split('/').pop() ?? ''));
    },
    async read(p) {
      recover(parentOf(p));
      return target(p).bytes();
    },
    async writeAtomic(p, b) {
      new Directory(Paths.document, parentOf(p)).create({ idempotent: true, intermediates: true });
      recover(parentOf(p));
      if (target(`${p}.tmp`).exists) target(`${p}.tmp`).delete();
      const tmp = target(`${p}.tmp`);
      tmp.create();
      tmp.write(b);
      if (!target(p).exists) {
        target(`${p}.tmp`).move(target(p));
        return;
      }
      if (target(`${p}.old`).exists) target(`${p}.old`).delete();
      target(p).move(target(`${p}.old`));
      try {
        target(`${p}.tmp`).move(target(p));
      } catch (e) {
        target(`${p}.old`).move(target(p)); // put the earlier copy back
        throw e;
      }
      target(`${p}.old`).delete();
    },
    async remove(p) {
      for (const suffix of ['', '.tmp', '.old']) {
        const f = target(p + suffix);
        if (f.exists) f.delete();
      }
    },
    async modifiedAt(p) {
      try {
        const f = target(p);
        return f.exists ? (f.info().modificationTime ?? null) : null;
      } catch {
        return null;
      }
    },
  },
  keys: {
    async get(userId) {
      const v = await SecureStore.getItemAsync(keyName(userId), keyOptions);
      return v && /^[0-9a-f]{64}$/.test(v) ? unhex(v) : null;
    },
    async create(userId) {
      const key = await Crypto.getRandomBytesAsync(KEY_BYTES);
      await SecureStore.setItemAsync(keyName(userId), hex(key), keyOptions);
      return key;
    },
    async remove(userId) {
      await SecureStore.deleteItemAsync(keyName(userId), keyOptions);
    },
  },
  randomBytes: (n) => Crypto.getRandomBytesAsync(n),
};

export const mikeRecords = createRecordStore(realDeps);

// ---- Wiring ------------------------------------------------------------------------------

export interface RecordingOptions {
  onExchange?: (cb: (s: SessionState) => void) => () => void;
  store?: Pick<ReturnType<typeof createRecordStore>, 'save'>;
  toast?: (o: { title: string }) => void;
  now?: () => number;
}

/** Saves the whole chat after every completed send, answered or not. Never blocks or throws into the chat. */
export function startMikeRecording(opts: RecordingOptions = {}): () => void {
  const subscribe = opts.onExchange ?? mikeSession.onExchange;
  const store = opts.store ?? mikeRecords;
  const toast = opts.toast ?? showToast;
  const now = opts.now ?? Date.now;
  const told = new Set<string>();

  const fail = (sessionId: string) => {
    if (told.has(sessionId)) return;
    told.add(sessionId);
    try {
      toast({ title: SAVE_FAILED_TITLE });
    } catch {
      // a notice that cannot show must not matter
    }
  };

  return subscribe((s) => {
    try {
      const first = s.items[0];
      if (!first) return;
      const record: MikeRecord = {
        id: s.sessionId,
        startedAt: first.at,
        updatedAt: now(),
        kept: false,
        items: s.items.map((i) => ({ role: i.role, text: i.text, at: i.at })),
      };
      store.save(s.userId, record).catch(() => fail(s.sessionId));
    } catch {
      fail(s.sessionId);
    }
  });
}

/** Deletes this person's expired records. Safe to call at any time; never throws. */
export async function purgeExpiredRecords(userId: string): Promise<void> {
  try {
    await mikeRecords.purgeExpired(userId, Date.now());
  } catch {
    // cleanup is retried next time the app opens
  }
}

// ---- Export ------------------------------------------------------------------------------

const lagos = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
/** A time as shown to the user and in exports, always in Lagos time. */
export const formatLagosTime = (t: number) => `${lagos.format(new Date(t))} (Lagos time)`;
const when = formatLagosTime;

export function formatExport(r: MikeRecord): string {
  const lines = [
    'Chat with Mike, the Safen AI assistant',
    `Started: ${when(r.startedAt)}`,
    `Last message: ${when(r.updatedAt)}`,
    '',
    ...r.items.map((i) => `[${when(i.at)}] ${i.role === 'user' ? 'You' : 'Mike'}: ${i.text}`),
    '',
    'Exported from Safen. This is not proof that the messages are genuine.',
  ];
  return lines.join('\n');
}
