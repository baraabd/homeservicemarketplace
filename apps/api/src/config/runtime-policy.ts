import type { AppEnv } from './env.schema';

const BOOLEAN_WORDS = new Set(['1', 'true', 'yes', 'on', '0', 'false', 'no', 'off']);

function isDevelopmentSender(sender: string): boolean {
  return !sender.trim() || /\.local>?$/iu.test(sender.trim());
}

/** A deployment label cannot opt a process out of production safeguards. */
export function isHardenedRuntime(env: Pick<AppEnv, 'NODE_ENV' | 'APP_ENV'>): boolean {
  return (
    env.NODE_ENV === 'production' ||
    env.NODE_ENV === 'staging' ||
    env.APP_ENV === 'prod' ||
    env.APP_ENV === 'staging'
  );
}

function isOrigin(value: string, secure: boolean): boolean {
  try {
    const url = new URL(value);
    return (
      (secure ? url.protocol === 'https:' : ['http:', 'https:'].includes(url.protocol)) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.pathname === '' || url.pathname === '/') &&
      !url.hostname.includes('*') &&
      url.origin !== 'null'
    );
  } catch {
    return false;
  }
}

/** Errors name keys, never raw values, credentials, query strings or secrets. */
export function runtimeSafetyProblems(env: AppEnv, raw: Record<string, unknown>): string[] {
  const issues: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'boolean' || raw[key] === undefined) continue;
    const input = raw[key];
    if (
      typeof input !== 'boolean' &&
      (typeof input !== 'string' || !BOOLEAN_WORDS.has(input.toLowerCase()))
    ) {
      issues.push(
        `${key}: use an explicit supported boolean; unknown values cannot disable a control`,
      );
    }
  }
  const hardened = isHardenedRuntime(env);
  if (
    (env.APP_ENV === 'prod' || env.APP_ENV === 'staging') &&
    (env.NODE_ENV === 'development' || env.NODE_ENV === 'test')
  ) {
    issues.push('NODE_ENV: must be production or staging for a hardened APP_ENV');
  }
  if (env.APP_ENV === 'prod' && env.NODE_ENV !== 'production') {
    issues.push('APP_ENV: prod requires NODE_ENV=production');
  }
  if (hardened && !env.COOKIE_SECURE) {
    issues.push('COOKIE_SECURE: must be true in production and staging');
  }
  if (env.COOKIE_SAMESITE === 'none' && !env.COOKIE_SECURE) {
    issues.push('COOKIE_SAMESITE: none requires secure cookies');
  }
  if (
    env.CORS_ORIGINS.some(
      (origin) => origin !== 'capacitor://localhost' && !isOrigin(origin, hardened),
    )
  ) {
    issues.push(
      'CORS_ORIGINS: use exact origins without wildcards, credentials, paths or query strings; hardened origins require HTTPS',
    );
  }
  // Browser acceptance runs a development build on disposable GitHub runners.
  // Never permit deterministic clearance on the native project media store.
  const scannerFixture =
    env.NODE_ENV === 'test' ||
    env.APP_ENV === 'test' ||
    (raw.CI === 'true' && raw.GITHUB_ACTIONS === 'true');
  if (
    env.EVIDENCE_SCANNER_DRIVER === 'test' &&
    (hardened || env.NATIVE_LOCAL_MEDIA || !scannerFixture)
  ) {
    issues.push(
      'EVIDENCE_SCANNER_DRIVER: the deterministic test scanner cannot be used in production, staging or ordinary development',
    );
  }
  if (hardened && (env.EVIDENCE_SCAN_WORKER_ENABLED || env.VERIFICATION_ENFORCED)) {
    if (env.EVIDENCE_SCANNER_DRIVER !== 'clamav' || !env.CLAMAV_HOST?.trim()) {
      issues.push(
        'EVIDENCE_SCANNER_DRIVER: active verification/scanning requires configured ClamAV',
      );
    }
    if (env.VERIFICATION_ENFORCED && !env.EVIDENCE_SCAN_WORKER_ENABLED) {
      issues.push(
        'EVIDENCE_SCAN_WORKER_ENABLED: verification enforcement requires the scan worker',
      );
    }
  }
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) {
    issues.push('SMTP_USER: provide both SMTP credentials or neither for an authorized relay');
  }
  if (hardened && env.SMTP_HOST !== undefined) {
    const host = env.SMTP_HOST.trim();
    if (!host || /^(mailpit|mailhog)\.?$/iu.test(host)) {
      issues.push('SMTP_HOST: configure an outbound relay instead of a test inbox');
    }
    if (raw.SMTP_FROM !== undefined && isDevelopmentSender(env.SMTP_FROM)) {
      issues.push('SMTP_FROM: configure a verified deployment sender');
    }
    if ((env.SMTP_PORT === 465 && !env.SMTP_SECURE) || (env.SMTP_PORT === 587 && env.SMTP_SECURE)) {
      issues.push('SMTP_SECURE: use implicit TLS on port 465 and STARTTLS on port 587');
    }
  }
  if (hardened && raw.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    issues.push('NODE_TLS_REJECT_UNAUTHORIZED: disabling certificate verification is forbidden');
  }
  if (env.STORAGE_DRIVER === 's3') {
    if (!env.S3_BUCKET?.trim()) issues.push('S3_BUCKET: required when STORAGE_DRIVER=s3');
    if (hardened) {
      const buckets = [env.S3_BUCKET, env.S3_RESTRICTED_BUCKET, env.S3_PORTFOLIO_BUCKET];
      if (buckets.some((bucket) => !bucket?.trim()) || new Set(buckets).size !== 3) {
        issues.push(
          'S3_RESTRICTED_BUCKET: public, restricted and portfolio staging buckets must be explicit and distinct',
        );
      }
    }
    if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
      issues.push(
        'S3_ACCESS_KEY_ID: provide both explicit S3 credentials or neither for workload identity',
      );
    }
  }
  return issues;
}

