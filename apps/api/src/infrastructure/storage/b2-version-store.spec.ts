import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@homeservicemarketplace/database';
import { PrismaB2VersionStore } from './b2-version-store';

describe('B2 version store failure handling', () => {
  it('does not claim a write when the conflicting writer has already released', async () => {
    const db = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      b2ObjectVersion: { findUnique: jest.fn().mockResolvedValue(null) },
    } as unknown as PrismaClient;
    const store = new PrismaB2VersionStore(db, 'fixture');
    await expect(store.begin('digest', 'token')).resolves.toBe('busy');
  });

  it('propagates database failures rather than reporting missing content or successful erasure', async () => {
    const failure = new Error('test-db-offline');
    const db = {
      $executeRaw: jest.fn().mockRejectedValue(failure),
      b2ObjectVersion: { findUnique: jest.fn().mockRejectedValue(failure) },
    } as unknown as PrismaClient;
    const store = new PrismaB2VersionStore(db, 'fixture');
    await expect(store.lookup('digest')).rejects.toBe(failure);
    await expect(store.begin('digest', 'token')).rejects.toBe(failure);
    await expect(store.retire('digest')).rejects.toBe(failure);
  });
});

const dbSuite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
dbSuite('B2 version store on PostgreSQL', () => {
  let db: PrismaClient;
  let store: PrismaB2VersionStore;
  let key: string;

  beforeAll(async () => {
    const { PrismaClient } = await import('@homeservicemarketplace/database');
    db = new PrismaClient();
    store = new PrismaB2VersionStore(db, 'fixture-bucket');
  });
  beforeEach(() => {
    key = createHash('sha256').update(randomUUID()).digest('hex');
  });
  afterEach(async () => {
    await db.b2ObjectVersion.deleteMany({ where: { keyHash: key } });
  });
  afterAll(async () => db.$disconnect());

  async function expireLease() {
    await db.$executeRaw`
      UPDATE "B2ObjectVersion" SET "leaseUntil" = clock_timestamp() - INTERVAL '1 second'
      WHERE "keyHash" = ${key}
    `;
  }

  it('pins unused upload grants for erasure and refuses to reserve a retired key', async () => {
    await Promise.all([store.reserve(key), store.reserve(key)]);
    expect(await store.hasBinding(key)).toBe(true);
    expect(await store.lookup(key)).toBeNull();
    const other = new PrismaB2VersionStore(db, 'different-bucket');
    await expect(other.reserve(key)).rejects.toThrow('b2-bucket-mismatch');
    expect(await store.retire(key)).toBe(true);
    await expect(store.reserve(key)).rejects.toThrow('b2-reservation-unavailable');
    expect(await store.begin(key, 'late')).toBe('exists');
  });

  it('preserves active leases and committed versions through repeated reservations', async () => {
    await store.reserve(key);
    expect(await store.begin(key, 'owner')).toBe('claimed');
    await store.reserve(key);
    expect(await store.begin(key, 'other')).toBe('busy');
    expect(await store.commit(key, 'owner', 'v1')).toBe(true);
    await store.reserve(key);
    expect(await store.lookup(key)).toBe('v1');
  });

  it('admits only one of multiple writers and binds exactly its version across restarts', async () => {
    expect(await store.hasBinding(key)).toBe(false);
    expect(await store.lookup(key)).toBeNull();
    const tokens = Array.from({ length: 10 }, () => randomUUID());
    const outcomes = await Promise.all(tokens.map((token) => store.begin(key, token)));
    expect(outcomes.filter((result) => result === 'claimed')).toHaveLength(1);
    expect(outcomes.filter((result) => result === 'busy')).toHaveLength(9);
    const winner = tokens[outcomes.indexOf('claimed')];
    expect(await store.hasBinding(key)).toBe(true);
    expect(await store.lookup(key)).toBeNull();
    expect(await store.retire(key)).toBe(false);
    expect(await store.commit(key, 'other', 'stale')).toBe(false);
    expect(await store.commit(key, winner, 'v1')).toBe(true);
    await store.release(key, winner);
    const restarted = new PrismaB2VersionStore(db, 'fixture-bucket');
    expect(await restarted.hasBinding(key)).toBe(true);
    expect(await restarted.begin(key, 'other')).toBe('exists');
    expect(await restarted.commit(key, winner, 'v2')).toBe(false);
    expect(await restarted.lookup(key)).toBe('v1');
    expect(await restarted.retire(key)).toBe(true);
    expect(await store.lookup(key)).toBeNull();
    expect(await store.begin(key, 'later')).toBe('exists');
  });

  it('releases only the owner and fences late completions after lease expiry and takeover', async () => {
    expect(await store.begin(key, 'first')).toBe('claimed');
    await store.release(key, 'other');
    expect(await store.begin(key, 'second')).toBe('busy');
    await store.release(key, 'first');
    expect(await store.hasBinding(key)).toBe(true);
    expect(await store.begin(key, 'second')).toBe('claimed');
    await expireLease();
    expect(await store.commit(key, 'second', 'stale')).toBe(false);
    expect(await store.begin(key, 'third')).toBe('claimed');
    await store.release(key, 'second');
    expect(await store.commit(key, 'second', 'stale')).toBe(false);
    expect(await store.commit(key, 'third', 'latest')).toBe(true);
    expect(await store.lookup(key)).toBe('latest');
  });

  it.each(['absent', 'expired'])('tombstones an %s claim and never reopens it', async (state) => {
    if (state === 'expired') {
      expect(await store.begin(key, 'old')).toBe('claimed');
      await expireLease();
    }
    expect(await store.retire(key)).toBe(true);
    await store.release(key, 'old');
    expect(await store.hasBinding(key)).toBe(true);
    expect(await store.retire(key)).toBe(true);
    expect(await store.commit(key, 'old', 'late')).toBe(false);
    expect(await store.begin(key, 'fresh')).toBe('exists');
    expect(await store.lookup(key)).toBeNull();
  });

  it('serializes a first claim against retirement of a missing key', async () => {
    const [claimed, retired] = await Promise.all([store.begin(key, 'writer'), store.retire(key)]);
    expect([claimed, retired]).toEqual(retired ? ['exists', true] : ['claimed', false]);
    expect(await store.commit(key, 'writer', 'version')).toBe(!retired);
    expect(await store.lookup(key)).toBe(retired ? null : 'version');
  });

  it('prevents a different bucket reading, reclaiming, binding or retiring this digest', async () => {
    const other = new PrismaB2VersionStore(db, 'different-bucket');
    expect(await store.begin(key, 'mine')).toBe('claimed');
    await other.release(key, 'mine');
    expect(await other.commit(key, 'mine', 'wrong')).toBe(false);
    expect(await store.begin(key, 'other')).toBe('busy');
    await store.release(key, 'mine');
    await expect(other.begin(key, 'theirs')).rejects.toThrow('b2-bucket-mismatch');
    expect(await store.begin(key, 'retry')).toBe('claimed');
    expect(await store.commit(key, 'retry', 'correct')).toBe(true);
    await expect(other.lookup(key)).rejects.toThrow('b2-bucket-mismatch');
    await expect(other.hasBinding(key)).rejects.toThrow('b2-bucket-mismatch');
    expect(await other.retire(key)).toBe(false);
    expect(await store.lookup(key)).toBe('correct');
  });
});
