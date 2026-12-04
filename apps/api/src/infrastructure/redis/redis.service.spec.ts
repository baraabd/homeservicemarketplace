import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { RedisOptions } from 'ioredis';

import type { AppConfigService } from '../../config/app-config.service';

type ConnectOutcome = 'resolve' | Error | ((client: FakeRedis) => Promise<void>);
const connectQueue: ConnectOutcome[] = [];

class FakeRedis extends EventEmitter {
  public status = 'wait';
  constructor(readonly options: RedisOptions) {
    super();
  }
  public connect = jest.fn().mockImplementation(async () => {
    if (['connecting', 'connect', 'ready'].includes(this.status)) {
      throw new Error('Redis is already connecting/connected');
    }
    this.status = 'connecting';
    const outcome = connectQueue.shift();
    if (outcome instanceof Error) {
      this.emit('error', outcome);
      this.status = 'end';
      this.emit('close');
      throw new Error('Connection is closed.');
    }
    if (typeof outcome === 'function') await outcome(this);
    this.status = 'ready';
    this.emit('ready');
  });
  public ping = jest.fn().mockResolvedValue('PONG');
  public quit = jest.fn().mockResolvedValue('OK');
  public disconnect = jest.fn().mockImplementation(() => {
    this.status = 'end';
    this.emit('end');
  });
}

const fakeInstances: FakeRedis[] = [];
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((options: RedisOptions) => {
    const instance = new FakeRedis(options);
    fakeInstances.push(instance);
    return instance;
  }),
}));

import { RedisService } from './redis.service';

function mkConfig(overrides: Record<string, unknown> = {}): AppConfigService {
  const values: Record<string, unknown> = {
    REDIS_HOST: 'localhost',
    REDIS_PORT: 6379,
    REDIS_PASSWORD: '',
    REDIS_DB: 0,
    REDIS_TLS: false,
    REDIS_CONNECT_TIMEOUT_MS: 100,
    STARTUP_MAX_RETRIES: 3,
    STARTUP_RETRY_BASE_MS: 1,
    STARTUP_RETRY_CAP_MS: 2,
    ...overrides,
  };
  return { get: (key: string) => values[key] } as unknown as AppConfigService;
}

function refused(): Error {
  return Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
}

