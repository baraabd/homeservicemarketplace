import { Logger } from '@nestjs/common';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import type { AppConfigService } from '../../config/app-config.service';
import { RedisService } from './redis.service';

// Use the real pinned ioredis driver and real loopback sockets. This small RESP
// peer controls handshake/connection failures without stopping a shared Redis
// service or requiring a Redis executable in the hermetic API test lane.
type PeerOptions = {
  dropFirst?: boolean;
  dropAll?: boolean;
  silent?: boolean;
  authError?: string;
  requireAuth?: boolean;
  invalidDb?: boolean;
  loading?: boolean;
  infoError?: string;
  pingError?: string;
};

function parseCommand(buffer: Buffer): { args: string[]; consumed: number } | null {
  const firstLine = buffer.indexOf('\r\n');
  if (firstLine < 0) return null;
  const count = Number(buffer.toString('utf8', 1, firstLine));
  let offset = firstLine + 2;
  const args: string[] = [];
  for (let index = 0; index < count; index++) {
    const line = buffer.indexOf('\r\n', offset);
    if (line < 0) return null;
    const length = Number(buffer.toString('utf8', offset + 1, line));
    const start = line + 2;
    if (buffer.length < start + length + 2) return null;
    args.push(buffer.toString('utf8', start, start + length));
    offset = start + length + 2;
  }
  return { args, consumed: offset };
}

