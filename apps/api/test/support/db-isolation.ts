/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any --
 * Same lazy-require contract as the gated specs themselves: with the DB gates
 * unset nothing here may load the generated Prisma client or open a pool.
 */

/**
 * Isolation boundaries for the DB-gated suites.
 *
 * These suites all talk to ONE database. Historically they kept themselves
 * clean with table-wide `TRUNCATE` and unscoped `deleteMany({})`/`count()`,
 * which is correct only when exactly one suite is running. Under parallel
 * workers one suite wipes rows another is mid-assertion on, which is why
 * jest.config.cjs used to pin `maxWorkers: 1` for any gated run.
 *
 * Serialising the whole gated run is a workaround, not a boundary: it hides
 * the missing isolation and costs the wall-clock of every future suite. This
 * module supplies the two boundaries that actually fix it.
 *
 *  1. `fixturePrefix` — a per-suite namespace. Every id/email a suite invents
 *     carries its prefix, so cleanup is a prefix match over rows the suite
 *     genuinely owns. Concurrent suites become invisible to each other.
 *     The prefix is DETERMINISTIC (no worker id, no randomness) so that a
 *     crashed run leaves rows the next run reclaims rather than orphans.
 *
 *  2. `acquireAdvisoryLock` — for the one case a namespace cannot express: a
 *     suite that intentionally mutates SHARED rows table-wide and asserts on
 *     table-wide totals. The lifecycle backfill is exactly that — a backfill
 *     scans every row by definition, and `totals.written`/`totals.scanned`
 *     are global by construction. It takes the lock EXCLUSIVE; every other
 *     suite that writes the same table takes it SHARED, so those suites still
 *     run concurrently with each other and only the backfill serialises.
 */

/**
 * THE CANONICAL LOCK ORDER, which every suite must follow:
 *
 *     providerLifecycle -> outbox -> workAccessGrants -> serviceRequests
 *     -> marketRegistry -> mediaAssets
 *
 * Acquire in that order, release in the reverse. Two suites taking two locks
 * in opposite orders deadlock, and a deadlocked CI job presents as a hang
 * rather than as a failure — so a new resource goes on the END of this list,
 * never in the middle, and a suite that needs a subset still takes what it
 * needs in this relative order.
 *
 * A suite must also clean up the rows it owns BEFORE releasing the lock that
 * guards them; releasing first leaves its fixtures visible to whichever suite
 * was waiting.
 */

/** Postgres advisory-lock keys. Arbitrary but must be unique per resource and
 *  stable across runs; collisions would serialise unrelated suites. */
