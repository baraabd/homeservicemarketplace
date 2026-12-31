import { isResendRelay, mailIdentityFields } from './mail.config';
import { pushFields } from './push.config';
import { voiceFields } from './voice.config';
import { b2Fields, validateB2 } from './backblaze.config';
import { z } from 'zod';

import { isGreenApiOrigin } from './green-api.config';

const nodeEnv = z.enum(['development', 'test', 'staging', 'production']);

const trueish = z
  .union([z.boolean(), z.string()])
  .transform((v) =>
    typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()),
  );

// Empty optional provider settings are absent, including copied .env placeholders.
const optionalProviderSetting = (schema: z.ZodString) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() || undefined : value),
    schema.optional(),
  );

const baseEnvSchema = z.object({
  ...pushFields,
  // Optional Search Console reporting. Validate the complete set on demand so
  // misconfiguration of this integration cannot disable unrelated endpoints.
  GSC_SITE_URL: optionalProviderSetting(z.string()),
  GSC_CLIENT_EMAIL: optionalProviderSetting(z.string()),
  GSC_PRIVATE_KEY: optionalProviderSetting(z.string()),
  // One immutable User.id. No fallback to a mutable email, role combination or first admin.
  PRIMARY_ADMIN_USER_ID: optionalProviderSetting(z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u)),
  TRACKING_CONTACT_PEPPER: optionalProviderSetting(z.string().min(32)),
  TRACKING_RECOVERY_KEY: optionalProviderSetting(z.string().min(32)),
  TRACKING_MMP_SECRET: optionalProviderSetting(z.string().min(32)),
  TRACKING_WEBHOOK_SECRET: optionalProviderSetting(z.string().min(32)),
  TRACKING_CONVERSION_URL: optionalProviderSetting(z.string().url().startsWith('https://')),
  TRACKING_RECOVERY_URL: optionalProviderSetting(z.string().url().startsWith('https://')),
  TRACKING_WORKER_ENABLED: trueish.default(true),
  PROGRAMS_WORKER_ENABLED: trueish.default(true),
  TRACKING_RETENTION_DAYS: z.coerce.number().int().min(7).max(365).default(90),
  TRACKING_GEO_TRUSTED: trueish.default(false),
  // AI intake is optional. Missing credentials use the persisted guided flow.
  // Secrets remain server-only; neither key nor model is exposed in API views.
  SPECIALTY_AI_ENABLED: trueish.default(true),
  SPECIALTY_AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(20_000).default(8_000),
  REQUEST_INTAKE_AI_ENABLED: trueish.default(true),
  OPENAI_API_KEY: optionalProviderSetting(z.string().min(1).max(512)),
  OPENAI_MODEL: optionalProviderSetting(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{1,199}$/u)),
  REQUEST_INTAKE_AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(20_000).default(8_000),
  // The legacy opt-in controls re-rendering of the admin QR. Receipt fallback is automatic.
  ANNUAL_SHAMCASH_MANUAL_REVIEW: trueish.default(false),
  MONEY_ANNUAL_SHAMCASH_LIVE_ENABLED: trueish.default(false),
  MONEY_REFUND_AUTHORIZATION_ENABLED: trueish.default(false),
  // Independent statement reads and operator workflows require an explicit rollout.
  MONEY_RECONCILIATION_ENABLED: trueish.default(false),
  // Secret manager supplied sandbox configuration; never serialize or log this value.
  MONEY_STRIPE_SANDBOX_JSON: z.string().max(65536).default(''),
  MONEY_STRIPE_PUBLISHABLE_KEY: z
    .string()
    .regex(/^$|^pk_test_[A-Za-z0-9]{16,200}$/u)
    .default(''),
  // No default key and no public rollout: private collaboration is explicitly configured.
  DISPUTE_PRIVATE_ACTIVE_KEY: z.string().default(''),
  DISPUTE_PRIVATE_KEYS_JSON: z.string().default(''),
  DISPUTE_WORKER_INTERVAL_MS: z.coerce.number().int().min(1000).max(3600000).default(30000),
  NODE_ENV: nodeEnv.default('development'),
  APP_ENV: z.enum(['dev', 'test', 'staging', 'prod']).default('dev'),

  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  METRICS_PORT: z.coerce.number().int().min(1).max(65_535).optional(),

  FRONTEND_URL: z.string().url().optional(),
  CORS_ORIGINS: z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    ),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  // Sprint 4 — Mongo is OFF by default. See docs/adr/0002-mongodb.md.
  //
  // A code search across apps/api/src found zero domain consumers: two
  // schemas are declared and wired as providers, and nothing injects either
  // one. The only reader of MongoService is the health check that reports on
  // it — so the database existed to be health-checked, and an outage in a
  // store serving no traffic could mark the whole API not-ready.
  //
  // Enabling it is now explicit. When disabled, no connection is opened and
  // readiness does not mention it.
  MONGODB_ENABLED: trueish.default(false),
  // Optional, because with MONGODB_ENABLED=false there is nothing to connect
  // to. The refinement below makes it required exactly when it is used, so
  // "enabled but unconfigured" still fails at boot rather than at first ping.
  MONGODB_URI: z.string().min(1).optional(),
  MONGODB_DB_NAME: z.string().min(1).default('homeservicemarketplace'),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  MONGODB_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  MONGODB_MAX_POOL_SIZE: z.coerce.number().int().positive().default(20),

  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: z.coerce.number().int().min(1).max(65_535).default(6379),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_DB: z.coerce.number().int().nonnegative().default(0),
  REDIS_TLS: trueish.default(false),
  REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  // ── Sprint 6: transactional outbox ──────────────────────────────────────
  // docs/adr/0004-transactional-outbox.md
  //
  // Every API replica runs a worker; they coordinate through the claim
  // statement (FOR UPDATE SKIP LOCKED), not through configuration.
  //
  // Off ONLY for tests and one-shot processes. With it off, events accumulate
  // in the table and are delivered by whichever replica has it on — nothing is
  // lost, but nothing is delivered either, so a deployment with it off
  // everywhere is an outage that looks like silence.
  OUTBOX_WORKER_ENABLED: trueish.default(true),
  // Rows claimed per tick. Larger batches amortise the claim round-trip;
  // smaller ones spread work more evenly across replicas and shorten the
  // window a crash can orphan.
  OUTBOX_BATCH_SIZE: z.coerce.number().int().positive().max(1000).default(50),
  // Per replica. Only independent requests may fan out in parallel.
  OUTBOX_FANOUT_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(4),
  // Only an empty queue waits for this interval.
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  // How long a PROCESSING row may sit before it is presumed orphaned by a
  // dead worker and returned to the queue. MUST exceed the slowest handler:
  // set it too low and a healthy slow handler is reclaimed underneath itself,
  // so the event runs twice concurrently (survivable — the idempotency marker
  // catches it — but wasted work).
  OUTBOX_CLAIM_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  OUTBOX_DELIVERY_TX_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(15_000),
  OUTBOX_DELIVERY_DEADLINE_MS: z.coerce.number().int().min(1_000).max(180_000).default(20_000),
  OUTBOX_SHUTDOWN_GRACE_MS: z.coerce.number().int().min(0).max(120_000).default(20_000),
  OUTBOX_RETRY_BASE_MS: z.coerce.number().int().positive().default(1_000),
  OUTBOX_RETRY_CAP_MS: z.coerce.number().int().positive().default(300_000),
  // How long PROCESSED rows are kept before the cleanup job reaps them. They
  // are an audit trail with a short useful life. DEAD rows are never reaped.
  OUTBOX_RETENTION_HOURS: z.coerce.number().int().positive().default(72),

  // ── Sprint 9: verification and work access ────────────────────────────
  // docs/adr/0013-evidence-to-work-access-capability-transition.md
  //
  // THE ROLLOUT SWITCH. Off preserves the pre-Sprint-9 rule exactly (the
  // legacy `status === 'ACTIVE'` marketplace gate); on consults the
  // work-access grant and the verification axis.
  //
  // Defaults OFF, and that default is the safety property, not laziness: this
  // flag can deny every provider on the platform at once. It must not flip
  // until the backfill migration has run AND its live-grant count matches the
  // working-provider count. A flag makes that reversible in seconds instead
  // of in a deploy.
  //
  // This is a rollout control with a scheduled removal, not a permanent
  // branch — ADR 0013 "Revisit".
  WORK_ACCESS_ENFORCED: trueish.default(false),
  // Independently switchable. Requiring verification and requiring a grant are
  // two different denials with two different blast radii, and folding them
  // into one flag means a problem with either forces both off.
  VERIFICATION_ENFORCED: trueish.default(false),
  // NOTE — ADR 0013 names this number VERIFICATION_GRANT_DAYS and it was once
  // declared here. It has MOVED to the admin settings schema, as
  // `verification_work_grant_validity_days`, because it must be changeable by
  // an operator without a deploy and must be the same number the admin screen
  // displays. It was removed from here rather than left in place: it was never
  // read by anything, and a dead env var is worse than none — the next person
  // to need a shorter grant window would set it, deploy, and change nothing.
  //
  // Sprint 9B.7 — the expiry sweep that closes lapsed verifications.
  //
  // Default OFF. The sweep is not load-bearing for authorization (access is a
  // read-time predicate; see verification-expiry.service.ts), so leaving it off
  // costs truthfulness of the record, not safety. It is armed deliberately,
  // once, per environment.
  VERIFICATION_EXPIRY_WORKER_ENABLED: trueish.default(false),
  // Fifteen minutes. The window between a verification lapsing and the record
  // saying so; access itself is already denied on the next request.
  VERIFICATION_EXPIRY_INTERVAL_MS: z.coerce.number().int().positive().default(900_000),
  // Cases per pass. Bounds one sweep so a large backlog drains over several
  // runs instead of holding a connection for minutes.
  VERIFICATION_EXPIRY_BATCH_SIZE: z.coerce.number().int().positive().default(100),

  // Sprint 09B.29 — the evidence scan sweep.
  //
  // `EvidenceScanService.scanPending` is the only thing that moves restricted
  // evidence off PENDING, and until this sprint nothing in production called
  // it: uploads were stored and never judged, so no case could be submitted and
  // no provider could ever be verified. `EvidenceScanJob` is the adapter.
  //
  // Default OFF, like the expiry sweep and for the same reason: the read path
  // serves CLEAN only, and the service refuses to write CLEAN unless a real
  // scanner said so. Off costs availability of the feature, never trust.
  EVIDENCE_SCAN_WORKER_ENABLED: trueish.default(false),
  // One minute. Evidence sits in front of a person waiting to submit a case, so
  // this is far tighter than the expiry sweep's fifteen.
  EVIDENCE_SCAN_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  // Assets per pass. Each one is read out of object storage and handed to the
  // scanner, so the batch is deliberately small.
  EVIDENCE_SCAN_BATCH_SIZE: z.coerce.number().int().positive().default(25),

  // Sprint 09B.29 Phase 4 — the PUBLIC media cleanup sweep.
  //
  // Avatars and portfolio images had no retirement path at all: a replaced
  // avatar, a removed one, a deleted portfolio image and any upload abandoned
  // between the PUT and the finalize all stayed in the bucket permanently. The
  // portfolio delete additionally wrote `MediaAsset.deletedAt` immediately, so
  // the database asserted bytes were gone while they were still readable.
  //
  // Default OFF, and for a stronger reason than the other workers: this one
  // DELETES BYTES. Off means objects accumulate — a leak, and a visible one in
  // a storage bill. On-by-default with a bug in the eligibility query means
  // somebody's photos are gone. The failure direction is chosen deliberately.
  PUBLIC_MEDIA_CLEANUP_WORKER_ENABLED: trueish.default(false),
  // Fifteen minutes. Nothing waits on this — no provider is watching a screen
  // for it to finish — so it is paced like the expiry sweep, not the scanner.
  PUBLIC_MEDIA_CLEANUP_INTERVAL_MS: z.coerce.number().int().positive().default(900_000),
  // Objects per pass. Each one is a storage round trip.
  PUBLIC_MEDIA_CLEANUP_BATCH_SIZE: z.coerce.number().int().positive().default(50),
  // How long AFTER a reservation expires before its object is considered
  // abandoned. Deliberately generous: an unfinished reservation may be a dead
  // upload, or a live one on a slow connection, and deleting the object out
  // from under a provider watching a progress bar is worse than the leak.
  // Twenty-four hours on top of the presign TTL.
  PUBLIC_MEDIA_CLEANUP_RESERVATION_GRACE_MS: z.coerce.number().int().positive().default(86_400_000),

  // ── Sprint 9: restricted evidence retention (ADR 0012) ────────────────
  // Engineering defaults chosen to be conservative-SHORT. They are not legal
  // advice; legal review is recorded as outstanding in the sprint report.
  // Quarantine is deliberately the LONGEST: destroying malware destroys the
  // evidence of the attack.
  EVIDENCE_RETAIN_VERIFIED_DAYS: z.coerce.number().int().positive().default(90),
  EVIDENCE_RETAIN_REJECTED_DAYS: z.coerce.number().int().positive().default(30),
  EVIDENCE_RETAIN_ABANDONED_DAYS: z.coerce.number().int().positive().default(30),
  EVIDENCE_RETAIN_QUARANTINE_DAYS: z.coerce.number().int().positive().default(180),
  // Lifetime of a minted read authorization for one restricted object. Short
  // enough that a leaked URL is near-worthless; long enough to stream a PDF.
  EVIDENCE_READ_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(120),
  // Hard cap on a single evidence upload, enforced on RECEIVED bytes.
  EVIDENCE_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 1024 * 1024),
  OUTBOX_CLEANUP_INTERVAL_MS: z.coerce.number().int().positive().default(3_600_000),
  // Recipients per notification batch during fan-out. Bounds the size of a
  // single transaction: one 10,000-recipient INSERT would hold locks and bloat
  // WAL, and a failure would redo all of it.
  OUTBOX_FANOUT_BATCH_SIZE: z.coerce.number().int().positive().max(5_000).default(200),

  STARTUP_MAX_RETRIES: z.coerce.number().int().positive().default(5),
  STARTUP_RETRY_BASE_MS: z.coerce.number().int().positive().default(200),
  STARTUP_RETRY_CAP_MS: z.coerce.number().int().positive().default(5_000),

  // --- IAM / Auth ---------------------------------------------------------
  // HS256 symmetric secret. 32+ bytes enforced. Production should migrate to
  // RS256 with an external KMS; see docs/iam.md.
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be >= 32 chars'),
  JWT_ISSUER: z.string().min(1).default('hsm-api'),
  JWT_AUDIENCE: z.string().min(1).default('hsm-clients'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),

  // NOTE: AUTH_SESSION_CACHE_TTL_SECONDS was removed in the D-2 remediation.
  // It bounded how long a cached per-USER "in good standing" flag could keep
  // an access token alive after revocation. The per-request check now reads
  // the Session row itself with no positive cache, so there is no staleness
  // window left to configure. Unknown env keys are stripped by this schema,
  // so a deployment that still sets the old variable boots normally.

  EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().positive().default(24),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(15),

  AUTH_LOCKOUT_THRESHOLD: z.coerce.number().int().positive().default(5),
  AUTH_LOCKOUT_MINUTES: z.coerce.number().int().positive().default(15),

  // Lower bound on response time for anti-enumeration endpoints
  // (register / forgot-password / resend-verification). Must exceed the
  // upper envelope of the existing-user code path or timing leaks the answer.
  // Set to 0 in test environments to keep tests fast.
  AUTH_ANTI_ENUM_DELAY_MS: z.coerce.number().int().nonnegative().default(200),

  // When false, registration auto-verifies the user (sets emailVerifiedAt +
  // status=ACTIVE) so login works immediately without real mail delivery.
  // Must be true in production. Safe to set false for local dev and QA.
  AUTH_REQUIRE_EMAIL_VERIFICATION: trueish.default(true),

  // Draft rehearsal requires explicit opt-in on APP_ENV=staging, even with NODE_ENV=production.
  // Production (APP_ENV=prod, or production without staging identity) always requires approval.
  LEGAL_DRAFT_ACCEPTANCE_ALLOWED: trueish.optional(),

  AUTH_COOKIE_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,31}$/)
    .refine((value) => value === value.trim(), 'Cookie prefix cannot contain whitespace')
    .default('hsm'),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SECURE: trueish.default(true),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  PERMISSION_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(60),

  // --- Rate limiting (D-1) -------------------------------------------------
  // Registration abuse budget. PRODUCTION DEFAULT IS 5 SUBMISSIONS PER
  // ROLLING HOUR and production refuses to boot with a higher value (see
  // env.validation.ts). The override exists so test/dev suites that create
  // many accounts in a row are not throttled — it is NOT a production knob.
  AUTH_REGISTER_THROTTLE_LIMIT: z.coerce.number().int().positive().default(5),
  AUTH_REGISTER_THROTTLE_TTL_SECONDS: z.coerce.number().int().positive().default(3600),

  // OTP verification abuse budget. PRODUCTION DEFAULT IS 20 ATTEMPTS PER
  // ROLLING MINUTE and production refuses to boot with a higher value or a
  // shorter window (see env.validation.ts). Same reasoning as the registration
  // budget above, and the same non-production purpose.
  //
  // Sprint 09B.29 Phase 5B added it because the registration budget already had
  // an override and this one did not, which made the pair inconsistent in a way
  // only a long suite could notice: `AUTH_REGISTER_THROTTLE_LIMIT: 200` let the
  // real-API job create accounts freely and then the 20/minute OTP limiter
  // refused to let it verify them. Eight of that job's twelve failures were one
  // 429, and the rest were its consequences.
  AUTH_OTP_VERIFY_THROTTLE_LIMIT: z.coerce.number().int().positive().default(20),
  AUTH_OTP_VERIFY_THROTTLE_TTL_SECONDS: z.coerce.number().int().positive().default(60),

  // The coarse per-IP backstop every route sits behind. PRODUCTION DEFAULT IS
  // 100 REQUESTS PER ROLLING MINUTE and production refuses to boot with a
  // higher value or a shorter window (see env.validation.ts).
  //
  // Third member of the same family, added for the same reason as the second:
  // a browser suite driving twenty-three real journeys from ONE address is not
  // abuse, but it is indistinguishable from abuse at this layer. The sensitive
  // routes keep their own tighter limits regardless of this value — raising it
  // widens the backstop, never the guards in front of it.
  GLOBAL_THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),
  GLOBAL_THROTTLE_TTL_SECONDS: z.coerce.number().int().positive().default(60),

  // Number of trusted reverse-proxy hops in front of the API. Express's
  // `trust proxy` is set to exactly this number, so the client IP is taken
  // from the Nth-from-the-right X-Forwarded-For entry and a caller-supplied
  // header cannot forge it. 0 (default) = the API is directly exposed and
  // X-Forwarded-For is IGNORED entirely. Never set this higher than the real
  // number of proxies you control: each extra hop lets the client prepend one
  // forged address and walk out of its own rate-limit bucket.
  TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().max(10).default(0),

  // ── Sprint 3: HTTP response hardening ──────────────────────────────────
  //
  // CSP is rolled out in stages rather than switched on, because a policy
  // that is wrong the first time breaks the app for everyone at once and the
  // usual response is to delete it. 'report-only' ships the header as
  // Content-Security-Policy-Report-Only: browsers evaluate it, report what
  // WOULD have been blocked, and block nothing. Once the reports are quiet,
  // 'enforce' flips the same policy to the enforcing header — no directive
  // changes, so the enforcing step cannot surprise anyone.
  //
  // 'off' exists for one reason: a policy that is actively breaking
  // production must be switchable off with an env var, not a redeploy.
  CSP_MODE: z.enum(['off', 'report-only', 'enforce']).default('report-only'),

  // HSTS max-age in seconds, ramped deliberately.
  //
  // HSTS is the one header a mistake in which cannot be withdrawn: once a
  // browser has pinned the directive it refuses plaintext for the full
  // max-age no matter what the server later sends. So the default is 300 (5
  // minutes) — long enough to be real, short enough that a bad rollout ages
  // out within a coffee break. The documented ramp is 300 -> 86400 -> 2592000
  // -> 31536000, and preload/includeSubDomains only at the end, once every
  // subdomain is known to serve TLS.
  HSTS_MAX_AGE_SECONDS: z.coerce.number().int().nonnegative().max(63_072_000).default(300),
  HSTS_INCLUDE_SUBDOMAINS: trueish.default(false),
  HSTS_PRELOAD: trueish.default(false),

  // Bearer token required to scrape /metrics.
  //
  // The endpoint publishes request volumes, latencies and error rates — a
  // free map of which routes exist and which are failing. It was previously
  // unauthenticated, with a comment deferring the problem to "network policy
  // / reverse-proxy rules", which is a control this repo neither owns nor
  // tests.
  //
  // Optional so local runs and existing scrapers are not broken by an
  // upgrade. When it IS set the endpoint requires it; when it is NOT set in
  // production the endpoint stops existing (404) rather than serving to
  // anyone who asks. Health probes are unaffected — they live on
  // /health/live and /health/ready and are never gated by this.
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: z.string().url().optional(),
  OTEL_EXPORTER_OTLP_HEADERS: z.string().max(8192).optional(),
  OTEL_TRACES_SAMPLER_RATIO: z.coerce.number().min(0).max(1).default(0),
  OTEL_SPAN_QUEUE_MAX: z.coerce.number().int().min(1).max(65_536).default(2048),
  METRICS_TOKEN: z.string().min(16).optional(),

  // Rate-limit counters live in Redis so the budget is shared across API
  // replicas. When Redis is unreachable at request time the limiter FAILS
  // CLOSED (429) rather than silently degrading to a per-instance in-memory
  // count an attacker could bypass by spraying replicas. Set false only for
  // single-instance local runs without Redis; production rejects false.
  THROTTLE_REDIS_REQUIRED: trueish.default(true),

  // The native dev launcher opts into authenticated Socket.IO by default.
  // Tests, direct starts and hosted environments retain explicit opt-in.
  // Without a ready transport the gateway rejects handshakes and the web
  // client recovers through authorized REST reads.
  REALTIME_SOCKET_IO: trueish.default(false),
  ...voiceFields,

  // D-4 — cross-instance realtime security.
  //
  // Socket eviction after logout / suspension / provider-status change relies
  // on Socket.IO's Redis adapter to reach sockets held by OTHER API replicas.
  // Without it, a revocation served by pod A silently leaves the victim's
  // socket alive on pod B — the security control appears to work and does not.
  //
  // So: when REALTIME_SOCKET_IO is on and the Redis adapter cannot be wired,
  // a production/staging boot FAILS. Set this to true ONLY for a deployment
  // you know runs exactly one API instance; it is an explicit, auditable
  // acknowledgement that cross-instance eviction is not available, not a
  // convenience toggle.
  REALTIME_ALLOW_SINGLE_INSTANCE: trueish.default(false),

  // Provider take-rate (Sprint 5.6 earnings read model). Marketplace fee
  // expressed in basis points (1 bp = 0.01%). 1000 = 10% take, 0 = fee-
  // free, 10000 = 100%. The earnings service computes platform fees as
  // round(gross * BPS / 10000) per row and per aggregate. When the
  // payouts module ships this value moves into a per-tier rate table —
  // until then a single env-driven rate is the right granularity.
  PROVIDER_PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(10_000).default(1000),

  // The channel remains WhatsApp; the server selects its transport explicitly.
  // Keep Meta as the default so existing deployments retain their sender.
  WHATSAPP_PROVIDER: z.enum(['meta', 'greenapi']).default('meta'),

  // GREEN-API instance credentials. Never expose these via public auth config.
  GREEN_API_URL: optionalProviderSetting(
    z.string().max(256).refine(isGreenApiOrigin, 'Must be a GREEN-API HTTPS origin'),
  ),
  GREEN_API_ID_INSTANCE: optionalProviderSetting(z.string().regex(/^[0-9]{5,32}$/)),
  GREEN_API_TOKEN: optionalProviderSetting(z.string().regex(/^[A-Za-z0-9_-]{1,4096}$/)),
  // WABA only: an approved AUTHENTICATION template identifier from GREEN-API.
  // Ordinary linked-device instances send a text message without this setting.
  GREEN_API_AUTH_TEMPLATE_ID: optionalProviderSetting(z.string().regex(/^[A-Za-z0-9_-]{1,256}$/)),

  // Approved utility template, separate from the one-code authentication template.
  GREEN_API_NOTIFICATION_TEMPLATE_ID: optionalProviderSetting(
    z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  ),

  // Meta Cloud API authentication templates. Credentials never enter platform settings.
  WHATSAPP_ACCESS_TOKEN: optionalProviderSetting(z.string().max(4096)),
  WHATSAPP_PHONE_NUMBER_ID: optionalProviderSetting(z.string().regex(/^[0-9]{5,32}$/)),
  WHATSAPP_GRAPH_API_VERSION: optionalProviderSetting(
    z.string().regex(/^v[0-9]{1,3}\.[0-9]{1,2}$/),
  ),
  WHATSAPP_AUTH_TEMPLATE_NAME: optionalProviderSetting(z.string().regex(/^[a-z0-9_]{1,512}$/)),
  WHATSAPP_AUTH_TEMPLATE_LANGUAGE: optionalProviderSetting(
    z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
  ),
  // Explicit operator assertion after Meta approves an AUTHENTICATION / COPY_CODE template.
  WHATSAPP_AUTH_TEMPLATE_APPROVED: trueish.default(false),
  WHATSAPP_NOTIFICATION_TEMPLATE_NAME: optionalProviderSetting(
    z.string().regex(/^[a-z0-9_]{1,512}$/),
  ),
  WHATSAPP_NOTIFICATION_TEMPLATE_APPROVED: trueish.default(false),
  WHATSAPP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(10_000),

  // --- SMTP / Mail ---------------------------------------------------------
  // When SMTP_HOST is set the API uses Nodemailer; otherwise InMemoryMailAdapter.
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  SMTP_SECURE: trueish.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  ...mailIdentityFields,
  // R21 — bounded SMTP waits. A hung relay must not hold a dispatcher lease or
  // a request's post-commit delivery attempt for Nodemailer's multi-minute
  // defaults. Their sum stays below MAIL_DISPATCH_LEASE_MS.
  SMTP_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(15_000),
  SMTP_GREETING_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(30_000),
  SMTP_SOCKET_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),
  // R21 — durable delivery. Base64 of 32 random bytes; seals the one-time
  // code/link of a queued message at rest. Unset in production → a subkey
  // derived from JWT_ACCESS_SECRET (warned at boot); unset elsewhere → a
  // process-local key. Must decode to exactly 32 bytes when set.
  MAIL_INTENT_ENCRYPTION_KEY: z.string().optional(),
  // R21 — retry loop for queued mail. Off is a supported state for tests and
  // one-shot processes; the post-commit first attempt still runs.
  MAIL_DISPATCHER_ENABLED: trueish.default(true),
  MAIL_DISPATCH_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(5_000),
  MAIL_DISPATCH_LEASE_MS: z.coerce.number().int().min(60_000).max(600_000).default(90_000),
  // R21 — shared secret for the signed delivery-feedback endpoint
  // (POST /v1/mail/feedback). Unset → the endpoint answers 404 and no
  // feedback is accepted. At least 32 characters when set.
  MAIL_FEEDBACK_SIGNING_SECRET: z.string().min(32).optional(),

  // --- Storage / Media uploads ---------------------------------------------
  // The API development profile selects private B2 before parsing.
  // Isolated local fixtures use LocalDiskStorageAdapter which writes to
  //   LOCAL_STORAGE_DIR (absolute preferred; defaults to a stable workspace
  //   root while preserving a sole legacy apps/api/.media-uploads). The
  //   API serves uploads via signed PUT + public GET routes the controller
  //   exposes in disk-based test fixtures.
  // STORAGE_DRIVER=s3                → S3StorageAdapter, browser PUTs go
  //   directly to S3-compatible storage (AWS, R2, MinIO, DO Spaces). The
  //   adapter requires S3_BUCKET + S3_REGION at minimum; credentials follow
  //   the AWS SDK provider chain unless S3_ACCESS_KEY_ID + _SECRET are set.
  ...b2Fields,
  STORAGE_DRIVER: z.enum(['local', 's3', 'b2']).default('local'),
  LOCAL_STORAGE_DIR: z.string().optional(),
  // Native B2 always sets this false. Legacy disk fixtures can opt in.
  NATIVE_LOCAL_MEDIA: trueish.optional(),
  // Sprint 9B.3 — restricted evidence lives under its OWN root, not a
  // subdirectory of the public media root. ADR 0009 asks for the split to be
  // enforced twice, by configuration AND by code; a shared root would leave
  // only the code half, so a public route that lost its isRestrictedKey check
  // could still resolve a passport. Defaults to <workspace>/.restricted-uploads
  // while preserving existing local evidence under the historical API root.
  RESTRICTED_STORAGE_DIR: z.string().optional(),

  // Used by the LocalDiskStorageAdapter to HMAC-sign upload tokens.
  // Optional: when unset the adapter falls back to JWT_ACCESS_SECRET.
  // Production deploys SHOULD set a dedicated secret so the two
  // contexts (auth vs media tokens) can be rotated independently.
  MEDIA_SIGNING_SECRET: z.string().optional(),

  // Public origin the LocalDiskStorageAdapter embeds in presigned URLs
  // it returns to the browser. Falls back to http://localhost:<PORT>
  // for dev. In preview / prod set this to the externally-visible
  // origin of the API (e.g. https://api.example.com).
  PUBLIC_API_URL: z.string().optional(),

  // --- Evidence malware scanning (Sprint 9B.4) ------------------------------
  // Which adapter clears restricted identity evidence for review.
  //
  //   none    (default) UnconfiguredMalwareScanner. Scans nothing and NEVER
  //           returns CLEAN, so evidence uploads and is simply unreadable.
  //           A visible, diagnosable failure rather than silent trust.
  //   test    DeterministicTestScanner. Recognises the EICAR test file and
  //           clears everything else. REFUSED AT BOOT when the process
  //           believes it is production — it is the one adapter that can mark
  //           a file CLEAN without scanning it.
  //   clamav  ClamAvMalwareScanner, using mTLS for the B2 profile.
  //
  // An unrecognised value is a boot error, not a fallback: falling back to
  // 'none' on a typo would silently disable scanning.
  EVIDENCE_SCANNER_DRIVER: z.enum(['none', 'test', 'clamav']).default('none'),

  // clamd connection. Required only when EVIDENCE_SCANNER_DRIVER=clamav; the
  // adapter refuses to construct without a host rather than failing later on
  // the one path where "not scanned" and "clean" must never be confusable.
  CLAMAV_TLS_DIR: z.string().optional(),
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  // A scan that never returns must not hold a worker forever.
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),

  // S3-only env. None is required when STORAGE_DRIVER=local; the
  // adapter throws a clear error at presign time if S3 is selected
  // without a bucket.
  S3_BUCKET: z.string().optional(),
  // Private portfolio staging: distinct from public media and identity evidence.
  // Required only when creating portfolio uploads with the S3 driver.
  S3_PORTFOLIO_BUCKET: z.string().optional(),
  // MinIO has no public ACLs or AWS public-access-block API. Explicit opt-in
  // requires an authenticated proof that its anonymous bucket policy is absent.
  S3_PORTFOLIO_PRIVACY_MODE: z.enum(['aws', 'minio']).default('aws'),
  S3_REGION: z.string().default('us-east-1'),
  S3_ENDPOINT: z.string().optional(),
  // API mode keeps the S3 endpoint private; browsers PUT signed capabilities to the API.
  S3_UPLOAD_TRANSPORT: z.enum(['direct', 'api']).default('direct'),
  S3_FORCE_PATH_STYLE: trueish.default(false),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_BASE_URL: z.string().optional(),
  // Sprint 9B.3 — the restricted evidence bucket. Same reasoning as
  // RESTRICTED_STORAGE_DIR: a distinct bucket means the public/restricted
  // split survives a code mistake. Falls back to S3_BUCKET when unset, which
  // is a deliberate operator choice rather than a default worth relying on.
  S3_RESTRICTED_BUCKET: z.string().optional(),
});

