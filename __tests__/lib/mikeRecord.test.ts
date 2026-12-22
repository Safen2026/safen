import {
  createRecordStore,
  formatExport,
  startMikeRecording,
  type MikeRecord,
  type RecordDeps,
} from '../../src/lib/mikeRecord';
import { randomBytes as nodeRandom } from 'crypto';

jest.mock('../../src/lib/mike', () => ({ sendToMike: jest.fn() }));

const U_A = '11111111-aaaa-4bbb-8ccc-000000000001';
const U_B = '22222222-aaaa-4bbb-8ccc-000000000002';
const DAY = 24 * 60 * 60 * 1000;

function memoryDeps() {
  const store = new Map<string, Uint8Array>();
  const keys = new Map<string, Uint8Array>();
  const deps: RecordDeps = {
    files: {
      async list(dir) {
        const prefix = dir.replace(/\/$/, '') + '/';
        return [...store.keys()].filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
      },
      async read(p) {
        const b = store.get(p);
        if (!b) throw new Error('missing');
        return b.slice();
      },
      async writeAtomic(p, b) {
        store.set(p, b.slice());
      },
      async remove(p) {
        store.delete(p);
      },
    },
    keys: {
      async get(u) {
        return keys.get(u)?.slice() ?? null;
      },
      async create(u) {
        if (keys.has(u)) throw new Error('exists');
        const k = new Uint8Array(nodeRandom(32));
        keys.set(u, k);
        return k.slice();
      },
      async remove(u) {
        keys.delete(u);
      },
    },
    async randomBytes(n) {
      return new Uint8Array(nodeRandom(n));
    },
  };
  return { deps, store, keys };
}

const rec = (id: string, over: Partial<MikeRecord> = {}): MikeRecord => ({
  id,
  startedAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  kept: false,
  items: [
    { role: 'user', text: 'secret words about my stalker', at: 1_700_000_000_000 },
    { role: 'mike', text: 'I am here with you', at: 1_700_000_001_000 },
  ],
  ...over,
});

const contains = (hay: Uint8Array, needle: string) => Buffer.from(hay).includes(Buffer.from(needle));

describe('record store', () => {
  it('saves ciphertext without the message text, and round-trips', async () => {
    const { deps, store } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    expect(store.size).toBe(1);
    for (const bytes of store.values()) {
      expect(contains(bytes, 'stalker')).toBe(false);
      expect(contains(bytes, 'chat-1')).toBe(false);
    }
    const { records, unreadable } = await s.list(U_A);
    expect(unreadable).toEqual([]);
    expect(records).toEqual([rec('chat-1')]);
  });

  it('uses a different nonce on every save', async () => {
    const { deps, store } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    const first = [...store.values()][0].slice(0, 24);
    await s.save(U_A, rec('chat-1'));
    const second = [...store.values()][0].slice(0, 24);
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false);
  });

  it('keeps each person separate, even with a file copied across', async () => {
    const { deps, store } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    await s.save(U_B, rec('chat-9'));
    expect((await s.list(U_B)).records.map((r) => r.id)).toEqual(['chat-9']);
    const [aPath, aBytes] = [...store.entries()].find(([p]) => p.includes(U_A))!;
    store.set(aPath.replace(U_A, U_B), aBytes);
    const b = await s.list(U_B);
    expect(b.records.map((r) => r.id)).toEqual(['chat-9']);
    expect(b.unreadable).toEqual(['chat-1']);
  });

  it('rejects unsafe user and record ids', async () => {
    const { deps, store } = memoryDeps();
    const s = createRecordStore(deps);
    await expect(s.save('../evil', rec('chat-1'))).rejects.toThrow();
    await expect(s.save(U_A, rec('../../x'))).rejects.toThrow();
    await expect(s.save(U_A, rec('a/b'))).rejects.toThrow();
    await expect(s.remove(U_A, '..')).rejects.toThrow();
    await expect(s.setKept(U_A, 'a b', true)).rejects.toThrow();
    expect(store.size).toBe(0);
  });

  it('puts a changed file in unreadable and still returns the others', async () => {
    const { deps, store } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    await s.save(U_A, rec('chat-2'));
    const path = [...store.keys()].find((p) => p.endsWith('chat-1.bin'))!;
    const bytes = store.get(path)!.slice();
    bytes[bytes.length - 3] ^= 0xff;
    store.set(path, bytes);
    const { records, unreadable } = await s.list(U_A);
    expect(records.map((r) => r.id)).toEqual(['chat-2']);
    expect(unreadable).toEqual(['chat-1']);
  });

  it('treats files as unreadable when the key is gone, and never makes a new key', async () => {
    const { deps, keys } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    keys.delete(U_A);
    const out = await s.list(U_A);
    expect(out.records).toEqual([]);
    expect(out.unreadable).toEqual(['chat-1']);
    await expect(s.save(U_A, rec('chat-2'))).rejects.toThrow();
    expect(keys.has(U_A)).toBe(false);
    expect(await s.purgeExpired(U_A, 1_700_000_000_000 + 99 * DAY)).toBe(0);
    expect((await s.list(U_A)).unreadable).toEqual(['chat-1']);
  });

  it('creates a key only once when saves start together', async () => {
    const { deps } = memoryDeps();
    const create = jest.spyOn(deps.keys, 'create');
    const s = createRecordStore(deps);
    await Promise.all([s.save(U_A, rec('chat-1')), s.save(U_A, rec('chat-2'))]);
    expect(create).toHaveBeenCalledTimes(1);
    expect((await s.list(U_A)).records).toHaveLength(2);
  });

  it('purges only expired, unkept, readable records', async () => {
    const { deps, store } = memoryDeps();
    const s = createRecordStore(deps);
    const now = 1_800_000_000_000;
    await s.save(U_A, rec('old', { updatedAt: now - 31 * DAY }));
    await s.save(U_A, rec('kept', { updatedAt: now - 90 * DAY, kept: true }));
    await s.save(U_A, rec('fresh', { updatedAt: now - 29 * DAY }));
    await s.save(U_A, rec('future', { updatedAt: now + 5 * DAY }));
    await s.save(U_A, rec('broken', { updatedAt: now - 90 * DAY }));
    const path = [...store.keys()].find((p) => p.endsWith('broken.bin'))!;
    const b = store.get(path)!.slice();
    b[30] ^= 1;
    store.set(path, b);
    expect(await s.purgeExpired(U_A, now)).toBe(1);
    const { records, unreadable } = await s.list(U_A);
    expect(records.map((r) => r.id).sort()).toEqual(['fresh', 'future', 'kept']);
    expect(unreadable).toEqual(['broken']);
  });

  it('keeps `kept` when the same chat is saved again', async () => {
    const { deps } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    await s.setKept(U_A, 'chat-1', true);
    await s.save(U_A, rec('chat-1', { updatedAt: 1_700_000_005_000, kept: false }));
    const [r] = (await s.list(U_A)).records;
    expect(r.kept).toBe(true);
    expect(r.updatedAt).toBe(1_700_000_005_000);
    await s.setKept(U_A, 'chat-1', false);
    expect((await s.list(U_A)).records[0].kept).toBe(false);
  });

  it('runs saves for one record in order', async () => {
    const { deps } = memoryDeps();
    const realWrite = deps.files.writeAtomic;
    let first = true;
    deps.files.writeAtomic = async (p, b) => {
      if (first) {
        first = false;
        await new Promise((r) => setTimeout(r, 30));
      }
      return realWrite(p, b);
    };
    const s = createRecordStore(deps);
    const one = s.save(U_A, rec('chat-1', { updatedAt: 1 }));
    const two = s.save(U_A, rec('chat-1', { updatedAt: 2 }));
    await Promise.all([one, two]);
    expect((await s.list(U_A)).records[0].updatedAt).toBe(2);
  });

  it('removes one record, and removeAll deletes files and key', async () => {
    const { deps, store, keys } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    await s.save(U_A, rec('chat-2'));
    await s.remove(U_A, 'chat-1');
    expect((await s.list(U_A)).records.map((r) => r.id)).toEqual(['chat-2']);
    await s.removeAll(U_A);
    expect(store.size).toBe(0);
    expect(keys.has(U_A)).toBe(false);
  });

  it('does not touch another user on removeAll', async () => {
    const { deps, keys } = memoryDeps();
    const s = createRecordStore(deps);
    await s.save(U_A, rec('chat-1'));
    await s.save(U_B, rec('chat-9'));
    await s.removeAll(U_A);
    expect(keys.has(U_B)).toBe(true);
    expect((await s.list(U_B)).records).toHaveLength(1);
  });

  it('never puts message text in an error', async () => {
    const { deps } = memoryDeps();
    deps.files.writeAtomic = async () => {
      throw new Error('disk full');
    };
    const s = createRecordStore(deps);
    await expect(s.save(U_A, rec('chat-1'))).rejects.not.toThrow(/stalker/);
  });
});

