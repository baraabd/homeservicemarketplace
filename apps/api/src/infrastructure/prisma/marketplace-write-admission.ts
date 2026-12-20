import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@homeservicemarketplace/database';

import { AppConfigService } from '../../config/app-config.service';
import { AppError } from '../../shared/errors/app-error';
import { configuredPoolSize, marketplaceWriteLimit } from './connection-pool';

export type WriteKey = `${'request' | 'room' | 'booking' | 'bid' | 'target' | 'seeker'}:${string}`;

// The queue stays process-wide. The recheck belongs only to the original
// authenticated request, even when another caller releases its slot.
const writeRecheck = new AsyncLocalStorage<() => Promise<void>>();

export function withWriteRecheck<T>(check: () => Promise<void>, task: () => T): T {
  return writeRecheck.run(check, task);
}

const MAX_WAITING = 1_024;
const MAX_WAIT_MS = 30_000;

class InterruptedAuthorization extends Error {}

/** Catch only on the read-only authorization step before any mutation.
 * The marker must escape the transaction so Prisma rolls it back first. */
export function onWriteAuthorizationFailure(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
    throw new InterruptedAuthorization('Transaction lost during authorization', { cause: error });
  }
  throw error;
}

interface Waiter {
  key: WriteKey;
  deadline: number;
  timer: NodeJS.Timeout;
  admit: () => void;
  reject: (error: AppError) => void;
}

function busy() {
  return new AppError(
    'DEPENDENCY_UNAVAILABLE',
    'The service is busy. Please try again shortly.',
    503,
    {
      reason: 'WRITE_CAPACITY',
      retryAfterSeconds: 2,
    },
  );
}

/** One bounded queue per API process, before any transaction acquires a
 * connection. PostgreSQL locks, constraints and authorization inside the
 * admitted operation remain authoritative across replicas. */
@Injectable()
export class MarketplaceWriteAdmission {
  private readonly limit: number;
  private active = 0;
  private readonly running = new Map<WriteKey, number>();
  private readonly waiting = new Set<Waiter>();

  constructor(@Optional() config?: AppConfigService) {
    this.limit = marketplaceWriteLimit(configuredPoolSize(config?.get('DATABASE_URL')));
  }

  async run<T>(
    key: WriteKey,
    write: () => Promise<T>,
    options?: { retryAuthorization?: boolean },
  ): Promise<T> {
    const delayed = !this.available(key);
    const recheck = writeRecheck.getStore();
    if (delayed) await this.wait(key);
    else this.reserve(key);
    try {
      // A caller may have logged out or rotated credentials while queued.
      // Keep this inside the slot and before acquiring transaction locks.
      if (delayed && recheck) await recheck();
      try {
        return await write();
      } catch (error) {
        if (
          !(error instanceof InterruptedAuthorization) ||
          !options?.retryAuthorization ||
          !recheck
        )
          throw error;
        // Stay in this slot. Revalidate the original session and rerun the
        // entire keyed operation once, including fresh access and replay checks.
        await recheck();
        return await write();
      }
    } catch (error) {
      // Neither failed acquisition nor interrupted authorization made a
      // change. Preserve uncertain write and commit errors verbatim.
      if (error instanceof InterruptedAuthorization) throw busy();
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2028' &&
        error.meta?.error === 'Unable to start a transaction in the given time.'
      )
        throw busy();
      throw error;
    } finally {
      this.release(key);
    }
  }

  private available(key: WriteKey) {
    // Direct requests share a provider read lock. The others contend for
    // exclusive row locks and cannot usefully run in parallel on one key.
    const perKey = key.startsWith('target:') ? Math.max(1, Math.floor(this.limit / 2)) : 1;
    return this.active < this.limit && (this.running.get(key) ?? 0) < perKey;
  }

  private reserve(key: WriteKey) {
    this.active++;
    this.running.set(key, (this.running.get(key) ?? 0) + 1);
  }

  private wait(key: WriteKey) {
    if (this.waiting.size >= MAX_WAITING) throw busy();
    return new Promise<void>((admit, reject) => {
      const waiter: Waiter = {
        key,
        admit,
        reject,
        deadline: performance.now() + MAX_WAIT_MS,
        timer: setTimeout(() => {
          if (this.waiting.delete(waiter)) reject(busy());
        }, MAX_WAIT_MS),
      };
      this.waiting.add(waiter);
    });
  }

  private release(key: WriteKey) {
    this.active--;
    const count = this.running.get(key)! - 1;
    if (count === 0) this.running.delete(key);
    else this.running.set(key, count);
    // FIFO among eligible waiters. One hot request cannot hold the next
    // free connection idle while unrelated chats are ready. Recheck the
    // monotonic deadline in case the event loop delayed the timeout.
    for (const waiter of this.waiting) {
      if (!this.available(waiter.key)) continue;
      clearTimeout(waiter.timer);
      this.waiting.delete(waiter);
      if (performance.now() >= waiter.deadline) {
        waiter.reject(busy());
        continue;
      }
      this.reserve(waiter.key);
      waiter.admit();
      break;
    }
  }
}
