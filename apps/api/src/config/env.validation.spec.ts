import { validateEnv } from './env.validation';

const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  MONGODB_URI: 'mongodb://localhost:27017',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6379',
  // IAM baseline: the env schema enforces JWT_ACCESS_SECRET >= 32 chars.
  JWT_ACCESS_SECRET: 'test_test_test_test_test_test_test_1234',
};

describe('validateEnv', () => {
  it('pins at most one primary administrator by ID, never by email or role list', () => {
    const read = (PRIMARY_ADMIN_USER_ID: string) =>
      validateEnv({ ...baseEnv, PRIMARY_ADMIN_USER_ID }).PRIMARY_ADMIN_USER_ID;
    expect(read('  ')).toBeUndefined();
    expect(read(' admin-id_1 ')).toBe('admin-id_1');
    for (const invalid of ['id1,id2', 'someone@example.test', '*', 'id1 id2', 'x'.repeat(129)]) {
      expect(() => read(invalid)).toThrow(/PRIMARY_ADMIN_USER_ID/);
    }
  });

  it('accepts a complete minimal env', () => {
    const env = validateEnv({ ...baseEnv });
    expect(env.NODE_ENV).toBe('test');
    expect(env.PORT).toBe(4000);
    expect(env.REDIS_PORT).toBe(6379);
  });

  it('applies default values for optional vars', () => {
    const env = validateEnv({ ...baseEnv });
    expect(env.APP_ENV).toBe('dev');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.STARTUP_MAX_RETRIES).toBe(5);
    expect(env.STARTUP_RETRY_BASE_MS).toBe(200);
    expect(env.STARTUP_RETRY_CAP_MS).toBe(5000);
    expect(env.DATABASE_CONNECT_TIMEOUT_MS).toBe(10_000);
    expect(env.MONGODB_SERVER_SELECTION_TIMEOUT_MS).toBe(5_000);
    expect(env.MONGODB_MAX_POOL_SIZE).toBe(20);
    expect(env.AUTH_ANTI_ENUM_DELAY_MS).toBe(200);
    expect(env.AUTH_REQUIRE_EMAIL_VERIFICATION).toBe(true);
    expect(env.AUTH_COOKIE_PREFIX).toBe('hsm');
    expect(env.MONEY_RECONCILIATION_ENABLED).toBe(false);
  });

  it('enables program scheduling by default and allows a worker-free process', () => {
    expect(validateEnv({ ...baseEnv }).PROGRAMS_WORKER_ENABLED).toBe(true);
    const isolated = validateEnv({ ...baseEnv, PROGRAMS_WORKER_ENABLED: 'false' });
    expect(isolated.PROGRAMS_WORKER_ENABLED).toBe(false);
    expect(isolated.TRACKING_WORKER_ENABLED).toBe(true);
  });

  it('allows the API to start without Search Console credentials in Compose', () => {
    const env = validateEnv({
      ...baseEnv,
      GSC_SITE_URL: '',
      GSC_PRIVATE_KEY: '',
      GSC_CLIENT_EMAIL: '',
    });
    expect(env.GSC_SITE_URL).toBeUndefined();
    expect(env.GSC_CLIENT_EMAIL).toBeUndefined();
    expect(env.GSC_PRIVATE_KEY).toBeUndefined();
  });

  it('requires an explicit reconciliation rollout switch', () => {
    expect(
      validateEnv({ ...baseEnv, MONEY_RECONCILIATION_ENABLED: 'true' })
        .MONEY_RECONCILIATION_ENABLED,
    ).toBe(true);
    expect(
      validateEnv({ ...baseEnv, MONEY_RECONCILIATION_ENABLED: 'false' })
        .MONEY_RECONCILIATION_ENABLED,
    ).toBe(false);
  });

  it('accepts an explicit cookie namespace and refuses malformed identifiers', () => {
    expect(validateEnv({ ...baseEnv, AUTH_COOKIE_PREFIX: 'hsm_staging' }).AUTH_COOKIE_PREFIX).toBe(
      'hsm_staging',
    );
    for (const prefix of ['', 'hsm;other', 'HSM', 'hsm-prod', 'hsm\n', 'x'.repeat(33)]) {
      expect(() => validateEnv({ ...baseEnv, AUTH_COOKIE_PREFIX: prefix })).toThrow(
        /AUTH_COOKIE_PREFIX/,
      );
    }
  });

  describe('required vars', () => {
    it('throws when DATABASE_URL is missing', () => {
      const { DATABASE_URL: _unused, ...rest } = baseEnv;
      expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
    });

    it('throws when DATABASE_URL is an empty string', () => {
      expect(() => validateEnv({ ...baseEnv, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    });

    // Sprint 4 — MONGODB_URI is no longer unconditionally required. It is
    // required exactly when MONGODB_ENABLED is true; see
    // docs/adr/0002-mongodb.md. The four cases below pin both halves of that
    // contract so neither can regress into the other.
    it('boots WITHOUT MONGODB_URI when Mongo is disabled (the default)', () => {
      const { MONGODB_URI: _unused, ...rest } = baseEnv;
      const env = validateEnv(rest);
      expect(env.MONGODB_ENABLED).toBe(false);
      expect(env.MONGODB_URI).toBeUndefined();
    });

    it('throws when MONGODB_ENABLED=true and MONGODB_URI is missing', () => {
      const { MONGODB_URI: _unused, ...rest } = baseEnv;
      expect(() => validateEnv({ ...rest, MONGODB_ENABLED: 'true' })).toThrow(/MONGODB_URI/);
    });

    it('throws when MONGODB_ENABLED=true and MONGODB_URI is an empty string', () => {
      expect(() => validateEnv({ ...baseEnv, MONGODB_ENABLED: 'true', MONGODB_URI: '' })).toThrow(
        /MONGODB_URI/,
      );
    });

    it('accepts MONGODB_ENABLED=true with a URI', () => {
      const env = validateEnv({ ...baseEnv, MONGODB_ENABLED: 'true' });
      expect(env.MONGODB_ENABLED).toBe(true);
      expect(env.MONGODB_URI).toBe('mongodb://localhost:27017');
    });

    it('aggregates multiple issues in a single error message', () => {
      try {
        validateEnv({ NODE_ENV: 'bogus' });
        fail('validateEnv should have thrown');
      } catch (err) {
        expect((err as Error).message).toMatch(/NODE_ENV/);
        expect((err as Error).message).toMatch(/DATABASE_URL/);
        // MONGODB_URI is deliberately NOT expected here any more: with Mongo
        // disabled by default, its absence is not an error.
        expect((err as Error).message).toMatch(/JWT_ACCESS_SECRET/);
      }
    });
  });

  describe('invalid values', () => {
    it('rejects an invalid NODE_ENV', () => {
      expect(() => validateEnv({ ...baseEnv, NODE_ENV: 'bogus' })).toThrow(/NODE_ENV/);
    });

    it('rejects an invalid APP_ENV', () => {
      expect(() => validateEnv({ ...baseEnv, APP_ENV: 'bogus' })).toThrow(/APP_ENV/);
    });

    it('rejects a non-numeric PORT', () => {
      expect(() => validateEnv({ ...baseEnv, PORT: 'abc' })).toThrow(/PORT/);
    });

    it('rejects an out-of-range PORT (too high)', () => {
      expect(() => validateEnv({ ...baseEnv, PORT: '99999' })).toThrow(/PORT/);
    });

    it('rejects an out-of-range PORT (zero)', () => {
      expect(() => validateEnv({ ...baseEnv, PORT: '0' })).toThrow(/PORT/);
    });

    it('rejects an out-of-range REDIS_PORT', () => {
      expect(() => validateEnv({ ...baseEnv, REDIS_PORT: '99999' })).toThrow(/REDIS_PORT/);
    });

    it('rejects a zero STARTUP_MAX_RETRIES', () => {
      expect(() => validateEnv({ ...baseEnv, STARTUP_MAX_RETRIES: '0' })).toThrow(
        /STARTUP_MAX_RETRIES/,
      );
    });

    it('rejects an invalid LOG_LEVEL', () => {
      expect(() => validateEnv({ ...baseEnv, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
    });

    it('rejects an invalid FRONTEND_URL when present', () => {
      expect(() => validateEnv({ ...baseEnv, FRONTEND_URL: 'not-a-url' })).toThrow(/FRONTEND_URL/);
    });
  });

  describe('production-mode safety', () => {
    it('still requires DATABASE_URL in production', () => {
      expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    });

    it('refuses empty DATABASE_URL in production', () => {
      expect(() => validateEnv({ ...baseEnv, NODE_ENV: 'production', DATABASE_URL: '' })).toThrow(
        /DATABASE_URL/,
      );
    });

    it('refuses empty MONGODB_URI in production', () => {
      expect(() => validateEnv({ ...baseEnv, NODE_ENV: 'production', MONGODB_URI: '' })).toThrow(
        /MONGODB_URI/,
      );
    });

    // ── Sprint 9B.14 — the dev shortcut that must not exist in production ──

    it('refuses AUTH_REQUIRE_EMAIL_VERIFICATION=false in production', () => {
      // With it off, `register` marks the account verified and ACTIVE itself
      // and hands back a challenge that will never verify. Locally that saves
      // a round-trip; in production it is a signup funnel with no proof of
      // mailbox control at the bottom of it.
      expect(() =>
        validateEnv({
          ...baseEnv,
          NODE_ENV: 'production',
          AUTH_REQUIRE_EMAIL_VERIFICATION: 'false',
        }),
      ).toThrow(/AUTH_REQUIRE_EMAIL_VERIFICATION/);
    });

    it('names what is wrong with it, not just the variable', () => {
      // An operator reading a boot failure needs to know the consequence, or
      // the temptation is to assume the check is over-strict and remove it.
      expect(() =>
        validateEnv({
          ...baseEnv,
          NODE_ENV: 'production',
          AUTH_REQUIRE_EMAIL_VERIFICATION: '0',
        }),
      ).toThrow(/without an OTP/);
    });

    it('accepts it in production when it is on', () => {
      expect(() =>
        validateEnv({
          ...baseEnv,
          NODE_ENV: 'production',
          AUTH_REQUIRE_EMAIL_VERIFICATION: 'true',
        }),
      ).not.toThrow();
    });

    it('still lets development turn it off', () => {
      // The convenience is real and stays available where it is safe.
      const env = validateEnv({
        ...baseEnv,
        NODE_ENV: 'development',
        AUTH_REQUIRE_EMAIL_VERIFICATION: 'false',
      });
      expect(env.AUTH_REQUIRE_EMAIL_VERIFICATION).toBe(false);
    });
  });

  describe('coercion helpers', () => {
    it('parses CORS_ORIGINS into an array', () => {
      const env = validateEnv({ ...baseEnv, CORS_ORIGINS: 'https://a.com, https://b.com' });
      expect(env.CORS_ORIGINS).toEqual(['https://a.com', 'https://b.com']);
    });

    it('CORS_ORIGINS defaults to empty array when absent', () => {
      const env = validateEnv({ ...baseEnv });
      expect(env.CORS_ORIGINS).toEqual([]);
    });

    it('coerces REDIS_TLS booleans from strings', () => {
      expect(validateEnv({ ...baseEnv, REDIS_TLS: 'true' }).REDIS_TLS).toBe(true);
      expect(validateEnv({ ...baseEnv, REDIS_TLS: 'off' }).REDIS_TLS).toBe(false);
      expect(validateEnv({ ...baseEnv, REDIS_TLS: '1' }).REDIS_TLS).toBe(true);
    });
  });

  it('strips genuinely unknown env vars', () => {
    const env = validateEnv({ ...baseEnv, NOT_A_REAL_VAR: 'x' });
    expect((env as Record<string, unknown>).NOT_A_REAL_VAR).toBeUndefined();
  });

  it('rejects JWT_ACCESS_SECRET shorter than 32 characters', () => {
    expect(() => validateEnv({ ...baseEnv, JWT_ACCESS_SECRET: 'too-short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  describe('mongo-specific validation', () => {
    it('rejects an empty MONGODB_DB_NAME', () => {
      expect(() => validateEnv({ ...baseEnv, MONGODB_DB_NAME: '' })).toThrow(/MONGODB_DB_NAME/);
    });

    it('rejects MONGODB_MAX_POOL_SIZE = 0', () => {
      expect(() => validateEnv({ ...baseEnv, MONGODB_MAX_POOL_SIZE: '0' })).toThrow(
        /MONGODB_MAX_POOL_SIZE/,
      );
    });

    it('rejects MONGODB_SERVER_SELECTION_TIMEOUT_MS = 0', () => {
      expect(() => validateEnv({ ...baseEnv, MONGODB_SERVER_SELECTION_TIMEOUT_MS: '0' })).toThrow(
        /MONGODB_SERVER_SELECTION_TIMEOUT_MS/,
      );
    });

    it('rejects non-numeric MONGODB_CONNECT_TIMEOUT_MS', () => {
      expect(() => validateEnv({ ...baseEnv, MONGODB_CONNECT_TIMEOUT_MS: 'soon' })).toThrow(
        /MONGODB_CONNECT_TIMEOUT_MS/,
      );
    });
  });

  describe('URL-shape behavior (current implementation — documents the gap)', () => {
    // The current zod schema enforces `.min(1)` on DATABASE_URL and MONGODB_URI,
    // not URL shape. These tests PIN that current behavior; tightening the
    // schema to enforce scheme or URL format is a deliberate deferred decision
    // (intended to ship alongside the auth-phase email normalization work).
    it('accepts a non-empty DATABASE_URL even if malformed', () => {
      const env = validateEnv({ ...baseEnv, DATABASE_URL: 'not-really-a-url' });
      expect(env.DATABASE_URL).toBe('not-really-a-url');
    });

    it('accepts a non-empty MONGODB_URI even if malformed', () => {
      const env = validateEnv({ ...baseEnv, MONGODB_URI: 'nope' });
      expect(env.MONGODB_URI).toBe('nope');
    });
  });

  // D-1 — the registration abuse budget is a security control, so a
  // permissive value must be unreachable in production/staging no matter what
  // an operator puts in the environment.
  describe('registration throttle hardening', () => {
    const prodEnv = { ...baseEnv, NODE_ENV: 'production' };

    it('defaults to 5 submissions per rolling hour', () => {
      const env = validateEnv({ ...baseEnv });
      expect(env.AUTH_REGISTER_THROTTLE_LIMIT).toBe(5);
      expect(env.AUTH_REGISTER_THROTTLE_TTL_SECONDS).toBe(3600);
    });

    it('accepts the maximum allowed limit in production', () => {
      const env = validateEnv({ ...prodEnv, AUTH_REGISTER_THROTTLE_LIMIT: '5' });
      expect(env.AUTH_REGISTER_THROTTLE_LIMIT).toBe(5);
    });

    it('accepts a TIGHTER limit in production', () => {
      const env = validateEnv({ ...prodEnv, AUTH_REGISTER_THROTTLE_LIMIT: '3' });
      expect(env.AUTH_REGISTER_THROTTLE_LIMIT).toBe(3);
    });

    it.each(['6', '50', '500'])(
      'REFUSES to boot production with AUTH_REGISTER_THROTTLE_LIMIT=%s',
      (limit) => {
        expect(() => validateEnv({ ...prodEnv, AUTH_REGISTER_THROTTLE_LIMIT: limit })).toThrow(
          /AUTH_REGISTER_THROTTLE_LIMIT/,
        );
      },
    );

    it('REFUSES to boot staging with a widened limit', () => {
      expect(() =>
        validateEnv({ ...baseEnv, NODE_ENV: 'staging', AUTH_REGISTER_THROTTLE_LIMIT: '500' }),
      ).toThrow(/AUTH_REGISTER_THROTTLE_LIMIT/);
    });

    it('allows a widened limit in development and test so suites are not throttled', () => {
      for (const nodeEnv of ['development', 'test']) {
        const env = validateEnv({
          ...baseEnv,
          NODE_ENV: nodeEnv,
          AUTH_REGISTER_THROTTLE_LIMIT: '500',
        });
        expect(env.AUTH_REGISTER_THROTTLE_LIMIT).toBe(500);
      }
    });

    it('REFUSES a production window shorter than an hour (an effectively disabled limit)', () => {
      expect(() => validateEnv({ ...prodEnv, AUTH_REGISTER_THROTTLE_TTL_SECONDS: '1' })).toThrow(
        /AUTH_REGISTER_THROTTLE_TTL_SECONDS/,
      );
    });

    // Sprint 09B.29 Phase 5B — the OTP-verification budget, held to exactly the
    // same discipline as the registration budget above.
    //
    // It had no override at all, which was not a neutral omission: the
    // registration budget's override let the real-API job create accounts
    // freely and then this 20-per-minute limiter refused to let it verify them.
    // Eight of that job's twelve failures were the same 429, and the rest were
    // downstream of it.
    // The coarse per-IP backstop, third member of the same family.
    describe('global throttle hardening', () => {
      it('defaults to 100 requests per rolling minute', () => {
        const env = validateEnv({ ...baseEnv });
        expect(env.GLOBAL_THROTTLE_LIMIT).toBe(100);
        expect(env.GLOBAL_THROTTLE_TTL_SECONDS).toBe(60);
      });

      it.each(['101', '1000', '50000'])(
        'REFUSES to boot production with GLOBAL_THROTTLE_LIMIT=%s',
        (limit) => {
          expect(() => validateEnv({ ...prodEnv, GLOBAL_THROTTLE_LIMIT: limit })).toThrow(
            /GLOBAL_THROTTLE_LIMIT/,
          );
        },
      );

      it('REFUSES a production window shorter than a minute', () => {
        expect(() => validateEnv({ ...prodEnv, GLOBAL_THROTTLE_TTL_SECONDS: '1' })).toThrow(
          /GLOBAL_THROTTLE_TTL_SECONDS/,
        );
      });

      it('accepts a TIGHTER limit in production', () => {
        expect(validateEnv({ ...prodEnv, GLOBAL_THROTTLE_LIMIT: '50' }).GLOBAL_THROTTLE_LIMIT).toBe(
          50,
        );
      });

      it('allows a widened limit in development and test', () => {
        for (const nodeEnv of ['development', 'test']) {
          const env = validateEnv({ ...baseEnv, NODE_ENV: nodeEnv, GLOBAL_THROTTLE_LIMIT: '5000' });
          expect(env.GLOBAL_THROTTLE_LIMIT).toBe(5000);
        }
      });
    });

    describe('OTP verification throttle hardening', () => {
      it('defaults to 20 attempts per rolling minute', () => {
        const env = validateEnv({ ...baseEnv });
        expect(env.AUTH_OTP_VERIFY_THROTTLE_LIMIT).toBe(20);
        expect(env.AUTH_OTP_VERIFY_THROTTLE_TTL_SECONDS).toBe(60);
      });

      it('accepts the maximum allowed limit in production', () => {
        const env = validateEnv({ ...prodEnv, AUTH_OTP_VERIFY_THROTTLE_LIMIT: '20' });
        expect(env.AUTH_OTP_VERIFY_THROTTLE_LIMIT).toBe(20);
      });

      it('accepts a TIGHTER limit in production', () => {
        const env = validateEnv({ ...prodEnv, AUTH_OTP_VERIFY_THROTTLE_LIMIT: '5' });
        expect(env.AUTH_OTP_VERIFY_THROTTLE_LIMIT).toBe(5);
      });

      it.each(['21', '100', '400'])(
        'REFUSES to boot production with AUTH_OTP_VERIFY_THROTTLE_LIMIT=%s',
        (limit) => {
          expect(() => validateEnv({ ...prodEnv, AUTH_OTP_VERIFY_THROTTLE_LIMIT: limit })).toThrow(
            /AUTH_OTP_VERIFY_THROTTLE_LIMIT/,
          );
        },
      );

      it('REFUSES to boot staging with a widened limit', () => {
        expect(() =>
          validateEnv({
            ...baseEnv,
            NODE_ENV: 'staging',
            AUTH_OTP_VERIFY_THROTTLE_LIMIT: '400',
          }),
        ).toThrow(/AUTH_OTP_VERIFY_THROTTLE_LIMIT/);
      });

      it('allows a widened limit in development and test so suites are not throttled', () => {
        for (const nodeEnv of ['development', 'test']) {
          const env = validateEnv({
            ...baseEnv,
            NODE_ENV: nodeEnv,
            AUTH_OTP_VERIFY_THROTTLE_LIMIT: '400',
          });
          expect(env.AUTH_OTP_VERIFY_THROTTLE_LIMIT).toBe(400);
        }
      });

      it('REFUSES a production window shorter than a minute', () => {
        // A one-second window is a limit of 20 per second, which is no limit at
        // all — the same shape of hole the registration window guards against.
        expect(() =>
          validateEnv({ ...prodEnv, AUTH_OTP_VERIFY_THROTTLE_TTL_SECONDS: '1' }),
        ).toThrow(/AUTH_OTP_VERIFY_THROTTLE_TTL_SECONDS/);
      });
    });

    it('REFUSES production with a per-instance (non-shared) throttle store', () => {
      expect(() => validateEnv({ ...prodEnv, THROTTLE_REDIS_REQUIRED: 'false' })).toThrow(
        /THROTTLE_REDIS_REQUIRED/,
      );
    });

    it('defaults the throttle store to the shared Redis one', () => {
      expect(validateEnv({ ...baseEnv }).THROTTLE_REDIS_REQUIRED).toBe(true);
    });
  });

  // D-1 — X-Forwarded-For must never be trusted blindly: each trusted hop
  // lets a client prepend one forged address and escape its rate-limit bucket.
  describe('trusted proxy depth', () => {
    it('defaults to 0 hops (X-Forwarded-For ignored)', () => {
      expect(validateEnv({ ...baseEnv }).TRUST_PROXY_HOPS).toBe(0);
    });

    it('accepts an explicit hop count', () => {
      expect(validateEnv({ ...baseEnv, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(2);
    });

    it('rejects a negative hop count', () => {
      expect(() => validateEnv({ ...baseEnv, TRUST_PROXY_HOPS: '-1' })).toThrow(/TRUST_PROXY_HOPS/);
    });

    it('rejects an implausibly deep proxy chain', () => {
      expect(() => validateEnv({ ...baseEnv, TRUST_PROXY_HOPS: '99' })).toThrow(/TRUST_PROXY_HOPS/);
    });
  });
});

describe('G1 outbox deadlines and default-off trace export', () => {
  it('defaults to bounded outbox execution and disabled export', () => {
    const env = validateEnv(baseEnv);
    expect(env.OUTBOX_FANOUT_CONCURRENCY).toBe(4);
    expect(env.OUTBOX_DELIVERY_TX_TIMEOUT_MS).toBe(15000);
    expect(env.OUTBOX_DELIVERY_DEADLINE_MS).toBe(20000);
    expect(env.OUTBOX_SHUTDOWN_GRACE_MS).toBe(20000);
    expect(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT).toBeUndefined();
    expect(env.OTEL_TRACES_SAMPLER_RATIO).toBe(0);
  });
  it.each([
    { OUTBOX_FANOUT_CONCURRENCY: '0' },
    { OUTBOX_FANOUT_CONCURRENCY: '9' },
    { OUTBOX_DELIVERY_TX_TIMEOUT_MS: '0' },
    { OUTBOX_DELIVERY_DEADLINE_MS: '15000' },
    { OUTBOX_CLAIM_TIMEOUT_MS: '10000' },
    { OUTBOX_SHUTDOWN_GRACE_MS: '-1' },
    { OTEL_TRACES_SAMPLER_RATIO: '1.1' },
    { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'not-a-url' },
    { OTEL_TRACES_SAMPLER_RATIO: '-0.1' },
    { OTEL_SPAN_QUEUE_MAX: '65537' },
    { OTEL_EXPORTER_OTLP_HEADERS: 'x-observe=value' },
    { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://user@collector.test' },
    { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'ftp://collector.test' },
    {
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://collector.test',
      OTEL_EXPORTER_OTLP_HEADERS: 'host=untrusted',
    },
    {
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://collector.test',
      OTEL_EXPORTER_OTLP_HEADERS: 'x-test=one,X-Test=two',
    },
  ])('refuses invalid security-sensitive settings %j', (over) => {
    expect(() => validateEnv({ ...baseEnv, ...over })).toThrow();
  });
  it('permits a local test collector but requires HTTPS in production', () => {
    const settings = { ...baseEnv, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318' };
    expect(validateEnv(settings).OTEL_EXPORTER_OTLP_TRACES_ENDPOINT).toBe(
      settings.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    );
    expect(() => validateEnv({ ...settings, NODE_ENV: 'production' })).toThrow(/OTEL_EXPORTER/);
  });
});
