import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis, { type RedisOptions } from 'ioredis';
import { setTimeout as sleep } from 'node:timers/promises';

import { AppConfigService } from '../../config/app-config.service';

const SHUTDOWN_TIMEOUT_MS = 2_000;
const LOADING_POLL_MS = 100;

type RedisFailure = { code: string; hint: string };

/** Redis/server error text can contain credentials. Report a classified cause,
 * never the raw AUTH command, URL, password, or server-provided message. */
function connectionFailure(error: unknown): RedisFailure {
  const record = error as { code?: unknown; message?: unknown } | null;
  const code = typeof record?.code === 'string' ? record.code : '';
  const message = typeof record?.message === 'string' ? record.message : '';
  if (code === 'ECONNREFUSED') {
    return {
      code,
      hint: 'Redis is not accepting connections at this host and port. Check the service and its published port.',
    };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return {
      code,
      hint: 'REDIS_HOST could not be resolved. A Docker or Railway private hostname is not a host-machine address.',
    };
  }
  if (code === 'ETIMEDOUT' || code === 'REDIS_STARTUP_TIMEOUT') {
    return {
      code,
      hint: 'Redis did not complete its connection and PING within REDIS_CONNECT_TIMEOUT_MS. Check the endpoint, REDIS_TLS and server readiness.',
    };
  }
  if (
    /(?:^|:\s*)(WRONGPASS|NOAUTH)\b/i.test(message) ||
    /\bAUTH\b.*(?:password|configured)/i.test(message)
  ) {
    return {
      code: /(?:^|:\s*)NOAUTH\b/i.test(message) ? 'NOAUTH' : 'WRONGPASS',
      hint: 'Redis authentication failed. Check REDIS_PASSWORD against this Redis server; a container PING without authentication does not test the API settings.',
    };
  }
  if (/^NOPERM\b/i.test(message)) {
    return {
      code: 'NOPERM',
      hint: 'The Redis account cannot run the required readiness command. Check its ACL permissions.',
    };
  }
  if (/^LOADING\b/i.test(message)) {
    return {
      code: 'LOADING',
      hint: 'Redis is still loading its dataset and cannot serve requests. Wait for Redis readiness and retry startup.',
    };
  }
  if (/DB index|invalid database/i.test(message)) {
    return { code: 'REDIS_DB_INVALID', hint: 'REDIS_DB is not available on this Redis server.' };
  }
  if (
    /^(?:ERR_(?:SSL|TLS)_[A-Z0-9_]+|CERT_HAS_EXPIRED|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY)$/.test(
      code,
    )
  ) {
    return {
      code,
      hint: 'Redis TLS negotiation or certificate verification failed. Check REDIS_TLS, the endpoint and the trusted CA; do not disable certificate verification.',
    };
  }
  if (code === 'ECONNRESET' || code === 'EPIPE' || /^Connection is closed\.?$/.test(message)) {
    return {
      code: code || 'CONNECTION_CLOSED',
      hint: 'The server closed the connection before Redis was ready. Check the effective host, port, TLS and authentication settings.',
    };
  }
  return {
    code: 'REDIS_CONNECTION_FAILED',
    hint: 'Redis connection or readiness failed. Check the effective Redis settings and the Redis server logs.',
  };
}

function cancelled(): Error {
  return new Error('Redis startup cancelled because the application is shutting down.');
}