const LOCK_KEYS = {
  /** The `ProviderProfile` lifecycle axes that the Sprint 7 backfill rewrites. */
  providerLifecycle: 907_001,
  /** The outbox queue. `claimBatch` is a queue CONSUMER: it claims whatever is
   *  pending, so it sees rows that no fixture namespace can hide from it. A
   *  suite that drives the worker needs the queue to itself. */
  outbox: 907_002,
  /** The seeded Role / Permission / RolePermission baseline. `seed()` upserts
   *  a fixed set of GLOBAL rows, and the idempotency spec asserts on
   *  table-wide counts of them, so seeders must not overlap it — or each
   *  other, since two concurrent upserts of the same row race. */
  seed: 907_003,
  /** `ProviderWorkAccessGrant`. The expiry sweep is a queue CONSUMER like the
   *  outbox: `runOnce` scans the whole table for grants that are due and
   *  reports `scanned` as a table-wide count, so no fixture namespace can hide
   *  another suite's grant from it.
   *
   *  Added in Sprint 9B.21 after a NEW, unrelated suite shifted worker
   *  scheduling and put a grant-creating suite alongside the sweep for the
   *  first time. The assertion `scanned: 0` — "nothing anywhere is due yet" —
   *  had been true only by luck of ordering. */
  workAccessGrants: 907_004,
  /** `ServiceRequest`. The marketplace preview is a global READER: its query
   *  is `{ status: 'OPEN_FOR_BIDS', deletedAt: null }` with no ownership
   *  scope, because that is the production surface — a preview shows the
   *  marketplace, not the viewer's own rows. So no fixture namespace can hide
   *  another suite's open request from it, exactly as with the outbox and the
   *  grant sweep.
   *
   *  Added in the 9B.22 post-merge repair. `sprint02-constraints` creates an
   *  OPEN_FOR_BIDS request with NO coordinates, and the preview projects a
   *  coordinate-less row to `cellLat: null, cellLng: null` — which the
   *  reconstruction test counts as a second cell and fails on 'Expected 1,
   *  Received 2'. `geo-fanout` is the same hazard with real coordinates in a
   *  different cell. Neither is a snapping defect: the preview's own 25
   *  fixtures snap to one cell with ~24 km of headroom to the cell edge.
   *
   *  The preview suite takes this EXCLUSIVE for its whole run; every suite
   *  that creates, updates or deletes a ServiceRequest takes it SHARED, so
   *  those writers still run beside each other and only the global reader
   *  excludes them. */
  serviceRequests: 907_005,
  /** The `platform_supported_markets` PlatformSetting row — the operator's
   *  market registry.
   *
   *  Added in Sprint 09B.29 Phase 5 (C2). It is ONE global row that the
   *  onboarding write path now reads on every LOCATION patch, and the C2 suite
   *  has to disable a market at runtime to prove that a withdrawal takes
   *  effect immediately. A fixture namespace cannot express that: there is no
   *  per-suite copy of the registry to scope to.
   *
   *  ON THE END of the order, per the rule above — a new resource never goes
   *  in the middle.
   *
   *  HONEST LIMIT OF WHAT THIS LOCK CURRENTLY BUYS. Only the C2 suite takes
   *  it, so today it guards against a second registry-mutating suite rather
   *  than against the readers. What actually keeps the readers safe is that
   *  C2 mutates ONLY market codes no other suite names, and never touches the
   *  seeded SY/SE/SA rows every other harness patches LOCATION with. If a
   *  future suite starts mutating a shared market code, the readers must begin
   *  taking this lock SHARED — that is a change to them, not to this key. */
  marketRegistry: 907_006,
  /** `MediaAsset`. `scanPending()` examines every PENDING asset in the
   *  database and the media sweeps examine every asset past retention — global
   *  by design, correct in production, and invisible to a fixture namespace.
   *
   *  Added in Sprint 09B.29 Phase 5 for a failure that was observed rather than
   *  predicted: `phase3-journey-c-activation` asserts its sweep reports
   *  `examined: 1, failed: 0` and got `examined: 2, failed: 1` — it had swept a
   *  sibling suite's asset. The suite was not broken; nothing excluded the
   *  others from a sweep that reaches everything.
   *
   *  Suites that RUN a global media sweep take it EXCLUSIVE; suites that merely
   *  create `MediaAsset` rows take it SHARED, so those still run beside each
   *  other and only a sweep excludes them. */
  mediaAssets: 907_007,
} as const;

export type LockResource = keyof typeof LOCK_KEYS;

/**
 * The canonical order, as DATA rather than as a comment a caller has to obey.
 *
 * `acquireAdvisoryLocks` sorts every request into this order, so a suite that
 * lists its locks in any order still takes them in the right one. The rule that
 * a new resource goes on the END still holds — this list is the rule, now
 * enforced rather than described.
 */
const CANONICAL_ORDER: readonly LockResource[] = [
  'seed',
  'providerLifecycle',
  'outbox',
  'workAccessGrants',
  'serviceRequests',
  'marketRegistry',
  'mediaAssets',
];
export type LockMode = 'exclusive' | 'shared';

const ADVISORY_LOCK_TIMEOUT_MS = 120_000;

export interface HeldLock {
  release(): Promise<void>;
}

/**
 * The fixture namespace for `suite`. Every row a suite creates should carry
 * this prefix in its primary key (or, for users, its email local part) so the
 * suite can clean up by prefix instead of by truncation.
 */
export function fixturePrefix(suite: string): string {
  return `it-${suite}-`;
}

