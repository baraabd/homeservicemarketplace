import { randomBytes } from 'node:crypto';
import { validateEnv } from './env.validation';
import { deploymentReadinessProblems, releaseReadinessProblems } from './runtime-policy';

const base = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
};
const deployed = {
  ...base,
  DATABASE_URL: `${base.DATABASE_URL}?sslmode=require&sslaccept=strict`,
  REDIS_TLS: true,
  REDIS_PASSWORD: randomBytes(24).toString('hex'),
  NODE_ENV: 'production',
  APP_ENV: 'prod',
  FRONTEND_URL: 'https://app.example.test',
  SMTP_HOST: 'smtp.example.test',
  SMTP_FROM: 'noreply@example.test',
  STORAGE_DRIVER: 's3',
  S3_BUCKET: 'public',
  S3_RESTRICTED_BUCKET: 'restricted',
  S3_PORTFOLIO_BUCKET: 'portfolio-staging',
};

describe('S03 runtime safety', () => {
  it('defaults to strict AWS portfolio privacy checks and allows explicit MinIO', () => {
    expect(validateEnv(base).S3_PORTFOLIO_PRIVACY_MODE).toBe('aws');
    expect(
      validateEnv({
        ...base,
        S3_PORTFOLIO_PRIVACY_MODE: 'minio',
        S3_ENDPOINT: 'http://127.0.0.1:9000',
      }).S3_PORTFOLIO_PRIVACY_MODE,
    ).toBe('minio');
  });
  it.each(['auto', 'skip', 'MINIO', 'minio '])('rejects unknown privacy mode %p', (mode) => {
    expect(() => validateEnv({ ...base, S3_PORTFOLIO_PRIVACY_MODE: mode })).toThrow(
      /S3_PORTFOLIO_PRIVACY_MODE/,
    );
  });
  it.each([undefined, '', ' ', 'invalid', 'file:///tmp/store', 'https://user:pass@store.test'])(
    'requires an explicit HTTP(S) endpoint for MinIO privacy mode (%p)',
    (endpoint) => {
      expect(() =>
        validateEnv({ ...base, S3_PORTFOLIO_PRIVACY_MODE: 'minio', S3_ENDPOINT: endpoint }),
      ).toThrow(/S3_ENDPOINT/);
    },
  );
  it.each(['flase', 'tru', 'disabled', '', ' false ', ' true '])(
    'rejects an unrecognised boolean %p instead of silently disabling a control',
    (value) => {
      expect(() => validateEnv({ ...base, WORK_ACCESS_ENFORCED: value })).toThrow(
        /WORK_ACCESS_ENFORCED/,
      );
    },
  );
  it.each(['true', 'TRUE', 'yes', '1', 'on', true])(
    'preserves supported true spelling %p',
    (value) => {
      expect(validateEnv({ ...base, WORK_ACCESS_ENFORCED: value }).WORK_ACCESS_ENFORCED).toBe(true);
    },
  );
  it.each(['false', 'FALSE', 'no', '0', 'off', false])(
    'preserves supported false spelling %p',
    (value) => {
      expect(validateEnv({ ...base, WORK_ACCESS_ENFORCED: value }).WORK_ACCESS_ENFORCED).toBe(
        false,
      );
    },
  );
  it.each(['production', 'staging'])('refuses insecure cookies in %s', (NODE_ENV) => {
    expect(() => validateEnv({ ...base, NODE_ENV, COOKIE_SECURE: false })).toThrow(/COOKIE_SECURE/);
    expect(() => validateEnv({ ...base, NODE_ENV, EVIDENCE_SCANNER_DRIVER: 'test' })).toThrow(
      /EVIDENCE_SCANNER_DRIVER/,
    );
  });
  it('does not permit APP_ENV to disguise a local runtime as production', () => {
    expect(() => validateEnv({ ...base, APP_ENV: 'prod' })).toThrow(/NODE_ENV/);
  });
  it('refuses deterministic clearance on the native development media store', () => {
    const config = {
      ...base,
      NODE_ENV: 'development',
      APP_ENV: 'dev',
      NATIVE_LOCAL_MEDIA: 'true',
      EVIDENCE_SCAN_WORKER_ENABLED: 'true',
      EVIDENCE_SCANNER_DRIVER: 'test',
    };
    expect(() => validateEnv(config)).toThrow(/EVIDENCE_SCANNER_DRIVER/);
    const development = { ...config, NATIVE_LOCAL_MEDIA: 'false' };
    expect(() => validateEnv(development)).toThrow(/EVIDENCE_SCANNER_DRIVER/);
    expect(() => validateEnv({ ...development, CI: 'true' })).toThrow(/EVIDENCE_SCANNER_DRIVER/);
    const ci = { CI: 'true', GITHUB_ACTIONS: 'true' };
    expect(() => validateEnv({ ...development, ...ci })).not.toThrow();
    expect(() => validateEnv({ ...config, ...ci })).toThrow(/EVIDENCE_SCANNER_DRIVER/);
    expect(() => validateEnv({ ...deployed, ...ci, EVIDENCE_SCANNER_DRIVER: 'test' })).toThrow(
      /EVIDENCE_SCANNER_DRIVER/,
    );
    expect(() =>
      validateEnv({ ...config, EVIDENCE_SCANNER_DRIVER: 'clamav', CLAMAV_HOST: '127.0.0.1' }),
    ).not.toThrow();
  });
  it('keeps plain HTTP cookies available locally, but not SameSite=None without Secure', () => {
    expect(validateEnv({ ...base, COOKIE_SECURE: false }).COOKIE_SECURE).toBe(false);
    expect(() => validateEnv({ ...base, COOKIE_SECURE: false, COOKIE_SAMESITE: 'none' })).toThrow(
      /COOKIE_SAMESITE/,
    );
  });
  it.each([
    '*',
    'https://*.example.test',
    'https://u:p@example.test',
    'https://example.test/path',
    'https://example.test?token=private',
    'http://example.test',
    'null',
  ])('rejects unsafe production CORS origin %p', (origin) => {
    expect(() => validateEnv({ ...deployed, CORS_ORIGINS: origin })).toThrow(/CORS_ORIGINS/);
  });
  it('accepts exact HTTPS origins and the safe empty allowlist', () => {
    expect(
      validateEnv({
        ...deployed,
        CORS_ORIGINS: 'https://app.example.test,https://admin.example.test',
      }).CORS_ORIGINS,
    ).toHaveLength(2);
    expect(validateEnv(deployed).CORS_ORIGINS).toEqual([]);
  });
  it('does not let active verification depend on an absent scanner or worker', () => {
    expect(() => validateEnv({ ...deployed, VERIFICATION_ENFORCED: true })).toThrow(
      /EVIDENCE_SCANNER_DRIVER/,
    );
    expect(() =>
      validateEnv({
        ...deployed,
        VERIFICATION_ENFORCED: true,
        EVIDENCE_SCANNER_DRIVER: 'clamav',
        CLAMAV_HOST: 'scanner',
      }),
    ).toThrow(/EVIDENCE_SCAN_WORKER_ENABLED/);
    expect(() =>
      validateEnv({
        ...deployed,
        VERIFICATION_ENFORCED: true,
        EVIDENCE_SCANNER_DRIVER: 'clamav',
        CLAMAV_HOST: 'scanner',
        EVIDENCE_SCAN_WORKER_ENABLED: true,
      }),
    ).not.toThrow();
  });
  it('requires explicit distinct S3 buckets and a complete credential pair', () => {
    expect(() => validateEnv({ ...deployed, S3_BUCKET: '' })).toThrow(/S3_BUCKET/);
    expect(() => validateEnv({ ...deployed, S3_RESTRICTED_BUCKET: 'public' })).toThrow(
      /S3_RESTRICTED_BUCKET/,
    );
    expect(() => validateEnv({ ...deployed, S3_PORTFOLIO_BUCKET: undefined })).toThrow(
      /S3_RESTRICTED_BUCKET/,
    );
    expect(() => validateEnv({ ...deployed, S3_ACCESS_KEY_ID: 'only-one-half' })).toThrow(
      /S3_ACCESS_KEY_ID/,
    );
  });
  it.each([{ SMTP_USER: 'only-user' }, { SMTP_PASS: 'only-password' }])(
    'rejects partial SMTP credentials',
    (override) => {
      expect(() => validateEnv({ ...deployed, ...override })).toThrow(/SMTP_USER/);
    },
  );
  it.each(['prod', 'staging'])('requires outbound SMTP in %s when configured', (APP_ENV) => {
    const config = { ...deployed, APP_ENV };
    for (const SMTP_HOST of ['', ' ', 'mailpit', 'MailHog.', ' MAILPIT ']) {
      expect(() => validateEnv({ ...config, SMTP_HOST })).toThrow(/SMTP_HOST/);
    }
    for (const SMTP_FROM of ['', ' ', 'noreply@deployment.local', 'Team <a@x.LOCAL> ']) {
      expect(() => validateEnv({ ...config, SMTP_FROM })).toThrow(/SMTP_FROM/);
    }
  });
  it.each([
    ['465', true],
    ['587', false],
    ['2525', false],
  ] as const)('selects SMTP TLS automatically on port %s', (SMTP_PORT, expected) => {
    expect(validateEnv({ ...deployed, SMTP_PORT, SMTP_SECURE: 'auto' }).SMTP_SECURE).toBe(expected);
  });
  it('rejects mismatched standard ports and unknown TLS modes while allowing custom relays', () => {
    for (const [SMTP_PORT, SMTP_SECURE] of [
      ['465', 'false'],
      ['587', 'true'],
      ['2525', 'typo'],
    ]) {
      expect(() => validateEnv({ ...deployed, SMTP_PORT, SMTP_SECURE })).toThrow(/SMTP_SECURE/);
    }
    expect(validateEnv({ ...deployed, SMTP_PORT: '2465', SMTP_SECURE: 'true' }).SMTP_SECURE).toBe(
      true,
    );
  });
  it('keeps test inboxes available to local development and CI', () => {
    const smtp = { SMTP_HOST: 'mailpit', SMTP_PORT: 1025, SMTP_FROM: 'noreply@test.local' };
    for (const NODE_ENV of ['development', 'test']) {
      expect(validateEnv({ ...base, NODE_ENV, ...smtp })).toMatchObject({
        ...smtp,
        SMTP_SECURE: false,
      });
    }
  });
  it('refuses process-wide disabled TLS certificate verification in hardened mode', () => {
    expect(() => validateEnv({ ...deployed, NODE_TLS_REJECT_UNAUTHORIZED: '0' })).toThrow(
      /NODE_TLS_REJECT_UNAUTHORIZED/,
    );
  });
  it('never echoes CORS credential or flag values in its error', () => {
    try {
      validateEnv({
        ...deployed,
        CORS_ORIGINS: 'https://private-user:private-password@example.test',
      });
      throw new Error('expected validation to fail');
    } catch (error) {
      expect(String(error)).toContain('CORS_ORIGINS');
      expect(String(error)).not.toContain('private-user');
      expect(String(error)).not.toContain('private-password');
    }
  });
});