async function bounded<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw cancelled();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          Object.assign(new Error('Redis readiness timed out.'), { code: 'REDIS_STARTUP_TIMEOUT' }),
        ),
      timeoutMs,
    );
    abort = () => reject(cancelled());
    signal?.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        if (signal?.aborted) throw cancelled();
        return operation();
      }),
      deadline,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client?: Redis;
  private ready = false;
  private stopping = false;
  private readonly startupAbort = new AbortController();

  constructor(private readonly config: AppConfigService) {}

  async onModuleInit(): Promise<void> {
    const options: RedisOptions = {
      host: this.config.get('REDIS_HOST'),
      port: this.config.get('REDIS_PORT'),
      password: this.config.get('REDIS_PASSWORD') || undefined,
      db: this.config.get('REDIS_DB'),
      tls: this.config.get('REDIS_TLS') ? {} : undefined,
      connectTimeout: this.config.get('REDIS_CONNECT_TIMEOUT_MS'),
      maxRetriesPerRequest: 3,
      // ioredis INFO readiness polling owns an uncancellable loading timer.
      // The bounded startup PING below proves readiness without that timer;
      // Redis rejects PING with LOADING until its dataset is available.
      enableReadyCheck: false,
      enableAutoPipelining: true,
      lazyConnect: true,
    };
    const attempts = this.config.get('STARTUP_MAX_RETRIES');
    const baseMs = this.config.get('STARTUP_RETRY_BASE_MS');
    const capMs = this.config.get('STARTUP_RETRY_CAP_MS');
    const signal = this.startupAbort.signal;
    const configuredHost = this.config.get('REDIS_HOST');
    const host = /^[a-zA-Z0-9.:[\]_-]+$/.test(configuredHost)
      ? configuredHost
      : '[invalid REDIS_HOST]';
    const endpoint = `${host}:${options.port} (TLS=${Boolean(options.tls)}, db=${options.db})`;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (signal.aborted) throw cancelled();
      let runtimeReconnect = false;
      let lastError: unknown;
      let lastPingError: unknown;
      // Startup has exactly one retry owner. Calling connect() while ioredis'
      // own reconnect has already succeeded rejects an otherwise healthy boot.
      // A fresh instance also prevents a timed-out handshake from becoming the
      // next attempt's connection, or keeping old reconnect timers alive.
      const client = new Redis({
        ...options,
        retryStrategy: (times) =>
          runtimeReconnect && !this.stopping ? Math.min(times * 200, 5_000) : null,
      });
      this.client = client;
      client.on('error', (error) => {
        lastError = error;
        if (this.client === client && !this.stopping) {
          const failure = connectionFailure(error);
          this.logger.error(`Redis error [${failure.code}]: ${failure.hint}`);
        }
      });
      const unavailable = () => {
        if (this.client === client) this.ready = false;
      };
      client.on('close', unavailable);
      client.on('end', unavailable);
      client.on('reconnecting', unavailable);
      client.on('ready', () => {
        if (this.client === client && !this.stopping && runtimeReconnect) this.ready = true;
      });

      try {
        const attemptAbort = new AbortController();
        const abortAttempt = () => attemptAbort.abort();
        signal.addEventListener('abort', abortAttempt, { once: true });
        if (signal.aborted) abortAttempt();
        try {
          await bounded(
            async () => {
              await client.connect();
              while (!attemptAbort.signal.aborted) {
                if (lastError) throw lastError;
                try {
                  if ((await client.ping()) !== 'PONG')
                    throw new Error('Unexpected Redis PING response.');
                  lastPingError = undefined;
                  return;
                } catch (error) {
                  lastPingError = error;
                  if (connectionFailure(error).code !== 'LOADING') throw error;
                }
                if (lastError) throw lastError;
                // Loading may finish within this attempt's timeout. Keep its
                // full readiness allowance without creating driver timers.
                await sleep(LOADING_POLL_MS, undefined, { signal: attemptAbort.signal });
              }
              throw cancelled();
            },
            this.config.get('REDIS_CONNECT_TIMEOUT_MS'),
            attemptAbort.signal,
          );
        } finally {
          // A timeout must stop the pending loading poll before retry backoff;
          // the application-wide signal only cancels when shutting down.
          abortAttempt();
          signal.removeEventListener('abort', abortAttempt);
        }
        if (signal.aborted) throw cancelled();
        // ioredis can emit a SELECT error and still become ready on database 0.
        // A PONG alone must not approve a different database than REDIS_DB.
        if (lastError) throw lastError;
        if (client.status !== 'ready') throw new Error('Connection is closed.');
        // Keep the existing driver readiness behavior for later reconnects.
        client.options.enableReadyCheck = true;
        runtimeReconnect = true;
        this.ready = true;
        this.logger.log(`Redis connection established at ${endpoint}`);
        return;
      } catch (error) {
        this.ready = false;
        client.disconnect();
        if (this.client === client) this.client = undefined;
        if (signal.aborted) throw cancelled();
        const failure = connectionFailure(lastError ?? lastPingError ?? error);
        this.logger.warn(
          `Redis connect attempt ${attempt}/${attempts} failed at ${endpoint} [${failure.code}]: ${failure.hint}`,
        );
        if (attempt === attempts) {
          throw Object.assign(
            new Error(
              `Redis startup failed at ${endpoint} after ${attempts} attempt(s) [${failure.code}]: ${failure.hint}`,
            ),
            { name: 'RedisStartupError', code: failure.code },
          );
        }
        const backoff = Math.min(capMs, baseMs * 2 ** (attempt - 1));
        try {
          await sleep(backoff / 2 + Math.floor(Math.random() * (backoff / 2)), undefined, {
            signal,
          });
        } catch (delayError) {
          if (signal.aborted) throw cancelled();
          throw delayError;
        }
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    this.startupAbort.abort();
    this.ready = false;
    const client = this.client;
    this.client = undefined;
    if (!client) return;
    try {
      // QUIT cannot complete on a connecting/reconnecting client. Even a ready
      // server may stop answering, so graceful shutdown also has a deadline.
      if (client.status === 'ready') await bounded(() => client.quit(), SHUTDOWN_TIMEOUT_MS);
    } catch (error) {
      this.logger.warn(`Redis shutdown forced [${connectionFailure(error).code}]`);
    } finally {
      client.disconnect();
    }
  }

  getClient(): Redis {
    if (!this.client) throw new Error('Redis client not initialized');
    return this.client;
  }

  isReady(): boolean {
    return this.ready && this.client?.status === 'ready';
  }

  async ping(): Promise<boolean> {
    try {
      const pong = await this.client?.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }
}