/**
 * A suite-owned email domain. Same idea as `fixturePrefix`, for the suites
 * whose fixtures are created through the service layer and therefore keyed by
 * email rather than by an id the test chooses.
 */
export function fixtureEmailDomain(suite: string): string {
  return `${suite}.integration.test`;
}

/**
 * Force a single pooled connection.
 *
 * Session-level advisory locks belong to the CONNECTION that took them. Prisma
 * pools, so `pg_advisory_lock` and its matching unlock can otherwise land on
 * different sessions — the lock would leak and the unlock would silently
 * return false. A dedicated client pinned to one connection makes the pair
 * land on the same session by construction.
 */
function singleConnectionUrl(raw: string): string {
  const url = new URL(raw);
  url.searchParams.set('connection_limit', '1');
  url.searchParams.set('pool_timeout', '30');
  return url.toString();
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Run `fn` while holding the lock, releasing it however `fn` ends.
 *
 * The right shape when the critical section is a single call rather than a
 * whole suite — seeding, say — because it keeps the hold as short as the work.
 */
export async function withAdvisoryLock<T>(
  resource: LockResource,
  mode: LockMode,
  fn: () => Promise<T>,
): Promise<T> {
  const lock = await acquireAdvisoryLock(resource, mode);
  try {
    return await fn();
  } finally {
    await lock.release();
  }
}

/**
 * Take a Postgres advisory lock and hold it until `release()`.
 *
 * Uses `pg_try_advisory_lock*` in a bounded poll rather than the blocking
 * `pg_advisory_lock*`: a lock leaked by a crashed run then fails HERE, by
 * name, instead of hanging the suite until jest's timeout kills it with a
 * message that says nothing about locking.
 *
 * THE POLL IS ALSO WHAT PREVENTS A DEADLOCK, AND THAT IS NOT OBVIOUS.
 *
 * Sprint 09B.29 Phase 5 tried replacing it with blocking `pg_advisory_lock`
 * plus `lock_timeout`, to stop an EXCLUSIVE acquirer starving behind the ~20
 * suites that hold `providerLifecycle` SHARED. Blocking locks queue, and a
 * waiting exclusive request blocks NEW shared acquisitions — which fixes the
 * starvation and introduces something far worse.
 *
 * The lock graph makes that fatal. Every suite takes the resources in the
 * canonical order, so no two suites can deadlock on a PAIR. But a QUEUED
 * exclusive request on an EARLIER resource turns a later shared acquisition
 * into a blocking wait, and that closes a cycle the ordering rule was never
 * designed to cover:
 *
 *   marketplace-preview  holds providerLifecycle(S), waits serviceRequests(X)
 *   provider-journey     waits providerLifecycle(X) — and now blocks new (S)
 *   any third suite      holds serviceRequests(S), wants providerLifecycle(S)
 *                        and is blocked behind that queued (X)
 *
 * Measured: 32 suites and 851 tests failed, 1368 of them timing out on a
 * SHARED acquisition that had never had to wait for anything before.
 *
 * So the try-lock's refusal to queue is a feature. It can starve a writer; it
 * cannot convoy the entire run behind one. If the starvation needs addressing,
 * the answer is to shorten how long the EXCLUSIVE holder needs the lock, or to
 * reduce the number of whole-run shared holders — not to make acquisition
 * fair.
 */
export interface LockSpec {
  resource: LockResource;
  mode: LockMode;
}

/**
 * Take a SET of locks atomically, or none of them.
 *
 * WHY THIS EXISTS, AND WHAT IT REPLACES
 *
 * Sixteen suites needed more than one resource and took them with sequential
 * `acquireAdvisoryLock` calls. That is hold-and-wait, and on a slow runner it
 * is the difference between a green job and a red one. `provider-journey` is
 * the worst case and the one CI reported:
 *
 *     providerLifecycle(X)  acquired
 *     outbox(X)             waits up to 120s — while STILL HOLDING lifecycle(X)
 *
 * The `outbox` suite holds its lock for its whole run, so that wait is real.
 * For its duration every one of the ~24 suites that want providerLifecycle
 * SHARED is blocked behind an exclusive holder that is not doing any work — it
 * is queueing for something else. One slow acquisition became a cascade of
 * timeouts across unrelated suites, which is exactly the shape CI showed:
 * outbox AND providerLifecycle failing together.
 *
 * Taking the set all-or-nothing removes hold-and-wait, which is one of the four
 * conditions a deadlock needs. Combined with the canonical ordering that is
 * already here, the lock graph now has two independent reasons it cannot cycle.
 *
 * It also stops the amplification: a suite that cannot get its whole set holds
 * NOTHING while it waits, so nobody is ever blocked by a waiter.
 *
 * THE BACKOFF IS RANDOMISED, AND THAT IS NOT DECORATION. Two suites wanting
 * overlapping sets can release-and-retry in lockstep forever, each politely
 * dropping what the other needs at the same instant. Jitter is what makes one
 * of them win.
 *
 * ONE CONNECTION FOR THE WHOLE SET. Session advisory locks belong to their
 * connection, so the set shares a single pinned client: four locks used to mean
 * four connections per suite, which mattered — `bound-db-pool.cjs` exists
 * because this suite can exhaust Postgres' `max_connections`.
 */
export async function acquireAdvisoryLocks(
  specs: readonly LockSpec[],
  timeoutMs = ADVISORY_LOCK_TIMEOUT_MS,
): Promise<HeldLock> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('acquireAdvisoryLocks requires DATABASE_URL; the gated suites set it.');
  }
  if (specs.length === 0) {
    return { release: async () => undefined };
  }

  // Sorted into the canonical order rather than trusted to arrive in it.
  const ordered = [...specs].sort(
    (a, b) => CANONICAL_ORDER.indexOf(a.resource) - CANONICAL_ORDER.indexOf(b.resource),
  );
  for (const spec of ordered) {
    if (!CANONICAL_ORDER.includes(spec.resource)) {
      throw new Error(`"${spec.resource}" is missing from CANONICAL_ORDER in db-isolation.ts`);
    }
  }

  const { PrismaClient } =
    require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');

  const client: any = new PrismaClient({
    datasources: { db: { url: singleConnectionUrl(databaseUrl) } },
    log: ['error'],
  });

  const unlockOf = (mode: LockMode) =>
    mode === 'shared' ? 'pg_advisory_unlock_shared' : 'pg_advisory_unlock';

  /** Drop everything taken so far, in reverse. Never throws. */
  const releaseHeld = async (held: LockSpec[]): Promise<void> => {
    for (const spec of [...held].reverse()) {
      await client
        .$queryRawUnsafe(`SELECT ${unlockOf(spec.mode)}($1::bigint)`, LOCK_KEYS[spec.resource])
        .catch(() => undefined);
    }
  };

  const deadline = Date.now() + timeoutMs;
  const waitStart = Date.now();
  let blockedOn: LockSpec | null = null;

  try {
    for (;;) {
      const held: LockSpec[] = [];
      let complete = true;

      for (const spec of ordered) {
        const tryFn =
          spec.mode === 'shared' ? 'pg_try_advisory_lock_shared' : 'pg_try_advisory_lock';
        const rows: Array<{ locked: boolean }> = await client.$queryRawUnsafe(
          `SELECT ${tryFn}($1::bigint) AS locked`,
          LOCK_KEYS[spec.resource],
        );
        if (rows[0]?.locked) {
          held.push(spec);
          continue;
        }
        // Not available: drop everything and come back with nothing held.
        blockedOn = spec;
        complete = false;
        await releaseHeld(held);
        break;
      }

      if (complete) {
        const waited = Date.now() - waitStart;
        if (waited >= 5_000) {
          console.warn(
            `[db-isolation] waited ${waited}ms for {${ordered
              .map((l) => `${l.resource}:${l.mode[0]}`)
              .join(', ')}} (budget ${timeoutMs}ms)`,
          );
        }
        let released = false;
        return {
          async release(): Promise<void> {
            if (released) return;
            released = true;
            await releaseHeld(ordered);
            await client.$disconnect().catch(() => undefined);
          },
        };
      }

      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out after ${timeoutMs}ms taking {${ordered
            .map((l) => `${l.resource}:${l.mode}`)
            .join(', ')}}; blocked on "${blockedOn?.resource}" (${blockedOn?.mode}). ` +
            'Another suite holds it, or a crashed run leaked it.',
        );
      }

      // Randomised: a fixed delay lets two suites with overlapping sets
      // release and retry in lockstep indefinitely.
      await sleep(25 + Math.floor(Math.random() * 75));
    }
  } catch (err) {
    await client.$disconnect().catch(() => undefined);
    throw err;
  }
}

export async function acquireAdvisoryLock(
  resource: LockResource,
  mode: LockMode = 'exclusive',
  timeoutMs = ADVISORY_LOCK_TIMEOUT_MS,
): Promise<HeldLock> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('acquireAdvisoryLock requires DATABASE_URL; the gated suites set it.');
  }

  const { PrismaClient } =
    require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');

  const client: any = new PrismaClient({
    datasources: { db: { url: singleConnectionUrl(databaseUrl) } },
    log: ['error'],
  });

  const key = LOCK_KEYS[resource];
  const tryFn = mode === 'shared' ? 'pg_try_advisory_lock_shared' : 'pg_try_advisory_lock';
  const unlockFn = mode === 'shared' ? 'pg_advisory_unlock_shared' : 'pg_advisory_unlock';

  const deadline = Date.now() + timeoutMs;
  const waitStart = Date.now();
  try {
    for (;;) {
      const rows: Array<{ locked: boolean }> = await client.$queryRawUnsafe(
        `SELECT ${tryFn}($1::bigint) AS locked`,
        key,
      );
      if (rows[0]?.locked) {
        // Permanent diagnostic, not test-only scaffolding. A try-lock that does
        // not queue can starve, and the only symptom of near-starvation is a
        // long wait that still succeeded — invisible on a fast machine and a
        // timeout on a slow one. Reporting the tail makes the margin
        // measurable BEFORE it becomes a red CI job. The threshold is high
        // enough that a healthy run prints nothing.
        const waited = Date.now() - waitStart;
        if (waited >= 5_000) {
          console.warn(
            `[db-isolation] waited ${waited}ms for the ${mode} lock on "${resource}" ` +
              `(budget ${timeoutMs}ms)`,
          );
        }
        break;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out after ${timeoutMs}ms taking the ${mode} advisory lock on "${resource}" ` +
            `(key ${key}). Another suite is holding it, or a crashed run leaked it.`,
        );
      }
      await sleep(25);
    }
  } catch (err) {
    await client.$disconnect().catch(() => undefined);
    throw err;
  }

  let released = false;
  return {
    async release(): Promise<void> {
      if (released) return;
      released = true;
      // Disconnecting would drop the lock anyway (Postgres releases session
      // locks when the session ends); unlocking first keeps the intent legible
      // and keeps the pair symmetric if this ever moves to a shared client.
      await client.$queryRawUnsafe(`SELECT ${unlockFn}($1::bigint)`, key).catch(() => undefined);
      await client.$disconnect().catch(() => undefined);
    },
  };
}

/**
 * Register a Jest fixture whose setup budget is shorter than lock acquisition.
 * Jest does not cancel timed-out hooks. Keep setup separate so a late lock
 * cannot start fixture writes after teardown, and release it even in that case.
 */
export function registerLockedFixture(
  specs: readonly LockSpec[],
  setupTimeoutMs: number,
  setup: () => Promise<void>,
  teardown: () => Promise<void>,
): void {
  let locks: HeldLock | undefined;
  let tornDown = false;

  beforeAll(async () => {
    const acquired = await acquireAdvisoryLocks(specs);
    if (tornDown) return acquired.release();
    locks = acquired;
  }, ADVISORY_LOCK_TIMEOUT_MS + setupTimeoutMs);

  beforeAll(async () => {
    if (locks) await setup();
  }, setupTimeoutMs);

  afterAll(async () => {
    tornDown = true;
    if (!locks) return;
    try {
      await teardown();
    } finally {
      await locks.release();
    }
  });
}