async function startPeer(options: PeerOptions = {}) {
  const sockets = new Set<Socket>();
  const commands: string[] = [];
  let connections = 0;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
    connections++;
    if (options.dropAll || (options.dropFirst && connections === 1)) {
      socket.destroy();
      return;
    }
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      if (options.silent) return;
      buffer = Buffer.concat([buffer, chunk]);
      let parsed: ReturnType<typeof parseCommand>;
      while ((parsed = parseCommand(buffer))) {
        buffer = buffer.subarray(parsed.consumed);
        const command = parsed.args[0].toLowerCase();
        commands.push(command);
        if (command === 'auth' && options.authError) {
          socket.write(`-${options.authError}\r\n`);
        } else if (command === 'select' && options.invalidDb) {
          socket.write('-ERR DB index is out of range\r\n');
        } else if ((command === 'info' || command === 'ping') && options.requireAuth) {
          socket.write('-NOAUTH Authentication required.\r\n');
        } else if (command === 'info' && options.infoError) {
          socket.write(`-${options.infoError}\r\n`);
        } else if (command === 'info') {
          const value = `redis_version:7.4.0\r\nloading:${options.loading ? 1 : 0}\r\nloading_eta_seconds:3600\r\n`;
          socket.write(`$${Buffer.byteLength(value)}\r\n${value}\r\n`);
        } else if (command === 'ping' && (options.pingError || options.loading)) {
          socket.write(`-${options.pingError || 'LOADING Redis is loading the dataset'}\r\n`);
        } else if (command === 'ping') {
          socket.write('+PONG\r\n');
        } else if (command === 'quit') {
          socket.end('+OK\r\n');
        } else {
          socket.write('+OK\r\n');
        }
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => connections,
    sockets: () => sockets.size,
    commands: () => [...commands],
    setLoading: (loading: boolean) => {
      options.loading = loading;
    },
    dropConnections: () => {
      for (const socket of sockets) socket.destroy();
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

function mkConfig(port: number, overrides: Record<string, unknown> = {}): AppConfigService {
  const values: Record<string, unknown> = {
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: port,
    REDIS_PASSWORD: '',
    REDIS_DB: 0,
    REDIS_TLS: false,
    REDIS_CONNECT_TIMEOUT_MS: 1_000,
    STARTUP_MAX_RETRIES: 2,
    STARTUP_RETRY_BASE_MS: 10,
    STARTUP_RETRY_CAP_MS: 10,
    ...overrides,
  };
  return { get: (key: string) => values[key] } as unknown as AppConfigService;
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Redis lifecycle condition did not settle.');
    await sleep(10);
  }
}

describe('RedisService with the real ioredis driver', () => {
  const peers: Awaited<ReturnType<typeof startPeer>>[] = [];
  const services: RedisService[] = [];
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    for (const service of services.splice(0)) await service.onModuleDestroy();
    for (const peer of peers.splice(0)) await peer.close();
    jest.restoreAllMocks();
  });

  async function setup(options: PeerOptions, overrides: Record<string, unknown> = {}) {
    const peer = await startPeer(options);
    peers.push(peer);
    const service = new RedisService(mkConfig(peer.port, overrides));
    services.push(service);
    return { peer, service };
  }

  it('recovers after the first connection fails instead of rejecting an already-restored client', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const { peer, service } = await setup(
      { dropFirst: true },
      {
        STARTUP_RETRY_BASE_MS: 600,
        STARTUP_RETRY_CAP_MS: 600,
      },
    );
    // Previously ioredis reconnected after 200ms, then the outer retry called
    // connect() at 300ms and rejected "already connecting/connected" despite
    // the driver already being ready. The configured retry budget was lost.
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(peer.connections()).toBe(2);
    expect(service.isReady()).toBe(true);
    await expect(service.ping()).resolves.toBe(true);
  });

  it('does not keep reconnecting after the configured startup budget fails', async () => {
    const { peer, service } = await setup({ dropAll: true });
    await expect(service.onModuleInit()).rejects.toMatchObject({ name: 'RedisStartupError' });
    expect(peer.connections()).toBe(2);
    await sleep(250);
    expect(peer.connections()).toBe(2);
    expect(service.isReady()).toBe(false);
    await waitFor(() => peer.sockets() === 0);
  });

  it('preserves the actual refusal code instead of the generic connect() close error', async () => {
    const unused = await startPeer();
    const port = unused.port;
    await unused.close();
    const service = new RedisService(mkConfig(port, { STARTUP_MAX_RETRIES: 1 }));
    services.push(service);
    await expect(service.onModuleInit()).rejects.toMatchObject({
      code: 'ECONNREFUSED',
      message: expect.stringContaining(`127.0.0.1:${port}`),
    });
  });

  it.each([
    [{ requireAuth: true }, {}, 'NOAUTH'],
    [
      { authError: 'WRONGPASS invalid username-password pair' },
      { REDIS_PASSWORD: 'fixture-only' },
      'WRONGPASS',
    ],
    [{ invalidDb: true }, { REDIS_DB: 99 }, 'REDIS_DB_INVALID'],
  ] as const)(
    'rejects a real driver handshake failure %# without accepting a PONG from the wrong configuration',
    async (peerOptions, config, code) => {
      const { service } = await setup(peerOptions, { ...config, STARTUP_MAX_RETRIES: 1 });
      await expect(service.onModuleInit()).rejects.toMatchObject({ code });
      expect(service.isReady()).toBe(false);
    },
  );

  it('bounds startup even when TCP opens but the Redis handshake never answers', async () => {
    const { peer, service } = await setup(
      { silent: true },
      {
        REDIS_CONNECT_TIMEOUT_MS: 80,
        STARTUP_MAX_RETRIES: 1,
      },
    );
    await expect(service.onModuleInit()).rejects.toMatchObject({ code: 'REDIS_STARTUP_TIMEOUT' });
    await waitFor(() => peer.sockets() === 0);
    expect(service.isReady()).toBe(false);
  });

  it('continues to reconnect automatically after a successful startup', async () => {
    const { peer, service } = await setup({});
    await service.onModuleInit();
    peer.dropConnections();
    await waitFor(() => !service.isReady());
    await waitFor(() => service.isReady());
    expect(peer.connections()).toBe(2);
    await expect(service.ping()).resolves.toBe(true);
  });

  it('waits for loading to finish inside the same startup attempt and deadline', async () => {
    const { peer, service } = await setup({ loading: true });
    const startup = service.onModuleInit();
    await waitFor(() => peer.commands().includes('ping'));
    expect(service.isReady()).toBe(false);
    peer.setLoading(false);
    await startup;
    expect(service.isReady()).toBe(true);
    expect(peer.connections()).toBe(1);
    expect(peer.commands().filter((command) => command === 'ping').length).toBeGreaterThan(1);
    expect(peer.commands()).not.toContain('info');
    expect(service.getClient().options.enableReadyCheck).toBe(true);
  });

  it('stops loading polls and closes the socket when the startup deadline expires', async () => {
    const { peer, service } = await setup(
      { loading: true },
      { REDIS_CONNECT_TIMEOUT_MS: 80, STARTUP_MAX_RETRIES: 1 },
    );
    await expect(service.onModuleInit()).rejects.toMatchObject({ code: 'LOADING' });
    expect(service.isReady()).toBe(false);
    await waitFor(() => peer.sockets() === 0);
    const commandsAfterFailure = peer.commands();
    // INFO's built-in loading retry would otherwise leave a 10-second timer.
    expect(commandsAfterFailure).not.toContain('info');
    await sleep(150);
    expect(peer.commands()).toEqual(commandsAfterFailure);
    expect(peer.connections()).toBe(1);
  });

  it('cancels a loading startup without waiting for its deadline or polling after shutdown', async () => {
    const { peer, service } = await setup({ loading: true }, { REDIS_CONNECT_TIMEOUT_MS: 60_000 });
    const rejection = expect(service.onModuleInit()).rejects.toThrow('startup cancelled');
    await waitFor(() => peer.commands().includes('ping'));
    await service.onModuleDestroy();
    await rejection;
    await waitFor(() => peer.sockets() === 0);
    const commandsAfterShutdown = peer.commands();
    await sleep(150);
    expect(peer.commands()).toEqual(commandsAfterShutdown);
    expect(peer.connections()).toBe(1);
    expect(service.isReady()).toBe(false);
  });

  it('reports ACL failures safely without ioredis INFO warnings exposing server text', async () => {
    const secret = 'fixture-secret-must-not-be-logged';
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { peer, service } = await setup(
      { infoError: `NOPERM ${secret}`, pingError: `NOPERM ${secret}` },
      { STARTUP_MAX_RETRIES: 1 },
    );
    await expect(service.onModuleInit()).rejects.toMatchObject({ code: 'NOPERM' });
    expect(peer.commands()).not.toContain('info');
    expect(warning).not.toHaveBeenCalled();
    expect(JSON.stringify((Logger.prototype.warn as jest.Mock).mock.calls)).not.toContain(secret);
  });
});