describe('formatExport', () => {
  it('shows Africa/Lagos times and the disclaimer', () => {
    // 2023-11-14 22:13:20 UTC = 23:13:20 in Lagos (UTC+1)
    const out = formatExport(rec('chat-1', { startedAt: 1_700_000_000_000 }));
    expect(out).toContain('23:13');
    expect(out).toContain('14 Nov 2023');
    expect(out).toContain('Exported from Safen. This is not proof that the messages are genuine.');
    expect(out).toContain('secret words about my stalker');
    expect(out).toMatch(/You|Mike/);
  });
});

describe('startMikeRecording', () => {
  const session = (items = rec('x').items) => ({
    sessionId: 's-abc-1',
    userId: U_A,
    items: items.map((i, n) => ({ id: `i${n}`, ...i })),
    pending: false,
    draft: '',
    error: null,
    showSafety: false,
  });

  function setup(saveImpl: () => Promise<void>) {
    let cb: ((s: any) => void) | null = null;
    const save = jest.fn(saveImpl);
    const toast = jest.fn();
    const stop = startMikeRecording({
      onExchange: (c) => {
        cb = c;
        return () => {
          cb = null;
        };
      },
      store: { save } as any,
      toast,
      now: () => 1_700_000_100_000,
    });
    return { fire: (s: any) => cb!(s), save, toast, stop, isOn: () => cb !== null };
  }

  it('saves the whole chat keyed by sessionId', async () => {
    const t = setup(async () => {});
    t.fire(session());
    await Promise.resolve();
    expect(t.save).toHaveBeenCalledWith(U_A, {
      id: 's-abc-1',
      startedAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000,
      kept: false,
      items: rec('x').items,
    });
    expect(t.toast).not.toHaveBeenCalled();
  });

  it('shows the failed-save toast once per chat and does not throw', async () => {
    const t = setup(async () => {
      throw new Error('nope');
    });
    expect(() => t.fire(session())).not.toThrow();
    t.fire(session());
    await new Promise((r) => setTimeout(r, 0));
    expect(t.toast).toHaveBeenCalledTimes(1);
    expect(t.toast.mock.calls[0][0].title).toBe("This chat couldn't be saved on your phone");
    t.fire({ ...session(), sessionId: 's-other' });
    await new Promise((r) => setTimeout(r, 0));
    expect(t.toast).toHaveBeenCalledTimes(2);
  });

  it('unsubscribes when stopped', () => {
    const t = setup(async () => {});
    t.stop();
    expect(t.isOn()).toBe(false);
  });
});