// Sprint 4 — "enabled but unconfigured" must fail at BOOT, not at the first
// ping. Leaving MONGODB_URI unconditionally optional would let the API start
// with MONGODB_ENABLED=true and no URI, and the only symptom would be a
// readiness check going down some seconds later.
//
// Kept as a refinement on a named base schema rather than chained directly
// onto the object literal: chaining re-indents all 200+ lines of the object
// and buries a four-line behaviour change in a whole-file diff.
export const envSchema = baseEnvSchema.superRefine((env, ctx) => {
  validateB2(env, ctx);
  if (env.RESEND_WEBHOOK_SECRET && (!isResendRelay(env.SMTP_HOST) || !env.SMTP_PASS?.trim())) {
    ctx.addIssue({
      code: 'custom',
      path: ['RESEND_WEBHOOK_SECRET'],
      message: 'Resend feedback requires smtp.resend.com and its sending key.',
    });
  }
  const relay = [env.VOICE_TURN_URLS.length, env.VOICE_TURN_CREDENTIALS_URL, env.VOICE_TURN_TOKEN];
  if (relay.some(Boolean) && !relay.every(Boolean)) {
    ctx.addIssue({
      code: 'custom',
      path: ['VOICE_TURN_URLS'],
      message:
        'Configure VOICE_TURN_URLS, VOICE_TURN_CREDENTIALS_URL and VOICE_TURN_TOKEN together.',
    });
  }
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (env.STORAGE_DRIVER !== 'b2' && env.S3_PORTFOLIO_PRIVACY_MODE === 'minio') {
    let validEndpoint = false;
    try {
      const endpoint = new URL(env.S3_ENDPOINT ?? '');
      validEndpoint =
        ['http:', 'https:'].includes(endpoint.protocol) &&
        !endpoint.username &&
        !endpoint.password &&
        !endpoint.search &&
        !endpoint.hash;
    } catch {
      // An absent or malformed endpoint must not select AWS with MinIO checks.
    }
    if (!validEndpoint)
      issue('S3_ENDPOINT', 'MinIO privacy mode requires an explicit HTTP(S) endpoint');
  }
  if (
    env.STORAGE_DRIVER === 'b2' ||
    (env.STORAGE_DRIVER === 's3' && env.S3_UPLOAD_TRANSPORT === 'api')
  ) {
    let valid = false;
    try {
      const url = new URL(env.PUBLIC_API_URL ?? '');
      valid =
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname === '/' &&
        env.PUBLIC_API_URL === env.PUBLIC_API_URL?.trim() &&
        (env.NODE_ENV !== 'production' || url.protocol === 'https:');
    } catch {
      /* Invalid public origins fail at boot, before any upload is issued. */
    }
    if (!valid)
      issue(
        'PUBLIC_API_URL',
        'API-mediated S3 uploads require a valid public API origin (HTTPS in production)',
      );
  }
  if (env.OUTBOX_DELIVERY_DEADLINE_MS <= env.OUTBOX_DELIVERY_TX_TIMEOUT_MS)
    issue('OUTBOX_DELIVERY_DEADLINE_MS', 'Must exceed the delivery transaction timeout');
  if (env.OUTBOX_DELIVERY_TX_TIMEOUT_MS >= env.OUTBOX_CLAIM_TIMEOUT_MS)
    issue('OUTBOX_CLAIM_TIMEOUT_MS', 'Must exceed the delivery transaction timeout');
  const endpoint = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  if (endpoint && URL.canParse(endpoint)) {
    const url = new URL(endpoint);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash)
      issue(
        'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
        'Requires an HTTP(S) endpoint without userinfo or fragment',
      );
    if (env.NODE_ENV === 'production' && url.protocol !== 'https:')
      issue('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT', 'Production export requires HTTPS');
  }
  if (env.OTEL_EXPORTER_OTLP_HEADERS) {
    if (!endpoint) issue('OTEL_EXPORTER_OTLP_HEADERS', 'Requires an export endpoint');
    const names = new Set<string>();
    for (const pair of env.OTEL_EXPORTER_OTLP_HEADERS.split(',')) {
      const match = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+)=([^\r\n]+)$/.exec(pair.trim());
      if (
        !match ||
        ['host', 'content-length', 'connection', '__proto__'].includes(match[1].toLowerCase()) ||
        names.has(match[1].toLowerCase())
      ) {
        issue('OTEL_EXPORTER_OTLP_HEADERS', 'Requires unique valid header assignments');
      } else names.add(match[1].toLowerCase());
    }
  }
  if (env.MONGODB_ENABLED && !env.MONGODB_URI) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['MONGODB_URI'],
      message: 'MONGODB_URI is required when MONGODB_ENABLED=true',
    });
  }
});

export type AppEnv = z.infer<typeof envSchema>;
