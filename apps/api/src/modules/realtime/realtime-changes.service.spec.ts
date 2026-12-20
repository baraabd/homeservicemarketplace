import { EventEmitter } from 'node:events';
import type { RealtimeEvent } from '@homeservicemarketplace/contracts';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import { changedDomains, RealtimeChangesService } from './realtime-changes.service';

const event = (type: RealtimeEvent['type'], payload: unknown): RealtimeEvent => ({
  type,
  payload,
  occurredAt: new Date().toISOString(),
  v: 1,
  userId: 'private-test-user',
});

describe('revision hints', () => {
  it('includes all dependent domains and never stores transient typing', () => {
    expect(changedDomains(event('resource.changed', { domain: 'jobs' }))).toEqual(['jobs', 'chat']);
    expect(changedDomains(event('resource.changed', { domain: 'capabilities' }))).toEqual([
      'capabilities',
      'jobs',
      'chat',
    ]);
    expect(changedDomains(event('notification.created', { resourceType: 'BOOKING' }))).toEqual([
      'notifications',
      'jobs',
      'chat',
    ]);
    expect(changedDomains(event('support.typing', {}))).toEqual([]);
    expect(changedDomains(event('resource.changed', { domain: 'foreign' }))).toEqual([]);
  });
  it('drops the baseline if Redis loses a write, never trusting a stale marker', async () => {
    const redis = {
      getClient: jest.fn(() => {
        throw new Error('unavailable');
      }),
    };
    const changes = new RealtimeChangesService(redis as unknown as RedisService);
    await changes.mark(event('message.created', { text: 'private' }));
    expect(await changes.snapshot('private-test-user')).toBeNull();
    expect(redis.getClient).toHaveBeenCalledTimes(1);
    changes.onModuleDestroy();
  });
});

// Two independent Redis connections sharing a stable account hash and one cluster key.
function replicas() {
  let epoch: string | null = null;
  const account = '11111111-1111-1111-1111-111111111111';
  function replica() {
    const client = Object.assign(new EventEmitter(), {
      status: 'ready',
      del: jest.fn(async () => {
        epoch = null;
        return 1;
      }),
      multi: () => {
        let candidate: string | null = null;
        const commands = {
          hsetnx: () => commands,
          hset: () => commands,
          hmget: () => commands,
          expire: () => commands,
          set: (_key: string, value: string) => {
            candidate = value;
            return commands;
          },
          get: () => commands,
          exec: async () => {
            if (!candidate) return [[null, 0], [new Error('lost marker')], [null, 1]];
            epoch ??= candidate;
            return [
              [null, 0],
              [null, 1],
              [null, [account, null, null, null, null]],
              [null, 'OK'],
              [null, epoch],
            ];
          },
        };
        return commands;
      },
    });
    const service = new RealtimeChangesService({
      getClient: () => client,
    } as unknown as RedisService);
    service.onApplicationBootstrap();
    return { service, client };
  }
  return { writer: replica(), reader: replica() };
}

describe('cluster revision recovery', () => {
  it('invalidates a peer baseline after a failed transaction command', async () => {
    const { writer, reader } = replicas();
    const before = await reader.service.snapshot('u');
    expect(before).not.toBeNull();
    expect(await writer.service.snapshot('u')).toEqual(before);
    await writer.service.mark(event('message.created', {}));
    const after = await reader.service.snapshot('u');
    expect(after).not.toBeNull();
    expect(after?.epoch).not.toEqual(before?.epoch);
    expect(await writer.service.snapshot('u')).toEqual(after);
    writer.service.onModuleDestroy();
    reader.service.onModuleDestroy();
  });

  it('invalidates across replicas on reconnect and stops listening on teardown', async () => {
    const { writer, reader } = replicas();
    const before = await reader.service.snapshot('u');
    writer.client.status = 'reconnecting';
    await writer.service.mark(event('message.created', {}));
    expect(await writer.service.snapshot('u')).toBeNull();
    writer.client.status = 'ready';
    writer.client.emit('ready');
    const after = await reader.service.snapshot('u');
    expect(after?.epoch).not.toEqual(before?.epoch);
    reader.client.emit('ready');
    expect((await writer.service.snapshot('u'))?.epoch).not.toEqual(after?.epoch);
    writer.service.onModuleDestroy();
    reader.service.onModuleDestroy();
    expect(writer.client.listenerCount('ready')).toBe(0);
  });

  it('retries a failed shared invalidation while withholding the local baseline', async () => {
    jest.useFakeTimers();
    const { writer, reader } = replicas();
    try {
      const before = await reader.service.snapshot('u');
      writer.client.del.mockRejectedValueOnce(new Error('unavailable'));
      await writer.service.mark(event('message.created', {}));
      expect(await writer.service.snapshot('u')).toBeNull();
      await jest.advanceTimersByTimeAsync(5000);
      expect(writer.client.del).toHaveBeenCalledTimes(2);
      const after = await reader.service.snapshot('u');
      expect(after?.epoch).not.toEqual(before?.epoch);
      expect(await writer.service.snapshot('u')).toEqual(after);
    } finally {
      writer.service.onModuleDestroy();
      reader.service.onModuleDestroy();
      jest.useRealTimers();
    }
  });
});