describe('RedisService startup and lifecycle', () => {
  beforeEach(() => {
    fakeInstances.length = 0;
    connectQueue.length = 0;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('requires a ready connection and a successful PING before reporting readiness', async () => {
    const service = new RedisService(mkConfig());
    const startup = service.onModuleInit();
    expect(service.isReady()).toBe(false);
    await startup;
    expect(fakeInstances[0].connect).toHaveBeenCalledTimes(1);
    expect(fakeInstances[0].ping).toHaveBeenCalledTimes(1);
    expect(service.isReady()).toBe(true);
    await service.onModuleDestroy();
  });

  it('disposes each failed attempt and succeeds with a fresh connection inside the retry budget', async () => {
    connectQueue.push(refused(), refused(), 'resolve');
    const service = new RedisService(mkConfig());
    await service.onModuleInit();
    expect(fakeInstances).toHaveLength(3);
    for (const client of fakeInstances.slice(0, 2)) {
      expect(client.connect).toHaveBeenCalledTimes(1);
      expect(client.disconnect).toHaveBeenCalledTimes(1);
      expect(client.quit).not.toHaveBeenCalled();
    }
    expect(service.getClient()).toBe(fakeInstances[2]);
    expect(service.isReady()).toBe(true);
    await service.onModuleDestroy();
  });

  it('retains the socket error behind ioredis generic close, and stops all clients on exhaustion', async () => {
    connectQueue.push(refused(), refused());
    const service = new RedisService(mkConfig({ STARTUP_MAX_RETRIES: 2 }));
    await expect(service.onModuleInit()).rejects.toMatchObject({
      name: 'RedisStartupError',
      code: 'ECONNREFUSED',
      message: expect.stringContaining('localhost:6379 (TLS=false, db=0)'),
    });
    expect(service.isReady()).toBe(false);
    expect(() => service.getClient()).toThrow('not initialized');
    for (const client of fakeInstances) {
      expect(client.disconnect).toHaveBeenCalledTimes(1);
      expect(client.quit).not.toHaveBeenCalled();
    }
    await service.onModuleDestroy();
  });

  it.each([
    ['WRONGPASS invalid username-password pair', 'WRONGPASS'],
    ['Ready check failed: NOAUTH Authentication required.', 'NOAUTH'],
    ['ERR DB index is out of range', 'REDIS_DB_INVALID'],
    ['NOPERM no permission for ping', 'NOPERM'],
    ['LOADING Redis is loading the dataset in memory', 'LOADING'],
  ])(
    'reports the actionable %s cause instead of generic connection closed',
    async (message, code) => {
      connectQueue.push(new Error(message));
      const service = new RedisService(mkConfig({ STARTUP_MAX_RETRIES: 1 }));
      await expect(service.onModuleInit()).rejects.toMatchObject({ code });
    },
  );

  it('does not expose credentials or raw server text in fatal errors or logs', async () => {
    const secret = 'fixture-password-not-for-logs';
    connectQueue.push(
      new Error(`WRONGPASS password=${secret} rediss://default:${secret}@redis.invalid`),
    );
    const service = new RedisService(mkConfig({ STARTUP_MAX_RETRIES: 1, REDIS_PASSWORD: secret }));
    let failure: unknown;
    try {
      await service.onModuleInit();
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ code: 'WRONGPASS' });
    const output = JSON.stringify({
      failure: String(failure),
      logs: [
        (Logger.prototype.error as jest.Mock).mock.calls,
        (Logger.prototype.warn as jest.Mock).mock.calls,
      ],
    });
    expect(output).not.toContain(secret);
    expect(output).not.toContain('rediss://default');
  });

  it('does not print an accidentally configured credential URL as REDIS_HOST', async () => {
    connectQueue.push(refused());
    const service = new RedisService(
      mkConfig({
        STARTUP_MAX_RETRIES: 1,
        REDIS_HOST: 'redis://default:secret-value@host:6379',
      }),
    );
    await expect(service.onModuleInit()).rejects.toThrow('[invalid REDIS_HOST]:6379');
    expect(JSON.stringify((Logger.prototype.warn as jest.Mock).mock.calls)).not.toContain(
      'secret-value',
    );
  });

  it('rejects a SELECT error without polling even if the driver reports ready on database 0', async () => {
    connectQueue.push(async (client) => {
      client.emit('error', new Error('ERR DB index is out of range'));
      client.ping.mockRejectedValue(new Error('LOADING Redis is loading the dataset'));
    });
    const service = new RedisService(mkConfig({ STARTUP_MAX_RETRIES: 1, REDIS_DB: 99 }));
    await expect(service.onModuleInit()).rejects.toMatchObject({ code: 'REDIS_DB_INVALID' });
    expect(fakeInstances[0].ping).not.toHaveBeenCalled();
    expect(fakeInstances[0].disconnect).toHaveBeenCalledTimes(1);
    expect(service.isReady()).toBe(false);
  });

  it('has only manual startup retries, then permits the existing bounded runtime reconnect', async () => {
    const service = new RedisService(mkConfig());
    const startup = service.onModuleInit();
    const strategy = fakeInstances[0].options.retryStrategy!;
    expect(strategy(1)).toBeNull();
    expect(fakeInstances[0].options.enableReadyCheck).toBe(false);
    await startup;
    expect(strategy(1)).toBe(200);
    expect(strategy(1_000)).toBe(5_000);
    expect(fakeInstances[0].options.enableReadyCheck).toBe(true);
    await service.onModuleDestroy();
    expect(strategy(1)).toBeNull();
  });

  it('tracks runtime loss and recovery and ignores late events from discarded attempts', async () => {
    connectQueue.push(refused(), 'resolve');
    const service = new RedisService(mkConfig());
    await service.onModuleInit();
    const [old, current] = fakeInstances;
    old.emit('close');
    expect(service.isReady()).toBe(true);
    current.status = 'reconnecting';
    current.emit('reconnecting');
    expect(service.isReady()).toBe(false);
    old.status = 'ready';
    old.emit('ready');
    expect(service.isReady()).toBe(false);
    current.status = 'ready';
    current.emit('ready');
    expect(service.isReady()).toBe(true);
    await service.onModuleDestroy();
  });

  it('bounds a handshake that opens TCP but never becomes ready', async () => {
    connectQueue.push(() => new Promise(() => undefined));
    const service = new RedisService(
      mkConfig({ STARTUP_MAX_RETRIES: 1, REDIS_CONNECT_TIMEOUT_MS: 10 }),
    );
    await expect(service.onModuleInit()).rejects.toMatchObject({ code: 'REDIS_STARTUP_TIMEOUT' });
    expect(fakeInstances[0].disconnect).toHaveBeenCalledTimes(1);
  });

  it('bounds a PING that never resolves after the driver reports ready', async () => {
    connectQueue.push(async (client) => {
      client.ping.mockImplementation(() => new Promise(() => undefined));
    });
    const service = new RedisService(
      mkConfig({ STARTUP_MAX_RETRIES: 1, REDIS_CONNECT_TIMEOUT_MS: 10 }),
    );
    await expect(service.onModuleInit()).rejects.toMatchObject({ code: 'REDIS_STARTUP_TIMEOUT' });
    expect(service.isReady()).toBe(false);
    expect(fakeInstances[0].disconnect).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending connection without waiting for its timeout or starting another attempt', async () => {
    connectQueue.push(() => new Promise(() => undefined));
    const service = new RedisService(mkConfig({ REDIS_CONNECT_TIMEOUT_MS: 60_000 }));
    const rejection = expect(service.onModuleInit()).rejects.toThrow('startup cancelled');
    await Promise.resolve();
    await service.onModuleDestroy();
    await rejection;
    expect(fakeInstances).toHaveLength(1);
    expect(fakeInstances[0].disconnect).toHaveBeenCalled();
    expect(fakeInstances[0].quit).not.toHaveBeenCalled();
  });

  it('cancels retry backoff immediately', async () => {
    connectQueue.push(refused());
    const service = new RedisService(
      mkConfig({ STARTUP_RETRY_BASE_MS: 60_000, STARTUP_RETRY_CAP_MS: 60_000 }),
    );
    const rejection = expect(service.onModuleInit()).rejects.toThrow('startup cancelled');
    while (fakeInstances[0].disconnect.mock.calls.length === 0)
      await new Promise((resolve) => setImmediate(resolve));
    await service.onModuleDestroy();
    await rejection;
    expect(fakeInstances).toHaveLength(1);
  });

  it('cancels a pending startup PING even after the driver has reported ready', async () => {
    connectQueue.push(async (client) => {
      client.ping.mockImplementation(() => new Promise(() => undefined));
    });
    const service = new RedisService(mkConfig({ REDIS_CONNECT_TIMEOUT_MS: 60_000 }));
    const rejection = expect(service.onModuleInit()).rejects.toThrow('startup cancelled');
    while (fakeInstances[0].ping.mock.calls.length === 0)
      await new Promise((resolve) => setImmediate(resolve));
    await service.onModuleDestroy();
    await rejection;
    expect(fakeInstances).toHaveLength(1);
    expect(service.isReady()).toBe(false);
    expect(fakeInstances[0].disconnect).toHaveBeenCalled();
  });

  it('cannot begin a connection after shutdown has already cancelled startup', async () => {
    const service = new RedisService(mkConfig());
    const rejection = expect(service.onModuleInit()).rejects.toThrow('startup cancelled');
    await service.onModuleDestroy();
    await rejection;
    expect(fakeInstances[0].connect).not.toHaveBeenCalled();
    expect(service.isReady()).toBe(false);
  });

  it('attempts graceful QUIT for a ready client and always disconnects on shutdown', async () => {
    const service = new RedisService(mkConfig());
    await service.onModuleInit();
    fakeInstances[0].quit.mockRejectedValueOnce(new Error('connection gone'));
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    expect(fakeInstances[0].quit).toHaveBeenCalledTimes(1);
    expect(fakeInstances[0].disconnect).toHaveBeenCalledTimes(1);
    expect(service.isReady()).toBe(false);
  });

  it('bounds graceful shutdown when the server does not answer QUIT', async () => {
    const service = new RedisService(mkConfig());
    await service.onModuleInit();
    jest.useFakeTimers();
    fakeInstances[0].quit.mockImplementation(() => new Promise(() => undefined));
    const shutdown = service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(2_000);
    await shutdown;
    expect(fakeInstances[0].disconnect).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('forwards the configured endpoint and authentication without changing readiness safeguards', async () => {
    const service = new RedisService(
      mkConfig({
        REDIS_HOST: 'redis.internal',
        REDIS_PORT: 6390,
        REDIS_DB: 2,
        REDIS_PASSWORD: 'fixture-only',
        REDIS_TLS: true,
        REDIS_CONNECT_TIMEOUT_MS: 7_777,
      }),
    );
    await service.onModuleInit();
    expect(fakeInstances[0].options).toMatchObject({
      host: 'redis.internal',
      port: 6390,
      db: 2,
      password: 'fixture-only',
      tls: {},
      connectTimeout: 7_777,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      enableAutoPipelining: true,
      lazyConnect: true,
    });
    await service.onModuleDestroy();
  });

  it('omits empty authentication and TLS, and ping returns false on command failure', async () => {
    const service = new RedisService(mkConfig());
    await service.onModuleInit();
    expect(fakeInstances[0].options.password).toBeUndefined();
    expect(fakeInstances[0].options.tls).toBeUndefined();
    fakeInstances[0].ping.mockRejectedValueOnce(new Error('down'));
    await expect(service.ping()).resolves.toBe(false);
    await service.onModuleDestroy();
    await expect(service.ping()).resolves.toBe(false);
  });
});
