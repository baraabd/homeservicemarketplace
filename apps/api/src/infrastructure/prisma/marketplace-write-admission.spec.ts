import { Prisma } from '@homeservicemarketplace/database';

import type { AppConfigService } from '../../config/app-config.service';
import { MarketplaceWriteAdmission } from './marketplace-write-admission';

function pause() {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return { wait, resume };
}

const overload = {
  status: 503,
  code: 'DEPENDENCY_UNAVAILABLE',
  details: { reason: 'WRITE_CAPACITY', retryAfterSeconds: 2 },
};

describe('Marketplace write admission', () => {
  afterEach(() => jest.useRealTimers());

  it('does not send a hot request to Prisma in parallel and lets unrelated work proceed', async () => {
    const queue = new MarketplaceWriteAdmission();
    const gate = pause();
    const started: number[] = [];
    const submit = (id: number) =>
      queue.run('request:one', async () => {
        started.push(id);
        if (id === 1) await gate.wait;
        return id;
      });
    const bids = Array.from({ length: 200 }, (_, i) => submit(i + 1));
    expect(started).toEqual([1]);
    await expect(queue.run('room:two', async () => true)).resolves.toBe(true);
    gate.resume();
    const order = Array.from({ length: 200 }, (_, i) => i + 1);
    expect(await Promise.all(bids)).toEqual(order);
    expect(started).toEqual(order);
  });

  it('leaves room for unrelated writes during a burst of direct invitations', async () => {
    const queue = new MarketplaceWriteAdmission();
    const gate = pause();
    const invite = jest.fn(() => gate.wait);
    const requests = Array.from({ length: 500 }, () => queue.run('target:same', invite));
    expect(invite).toHaveBeenCalledTimes(4);
    await expect(queue.run('request:other', async () => true)).resolves.toBe(true);
    gate.resume();
    await Promise.all(requests);
    expect(invite).toHaveBeenCalledTimes(500);
  });

  it.each([
    [12, 8],
    [6, 4],
    [2, 1],
    [1, 1],
  ])('limits active work with a pool of %i', async (size, bound) => {
    const queue = new MarketplaceWriteAdmission({
      get: () => `postgresql://localhost/hsm?connection_limit=${size}`,
    } as unknown as AppConfigService);
    const gate = pause();
    const write = jest.fn(() => gate.wait);
    const writes = Array.from({ length: 750 }, (_, i) => queue.run(`room:${i}`, write));
    expect(write).toHaveBeenCalledTimes(bound);
    gate.resume();
    await Promise.all(writes);
    expect(write).toHaveBeenCalledTimes(750);
  });

  it('does not let a blocked key prevent the first eligible waiter from running', async () => {
    const queue = new MarketplaceWriteAdmission();
    const slow = pause();
    const short = pause();
    const work = [
      queue.run('request:same', () => slow.wait),
      ...Array.from({ length: 7 }, (_, i) => queue.run(`room:${i}`, () => short.wait)),
    ];
    const blocked = jest.fn(async () => 1);
    const next = queue.run('request:same', blocked);
    const free = queue.run('room:free', async () => 2);
    short.resume();
    await expect(free).resolves.toBe(2);
    expect(blocked).not.toHaveBeenCalled();
    slow.resume();
    await Promise.all([...work, next]);
    expect(blocked).toHaveBeenCalledTimes(1);
  });

  it('bounds the queue and never starts rejected or expired writes', async () => {
    jest.useFakeTimers();
    const queue = new MarketplaceWriteAdmission();
    const gate = pause();
    const head = queue.run('room:hot', () => gate.wait);
    const write = jest.fn(async () => true);
    const waiting = Array.from({ length: 1024 }, () =>
      expect(queue.run('room:hot', write)).rejects.toMatchObject(overload),
    );
    await expect(queue.run('room:hot', write)).rejects.toMatchObject(overload);
    jest.advanceTimersByTime(30_000);
    await Promise.all(waiting);
    gate.resume();
    await head;
    expect(write).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    await expect(queue.run('room:hot', write)).resolves.toBe(true);
  });

  it('releases the slot after failure without retrying an ambiguous transaction', async () => {
    const queue = new MarketplaceWriteAdmission();
    const expired = new Prisma.PrismaClientKnownRequestError('expired', {
      code: 'P2028',
      clientVersion: 'test',
      meta: { error: 'Transaction already closed.' },
    });
    const write = jest.fn().mockRejectedValue(expired);
    const rejected = queue.run('request:same', write);
    const later = queue.run('request:same', async () => 'ok');
    await expect(rejected).rejects.toBe(expired);
    expect(write).toHaveBeenCalledTimes(1);
    await expect(later).resolves.toBe('ok');
  });

  it('reports a known start failure without exposing driver details or retrying', async () => {
    const queue = new MarketplaceWriteAdmission();
    const error = new Prisma.PrismaClientKnownRequestError('details', {
      code: 'P2028',
      clientVersion: 'test',
      meta: { error: 'Unable to start a transaction in the given time.' },
    });
    const write = jest.fn().mockRejectedValue(error);
    await expect(queue.run('request:one', write)).rejects.toMatchObject(overload);
    expect(write).toHaveBeenCalledTimes(1);
  });
});