/** Strict operator preflight. Boot safety is not a production-readiness certificate. */
export function deploymentReadinessProblems(env: AppEnv): string[] {
  const issues = runtimeSafetyProblems(env, {});
  if (env.NODE_ENV !== 'production' || !['prod', 'staging'].includes(env.APP_ENV)) {
    issues.push('NODE_ENV: deployment requires production with APP_ENV=prod or staging');
  }
  if (!env.FRONTEND_URL || !isOrigin(env.FRONTEND_URL, true)) {
    issues.push('FRONTEND_URL: deployment requires an explicit HTTPS web origin');
  }
  if (env.SMTP_HOST === undefined)
    issues.push('SMTP_HOST: deployment requires an actual mail transport');
  if (isDevelopmentSender(env.SMTP_FROM))
    issues.push('SMTP_FROM: configure a verified deployment sender');
  if (!env.REDIS_TLS) issues.push('REDIS_TLS: deployment requires encrypted Redis transport');
  if (!env.REDIS_PASSWORD?.trim())
    issues.push('REDIS_PASSWORD: deployment requires authenticated Redis');
  try {
    const database = new URL(env.DATABASE_URL);
    if (
      !['postgres:', 'postgresql:'].includes(database.protocol) ||
      database.searchParams.getAll('sslmode').length !== 1 ||
      database.searchParams.get('sslmode') !== 'require' ||
      database.searchParams.getAll('sslaccept').length !== 1 ||
      database.searchParams.get('sslaccept') !== 'strict'
    ) {
      issues.push(
        'DATABASE_URL: deployment requires PostgreSQL TLS with sslmode=require and sslaccept=strict',
      );
    }
  } catch {
    issues.push('DATABASE_URL: deployment requires a valid PostgreSQL connection URL');
  }
  for (const key of ['S3_ENDPOINT', 'S3_PUBLIC_BASE_URL'] as const) {
    const value = env[key];
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        issues.push(`${key}: deployment requires HTTPS without credentials, query or fragment`);
      }
    } catch {
      issues.push(`${key}: deployment requires a valid HTTPS URL`);
    }
  }
  if (
    env.EVIDENCE_SCANNER_DRIVER !== 'clamav' ||
    !env.CLAMAV_HOST?.trim() ||
    !env.EVIDENCE_SCAN_WORKER_ENABLED
  ) {
    issues.push(
      'EVIDENCE_SCAN_WORKER_ENABLED: deployment requires an active worker and configured ClamAV',
    );
  }
  if (!env.OUTBOX_WORKER_ENABLED)
    issues.push('OUTBOX_WORKER_ENABLED: deployment requires event delivery');
  if (env.STORAGE_DRIVER !== 's3')
    issues.push('STORAGE_DRIVER: the production topology requires durable S3-compatible storage');
  if (
    /(change.?me|dummy|example|test_test)/iu.test(env.JWT_ACCESS_SECRET) ||
    new Set(env.JWT_ACCESS_SECRET).size < 10 ||
    env.JWT_ACCESS_SECRET.trim().length < 32
  ) {
    issues.push(
      'JWT_ACCESS_SECRET: replace placeholder or low-diversity secrets with a secret-manager generated value',
    );
  }
  return issues;
}

/**
 * K03: stricter preflight for a RELEASE (the staging launcher's networkless
 * api-preflight), not for every boot. Queued OTP/reset mail is retried only by
 * the R21 dispatcher, never by the outbox worker, so the effective
 * MAIL_DISPATCHER_ENABLED is required on its own. Ordinary boot keeps the R21
 * incident switch (MAIL_DISPATCHER_ENABLED=false, see r21/ROLLBACK.md) usable.
 */
export function releaseReadinessProblems(env: AppEnv): string[] {
  const issues = deploymentReadinessProblems(env);
  if (!env.MAIL_DISPATCHER_ENABLED) {
    issues.push(
      'MAIL_DISPATCHER_ENABLED: a release requires queued mail retry; the R21 incident switch is not a release state',
    );
  }
  return issues;
}