describe('S03 deployment preflight', () => {
  const readyToDeploy = {
    ...deployed,
    EVIDENCE_SCANNER_DRIVER: 'clamav',
    CLAMAV_HOST: 'scanner.example.test',
    EVIDENCE_SCAN_WORKER_ENABLED: true,
  };
  it('accepts a configured reference topology without enabling verification or money', () => {
    expect(deploymentReadinessProblems(validateEnv(readyToDeploy))).toEqual([]);
    expect(validateEnv(readyToDeploy).VERIFICATION_ENFORCED).toBe(false);
  });
  it.each([
    { STORAGE_DRIVER: 'local' },
    { EVIDENCE_SCAN_WORKER_ENABLED: false },
    { DATABASE_URL: `${base.DATABASE_URL}?sslmode=require&sslmode=disable&sslaccept=strict` },
    { REDIS_TLS: false },
    { REDIS_PASSWORD: '' },
    { DATABASE_URL: base.DATABASE_URL },
    { DATABASE_URL: `${base.DATABASE_URL}?sslmode=require` },
    { DATABASE_URL: 'not-a-url' },
    { S3_ENDPOINT: 'http://storage.example.test' },
    { S3_PUBLIC_BASE_URL: 'https://u:secret@cdn.example.test' },
    { SMTP_HOST: undefined },
    { SMTP_FROM: undefined },
    { FRONTEND_URL: 'http://example.test' },
    { OUTBOX_WORKER_ENABLED: false },
    { JWT_ACCESS_SECRET: 'ci_only_dummy_secret_at_least_32_chars_long' },
    { JWT_ACCESS_SECRET: 'x'.repeat(64) },
  ])('rejects a bootable but not deployable configuration %p', (override) => {
    expect(
      deploymentReadinessProblems(validateEnv({ ...readyToDeploy, ...override })).length,
    ).toBeGreaterThan(0);
  });
  // K03: the R21 mail dispatcher is the only retry path for queued OTP/reset
  // mail. An enabled outbox worker does not deliver it, so a RELEASE checks
  // each control on its own and the other cannot stand in for it.
  it.each([
    [{ OUTBOX_WORKER_ENABLED: true, MAIL_DISPATCHER_ENABLED: false }, 'MAIL_DISPATCHER_ENABLED'],
    [{ OUTBOX_WORKER_ENABLED: false, MAIL_DISPATCHER_ENABLED: true }, 'OUTBOX_WORKER_ENABLED'],
  ])(
    'a release validates effective mail dispatch independently of the outbox worker %p',
    (override, key) => {
      const problems = releaseReadinessProblems(validateEnv({ ...readyToDeploy, ...override }));
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(new RegExp(`^${key}:`));
    },
  );
  it('a release includes every boot-time deployment problem', () => {
    const env = validateEnv({ ...readyToDeploy, REDIS_TLS: false });
    expect(releaseReadinessProblems(env)).toEqual(deploymentReadinessProblems(env));
    expect(releaseReadinessProblems(validateEnv(readyToDeploy))).toEqual([]);
  });
  it.each(['false', 'off', '0', 'no'])(
    'keeps the R21 incident switch MAIL_DISPATCHER_ENABLED=%s bootable outside a release',
    (value) => {
      // docs/production-readiness/r21/ROLLBACK.md: stop background retries
      // without redeploying code. Boot must not refuse that documented state.
      expect(
        deploymentReadinessProblems(
          validateEnv({ ...readyToDeploy, MAIL_DISPATCHER_ENABLED: value }),
        ),
      ).toEqual([]);
    },
  );
});
