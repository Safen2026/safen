/**
 * Runs the REAL file and key adapters of mikeRecords against faithful in-memory mocks of
 * expo-file-system 19 (move() rewrites the source's uri and never overwrites) and expo-secure-store.
 */
import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { mikeRecords, type MikeRecord } from '../../src/lib/mikeRecord';

jest.mock('../../src/lib/mike', () => ({ sendToMike: jest.fn() }));

jest.mock('expo-file-system', () => {
  const fs = new Map<string, { bytes: Uint8Array; mtime: number }>();
  const dirs = new Set<string>();
  const join = (...parts: unknown[]) => {
    const segs = parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri));
    let out = segs[0].replace(/\/+$/, '');
    for (const s of segs.slice(1)) out += '/' + s.replace(/^\/+|\/+$/g, '');
    return out;
  };
  class File {
    uri: string;
    constructor(...u: unknown[]) {
      this.uri = join(...u);
    }
    get exists() {
      return fs.has(this.uri);
    }
    create() {
      if (fs.has(this.uri)) throw new Error('exists');
      fs.set(this.uri, { bytes: new Uint8Array(), mtime: Date.now() });
    }
    write(b: Uint8Array) {
      fs.set(this.uri, { bytes: b.slice(), mtime: Date.now() });
    }
    async bytes() {
      const f = fs.get(this.uri);
      if (!f) throw new Error('missing');
      return f.bytes.slice();
    }
    delete() {
      if (!fs.delete(this.uri)) throw new Error('missing');
    }
    info() {
      const f = fs.get(this.uri);
      return { exists: !!f, modificationTime: f ? f.mtime : null };
    }
    move(dest: { uri: string }) {
      const f = fs.get(this.uri);
      if (!f) throw new Error('missing');
      if (fs.has(dest.uri)) throw new Error('destination exists');
      fs.delete(this.uri);
      fs.set(dest.uri, f);
      this.uri = dest.uri; // the source now points at the destination
    }
  }
  class Directory {
    uri: string;
    constructor(...u: unknown[]) {
      this.uri = join(...u);
    }
    get exists() {
      return dirs.has(this.uri);
    }
    create() {
      dirs.add(this.uri);
    }
    list() {
      const prefix = this.uri + '/';
      return [...fs.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/')).map((k) => new File(k));
    }
  }
  return { File, Directory, Paths: { document: new Directory('file:///doc') }, __fs: fs };
});

jest.mock('expo-secure-store', () => {
  const m = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
    getItemAsync: jest.fn(async (k: string) => m.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void m.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void m.delete(k)),
    __m: m,
  };
});

jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: async (n: number) => new Uint8Array((jest.requireActual('crypto') as typeof import('crypto')).randomBytes(n)),
}));

const U = '11111111-aaaa-4bbb-8ccc-000000000001';
const U2 = '33333333-aaaa-4bbb-8ccc-000000000003';
const fsMock = (FileSystem as unknown as { __fs: Map<string, { bytes: Uint8Array; mtime: number }> }).__fs;
const secure = SecureStore as unknown as { __m: Map<string, string>; setItemAsync: jest.Mock };

const rec = (n: number, over: Partial<MikeRecord> = {}): MikeRecord => ({
  id: 's-1',
  startedAt: 1,
  updatedAt: n,
  kept: false,
  items: [{ role: 'user', text: 'private words ' + n, at: 1 }],
  ...over,
});

describe('real adapters on a faithful mock', () => {
  it('saves the same chat four times and keeps the newest', async () => {
    for (let n = 1; n <= 4; n++) await mikeRecords.save(U, rec(n));
    const { records, unreadable } = await mikeRecords.list(U);
    expect(unreadable).toEqual([]);
    expect(records.map((r) => r.updatedAt)).toEqual([4]);
    expect([...fsMock.keys()].filter((k) => !k.endsWith('s-1.bin'))).toEqual([]); // no .old / .tmp left
  });

  it('setKept works and a later save keeps it', async () => {
    await mikeRecords.save(U, rec(10, { id: 's-2' }));
    await mikeRecords.setKept(U, 's-2', true);
    await mikeRecords.save(U, rec(11, { id: 's-2' }));
    const r = (await mikeRecords.list(U)).records.find((x) => x.id === 's-2')!;
    expect(r.kept).toBe(true);
    expect(r.updatedAt).toBe(11);
  });

  it('puts back an older copy left by a stopped save', async () => {
    await mikeRecords.save(U, rec(20, { id: 's-3' }));
    const live = [...fsMock.keys()].find((k) => k.endsWith('s-3.bin'))!;
    const f = fsMock.get(live);
    fsMock.delete(live);
    fsMock.set(live + '.old', f!);
    expect((await mikeRecords.list(U)).records.map((r) => r.id)).toContain('s-3');
    await mikeRecords.save(U, rec(21, { id: 's-3' }));
    expect((await mikeRecords.list(U)).records.find((r) => r.id === 's-3')!.updatedAt).toBe(21);
  });

  it('stores the key with the device-only option, and replaces a wrong-length key', async () => {
    const name = [...secure.__m.keys()].find((k) => k.includes(U))!;
    expect(secure.__m.get(name)).toMatch(/^[0-9a-f]{64}$/);
    expect(secure.setItemAsync.mock.calls[0][2]).toEqual({ keychainAccessible: 'when-unlocked-this-device-only' });
    secure.__m.set(name, 'abcd');
    await mikeRecords.save(U, rec(30, { id: 's-4' }));
    expect(secure.__m.get(name)).toMatch(/^[0-9a-f]{64}$/);
    const out = await mikeRecords.list(U);
    expect(out.records.map((r) => r.id)).toContain('s-4');
    expect(out.unreadable.length).toBeGreaterThan(0); // the earlier files can no longer be opened
  });

  it('purges an undecryptable file once its modification time is over 30 days old', async () => {
    await mikeRecords.save(U2, rec(1, { id: 's-9', updatedAt: Date.now() }));
    const path = [...fsMock.keys()].find((k) => k.endsWith('s-9.bin'))!;
    fsMock.get(path)!.bytes[40] ^= 1;
    expect(await mikeRecords.purgeExpired(U2, Date.now())).toBe(0);
    fsMock.get(path)!.mtime = Date.now() - 31 * 24 * 60 * 60 * 1000;
    expect(await mikeRecords.purgeExpired(U2, Date.now())).toBe(1);
    expect(fsMock.has(path)).toBe(false);
  });
});
