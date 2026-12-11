#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { parseEnv } = require('node:util');
const { randomUUID } = require('node:crypto');
const {
  HEX,
  insist,
  exact,
  canonical,
  digest,
  timestamp,
  validateRecoverySet,
  readVerifiedFile,
  readJson,
  verifyArtifacts,
  verifyAuthorization,
} = require('./validate-recovery-set.cjs');
const {
  verifyWebBuildInfo,
  documentCsp,
  DOCUMENT_HEADER_CSP,
} = require('../security-app/web-build-identity.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const FORCED_ENV = Object.freeze({
  NODE_ENV: 'production',
  APP_ENV: 'staging',
  PORT: '4000',
  OUTBOX_WORKER_ENABLED: 'false',
  MAIL_DISPATCHER_ENABLED: 'false',
  EVIDENCE_SCAN_WORKER_ENABLED: 'false',
  VERIFICATION_EXPIRY_WORKER_ENABLED: 'false',
  PUBLIC_MEDIA_CLEANUP_WORKER_ENABLED: 'false',
  VERIFICATION_ENFORCED: 'false',
  REQUEST_INTAKE_AI_ENABLED: 'false',
  MONEY_REFUND_AUTHORIZATION_ENABLED: 'false',
  MONEY_STRIPE_SANDBOX_JSON: '',
  MONEY_STRIPE_PUBLISHABLE_KEY: '',
  OPENAI_API_KEY: '',
  WHATSAPP_ACCESS_TOKEN: '',
  WHATSAPP_PROVIDER: 'meta',
  WHATSAPP_PHONE_NUMBER_ID: '',
  WHATSAPP_AUTH_TEMPLATE_NAME: '',
  WHATSAPP_AUTH_TEMPLATE_APPROVED: 'false',
  GREEN_API_URL: '',
  GREEN_API_ID_INSTANCE: '',
  GREEN_API_TOKEN: '',
  GREEN_API_AUTH_TEMPLATE_ID: '',
  MONGODB_ENABLED: 'false',
  STARTUP_MAX_RETRIES: '1',
  COOKIE_SECURE: 'true',
  OTEL_SDK_DISABLED: 'true',
});
const ENV_KEYS = new Set([
  ...Object.keys(FORCED_ENV),
  'DATABASE_URL',
  'REDIS_HOST',
  'REDIS_PORT',
  'REDIS_PASSWORD',
  'REDIS_DB',
  'REDIS_TLS',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_FROM',
  'JWT_ACCESS_SECRET',
  'JWT_ISSUER',
  'JWT_AUDIENCE',
  'AUTH_COOKIE_PREFIX',
  'AUTH_REQUIRE_EMAIL_VERIFICATION',
  'FRONTEND_URL',
  'CORS_ORIGINS',
  'PUBLIC_API_URL',
  'STORAGE_DRIVER',
  'S3_ENDPOINT',
  'S3_REGION',
  'S3_BUCKET',
  'S3_RESTRICTED_BUCKET',
  'S3_PORTFOLIO_BUCKET',
  'S3_PORTFOLIO_PRIVACY_MODE',
  'S3_UPLOAD_TRANSPORT',
  'S3_FORCE_PATH_STYLE',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'DISPUTE_PRIVATE_ACTIVE_KEY',
  'DISPUTE_PRIVATE_KEYS_JSON',
  'MAIL_INTENT_ENCRYPTION_KEY',
  'LOG_LEVEL',
]);

// Fixed read-only catalog query. No operator-provided SQL, migrations, shell,
// search_path or connection string reaches this command. Ordered JSON retains
// historical failed/rolled-back Prisma rows as well as current named checksums.
const SCHEMA_SQL = String.raw`
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = public, pg_catalog;
SELECT json_build_object(
 'database', current_database(),
 'systemIdentifier', (pg_control_system()).system_identifier::text,
 'roles', (SELECT coalesce(json_agg(json_build_array(rolname,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,has_database_privilege(oid,current_database(),'CREATE'),has_schema_privilege(oid,'public','CREATE')) ORDER BY rolname),'[]'::json) FROM pg_roles),
 'history', (SELECT coalesce(json_agg(to_jsonb(m) ORDER BY m.migration_name,m.id),'[]'::json) FROM public._prisma_migrations m),
 'catalog', json_build_object(
  'relations', (SELECT coalesce(json_agg(json_build_array(c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.relacl) ORDER BY c.relname),'[]'::json) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S')),
  'columns', (SELECT coalesce(json_agg(json_build_array(c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY c.relname,a.attnum),'[]'::json) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped AND c.relkind IN ('r','p','v','m')),
  'constraints', (SELECT coalesce(json_agg(json_build_array(c.relname,k.conname,pg_get_constraintdef(k.oid,true),k.convalidated) ORDER BY c.relname,k.conname),'[]'::json) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
  'indexes', (SELECT coalesce(json_agg(json_build_array(tablename,indexname,indexdef) ORDER BY tablename,indexname),'[]'::json) FROM pg_indexes WHERE schemaname='public'),
  'enums', (SELECT coalesce(json_agg(json_build_array(t.typname,e.enumsortorder::text,e.enumlabel) ORDER BY t.typname,e.enumsortorder),'[]'::json) FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'),
  'functions', (SELECT coalesce(json_agg(json_build_array(p.proname,pg_get_function_identity_arguments(p.oid),pg_get_functiondef(p.oid),p.proacl) ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)),'[]'::json) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind IN ('f','p')),
  'triggers', (SELECT coalesce(json_agg(json_build_array(c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) ORDER BY c.relname,t.tgname),'[]'::json) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal),
  'policies', (SELECT coalesce(json_agg(to_jsonb(p) ORDER BY p.tablename,p.policyname),'[]'::json) FROM pg_policies p WHERE p.schemaname='public'),
  'views', (SELECT coalesce(json_agg(json_build_array(viewname,definition) ORDER BY viewname),'[]'::json) FROM pg_views WHERE schemaname='public'),
  'materializedViews', (SELECT coalesce(json_agg(json_build_array(matviewname,definition) ORDER BY matviewname),'[]'::json) FROM pg_matviews WHERE schemaname='public'),
  'sequences', (SELECT coalesce(json_agg(json_build_array(sequencename,data_type::text,start_value::text,min_value::text,max_value::text,increment_by::text,cycle,cache_size::text) ORDER BY sequencename),'[]'::json) FROM pg_sequences WHERE schemaname='public')
 ));
ROLLBACK;`;

// This is an isolated, rollback-only behavior test against the actual forward
// schema, not a string search for a trigger. All inserted rows roll back even
// on connection loss. The previous migrator is never executed.
function provenanceSql(token) {
  insist(/^[a-f0-9]{32}$/u.test(token), 'invalid private fixture identity');
  return String.raw`
BEGIN;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = public, pg_catalog;
DO $r36$
DECLARE p text := 'r36_${token}'; denied boolean;
BEGIN
 INSERT INTO "User" (id,email,"firstName","lastName","updatedAt") VALUES (p||'_maker',p||'_maker@recovery.example.invalid','Recovery','Maker',now()),(p||'_checker',p||'_checker@recovery.example.invalid','Recovery','Checker',now());
 INSERT INTO "MoneyReconciliationException" (id,kind,"subjectType","subjectId") VALUES (p||'_legacy','TIMING_DIFFERENCE','LedgerTransaction',p||'_legacy'),(p||'_case','TIMING_DIFFERENCE','LedgerTransaction',p||'_case');
 UPDATE "MoneyReconciliationException" SET "resolvedAt"=now(),"resolutionCode"='R36_RESOLVED' WHERE id=p||'_legacy';
 denied := false;
 BEGIN
  UPDATE "MoneyReconciliationException" SET "resolvedAt"=NULL,"resolutionCode"=NULL WHERE id=p||'_legacy';
 EXCEPTION WHEN restrict_violation THEN denied := true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'R36 legacy provenance guard failed'; END IF;
 INSERT INTO "MoneyReconciliationWindow" (id,"adapterId",mode,"accountReference",currency,"startsAt","endsAt","updatedAt") VALUES (p||'_window','r36','SANDBOX',p,'USD',now(),now()+interval '1 hour',now());
 INSERT INTO "MoneyReconciliationCase" ("exceptionId","windowId",severity,"originalEvidenceDigest","lastCheckedAt") VALUES (p||'_case',p||'_window','WARNING',repeat('a',64),now());
 denied := false;
 BEGIN
  UPDATE "MoneyReconciliationException" SET "resolvedAt"=now(),"resolutionCode"='R36_RESOLVED' WHERE id=p||'_case';
 EXCEPTION WHEN restrict_violation THEN denied := true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'R36 missing decision was accepted'; END IF;
 UPDATE "MoneyReconciliationCase" SET revision=1 WHERE "exceptionId"=p||'_case';
 INSERT INTO "MoneyReconciliationDecision" (id,"exceptionId",revision,action,"makerUserId","checkerUserId","idempotencyKey","payloadHash","reasonCode") VALUES (p||'_decision',p||'_case',1,'RESOLVE',p||'_maker',p||'_checker',p,repeat('b',64),'R36_RESOLVED');
 UPDATE "MoneyReconciliationException" SET "resolvedAt"=clock_timestamp(),"resolutionCode"='R36_RESOLVED' WHERE id=p||'_case';
 denied := false;
 BEGIN
  UPDATE "MoneyReconciliationDecision" SET "reasonCode"='R36_CHANGED' WHERE id=p||'_decision';
 EXCEPTION WHEN restrict_violation THEN denied := true;
 END;
 IF NOT denied THEN RAISE EXCEPTION 'R36 immutable decision was altered'; END IF;
END $r36$;
ROLLBACK;
SELECT '{"provenance":"PASS","transaction":"ROLLED_BACK"}';`;
}

function execute(args, options = {}) {
  const result = spawnSync('docker', args, {
    encoding: 'utf8',
    timeout: 90000,
    maxBuffer: 8 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SYSTEMROOT: process.env.SYSTEMROOT },
    ...options,
  });
  insist(result.status === 0 && !result.error, 'Docker phase failed; command output withheld');
  return result.stdout.trim();
}
function dockerFor(set, run) {
  let endpoint;
  return (...args) => {
    if (endpoint === undefined) {
      const observed = parseOutput(
        run([
          '--context',
          set.target.dockerContext,
          'context',
          'inspect',
          set.target.dockerContext,
          '--format',
          '{{json .Endpoints.docker.Host}}',
        ]),
      );
      insist(
        typeof observed === 'string' &&
          !/[\r\n\0]/u.test(observed) &&
          (/^unix:\/\/\/[^/].*$/u.test(observed) ||
            /^npipe:\/\/\/\/\.\/pipe\/[^/]+$/u.test(observed)),
        'a local daemon is required',
      );
      endpoint = observed;
    }
    // The named context is mutable. Resolve it once, then pin every read and
    // mutation to the verified local endpoint; execute() strips routing env.
    return run(['--host', endpoint, ...args]);
  };
}
function parseOutput(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('recovery: invalid Docker observation; contents withheld');
  }
}

function inspectIsolation(set, docker, applicationIds = []) {
  const target = set.target;
  insist(
    parseOutput(docker('info', '--format', '{{json .ID}}')) === target.daemonId,
    'Docker daemon identity mismatch',
  );
  const network = parseOutput(docker('network', 'inspect', target.networkId))[0];
  insist(
    network &&
      network.Id === target.networkId &&
      network.Name === target.networkName &&
      network.Internal === true &&
      network.Driver === 'bridge' &&
      network.Scope === 'local' &&
      network.EnableIPv6 === false,
    'restored network must be an IPv4-only local internal bridge',
  );
  const expectedIds = [
    ...Object.values(target.containers).map((item) => item.id),
    ...applicationIds,
  ].sort();
  insist(
    canonical(Object.keys(network.Containers || {}).sort()) === canonical(expectedIds),
    'unapproved peer or missing restored service on isolated network',
  );
  for (const service of Object.values(target.containers)) {
    const container = parseOutput(docker('container', 'inspect', service.id))[0];
    insist(
      container &&
        container.Id === service.id &&
        container.Name === `/${service.name}` &&
        container.State?.Running === true,
      'restored service identity/state mismatch',
    );
    const nets = Object.values(container.NetworkSettings?.Networks || {});
    insist(
      nets.length === 1 &&
        nets[0].NetworkID === target.networkId &&
        (nets[0].Aliases || []).includes(service.name),
      'restored service has another network or wrong DNS identity',
    );
    const host = container.HostConfig || {};
    insist(
      !host.Privileged &&
        !host.PublishAllPorts &&
        !host.NetworkMode?.startsWith('host') &&
        !host.PidMode &&
        !host.IpcMode?.startsWith('host') &&
        !(host.CapAdd || []).length &&
        !(host.Devices || []).length &&
        !(host.ExtraHosts || []).length &&
        Object.keys(host.PortBindings || {}).length === 0,
      'restored infrastructure can escape the isolated network',
    );
    insist(
      (container.Mounts || []).every(
        (mount) =>
          mount.Type === 'volume' &&
          target.volumeNames.includes(mount.Name) &&
          !set.source.volumeNames.includes(mount.Name),
      ),
      'source/bind/unapproved mount refused',
    );
  }
  for (const name of target.volumeNames) {
    const volume = parseOutput(docker('volume', 'inspect', name))[0];
    insist(
      volume?.Name === name &&
        volume.Driver === 'local' &&
        Object.keys(volume.Options || {}).length === 0,
      'remote or aliased storage volume refused',
    );
  }
}

function verifyImages(set, docker) {
  for (const kind of ['api', 'web']) {
    const image = set.rollback.images[kind];
    const record = parseOutput(docker('image', 'inspect', image))[0];
    insist(
      record?.RepoDigests?.includes(image) &&
        record.Config?.Labels?.['org.opencontainers.image.revision'] === set.rollback.sourceSha,
      'immutable image/source provenance mismatch',
    );
    insist(
      record.Config.User &&
        !/^(?:root|0)(?::|$)/u.test(record.Config.User) &&
        !Object.keys(record.Config.Volumes || {}).length,
      'application image must be non-root with no declared volumes',
    );
    if (kind === 'web') {
      const labels = record.Config.Labels;
      insist(
        labels['io.hsm.web.api-url'] === set.rollback.web.apiOrigin &&
          labels['io.hsm.web.config-fingerprint'] === set.rollback.web.configFingerprint &&
          labels['io.hsm.web.onboarding-v2'] === String(set.rollback.web.onboardingV2) &&
          labels['io.hsm.web.stripe-sandbox'] === String(set.rollback.web.stripeSandbox),
        'web image public configuration mismatch',
      );
    }
  }
}

function inspectRuntime(set, file) {
  const absolute = path.resolve(file);
  insist(
    !absolute.startsWith(`${ROOT}${path.sep}`),
    'runtime secrets must be outside the repository',
  );
  const raw = readVerifiedFile(absolute, { limit: 262144, privateFile: true });
  insist(raw.sha256 === set.runtimeConfigSha256, 'runtime file is not the approved configuration');
  const values = parseEnv(raw.bytes.toString('utf8'));
  insist(
    Object.keys(values).every((key) => ENV_KEYS.has(key)),
    'unapproved environment key; provider credentials, startup overrides and external endpoints are forbidden',
  );
  insist(
    Object.values(values).every((value) => !/[\r\n\0]/u.test(value)),
    'multiline runtime values unsupported',
  );
  for (const [key, value] of Object.entries(FORCED_ENV))
    insist(
      values[key] === undefined || values[key] === value,
      'runtime attempts to enable a disabled recovery capability',
    );
  const database = new URL(values.DATABASE_URL);
  insist(
    ['postgres:', 'postgresql:'].includes(database.protocol) &&
      database.hostname === set.target.containers.postgres.name &&
      decodeURIComponent(database.pathname.slice(1)) === set.target.database.name &&
      decodeURIComponent(database.username) === set.target.database.user &&
      database.password &&
      !database.hash,
    'runtime database differs from isolated target',
  );
  const query = [...database.searchParams.entries()];
  insist(
    query.every(([key]) => ['schema', 'sslmode', 'sslaccept', 'connection_limit'].includes(key)) &&
      new Set(query.map(([key]) => key)).size === query.length &&
      (!database.searchParams.has('schema') || database.searchParams.get('schema') === 'public'),
    'runtime database options can change target authority',
  );
  insist(
    values.REDIS_HOST === set.target.containers.redis.name &&
      /^\d{1,5}$/u.test(values.REDIS_PORT || '') &&
      values.REDIS_PASSWORD?.length >= 16 &&
      values.REDIS_DB === '0',
    'isolated authenticated Redis required',
  );
  insist(
    values.SMTP_HOST === set.target.containers.mail.name &&
      /^\d{1,5}$/u.test(values.SMTP_PORT || ''),
    'isolated SMTP sink required',
  );
  insist(
    values.STORAGE_DRIVER === 's3' &&
      values.S3_PORTFOLIO_PRIVACY_MODE === 'minio' &&
      values.S3_FORCE_PATH_STYLE === 'true' &&
      values.S3_ACCESS_KEY_ID &&
      values.S3_SECRET_ACCESS_KEY,
    'explicit isolated MinIO credentials/configuration required',
  );
  const storage = new URL(values.S3_ENDPOINT);
  insist(
    ['http:', 'https:'].includes(storage.protocol) &&
      storage.hostname === set.target.containers.storage.name &&
      !storage.username &&
      !storage.password &&
      !storage.search &&
      !storage.hash &&
      storage.pathname === '/',
    'storage endpoint outside restored target',
  );
  const buckets = [values.S3_BUCKET, values.S3_RESTRICTED_BUCKET, values.S3_PORTFOLIO_BUCKET];
  insist(
    buckets.every(
      (name) =>
        typeof name === 'string' &&
        /^[a-z0-9-]{3,63}$/u.test(name) &&
        name.startsWith(`${set.target.projectName}-`),
    ) && new Set(buckets).size === 3,
    'isolated distinct storage buckets required',
  );
  insist(
    values.JWT_ACCESS_SECRET?.length >= 32 &&
      /^[a-z][a-z0-9_]{0,31}$/u.test(values.AUTH_COOKIE_PREFIX || ''),
    'explicit session namespace and protected signing key required',
  );
  insist(
    values.FRONTEND_URL === set.rollback.web.webOrigin &&
      values.CORS_ORIGINS === set.rollback.web.webOrigin &&
      values.PUBLIC_API_URL === set.rollback.web.apiOrigin,
    'runtime public origins differ from approved image configuration',
  );
  const normalized = { ...values, ...FORCED_ENV };
  return {
    values: normalized,
    bytes: Object.entries(normalized)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
  };
}

function inspectProbeSessions(file, cookiePrefix) {
  const sessions = readJson(file, { limit: 32768, privateFile: true });
  exact(sessions, ['seeker', 'provider', 'admin'], 'private session fixtures');
  insist(
    Object.values(sessions).every(
      (value) =>
        typeof value === 'string' &&
        value.length < 8192 &&
        /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(value),
    ) && new Set(Object.values(sessions)).size === 3,
    'distinct existing test sessions required',
  );
  return Object.fromEntries(
    Object.entries(sessions).map(([role, token]) => [role, `${cookiePrefix}_at=${token}`]),
  );
}

function sql(docker, set, text) {
  // docker exec otherwise inherits the container's libpq routing, service and
  // startup settings. Pin the socket and clear all inherited PG* / HOME / PATH
  // inputs before starting psql. -X forbids startup files; -w forbids a prompt.
  return docker(
    'exec',
    '--user',
    'postgres',
    set.target.containers.postgres.id,
    '/usr/bin/env',
    '-i',
    'PATH=/usr/local/bin:/usr/bin:/bin',
    'PGHOST=/var/run/postgresql',
    'PGPORT=5432',
    'PGCONNECT_TIMEOUT=5',
    'PGCLIENTENCODING=UTF8',
    'psql',
    '-X',
    '-w',
    '--quiet',
    '--tuples-only',
    '--no-align',
    '--set',
    'ON_ERROR_STOP=1',
    '--username',
    'postgres',
    '--dbname',
    set.target.database.name,
    '--command',
    text,
  );
}
function observeSchema(set, docker) {
  const observed = parseOutput(sql(docker, set, SCHEMA_SQL));
  insist(
    observed.database === set.target.database.name &&
      observed.systemIdentifier === set.target.database.systemIdentifier,
    'observed PostgreSQL cluster/database mismatch',
  );
  const applicationRole = observed.roles?.find((role) => role[0] === set.target.database.user);
  insist(
    applicationRole?.length === 8 && applicationRole.slice(1).every((flag) => flag === false),
    'application database role has administrative/schema-creation privileges or is missing',
  );
  insist(
    Array.isArray(observed.history) &&
      observed.history.length > 0 &&
      observed.history.every((item) => item.finished_at || item.rolled_back_at),
    'unfinished migration found',
  );
  const applied = observed.history
    .filter((item) => item.finished_at && !item.rolled_back_at)
    .map((item) => ({ name: item.migration_name, sha256: item.checksum }))
    .sort((a, b) => a.name.localeCompare(b.name));
  insist(
    canonical(applied) === canonical(set.forwardSchema.migrations) &&
      digest(observed.history) === set.forwardSchema.historySha256 &&
      digest(observed.catalog) === set.forwardSchema.catalogSha256,
    'observed migration/catalog fingerprints differ from approved forward schema',
  );
  insist(
    observed.catalog.functions.some((item) => item[0] === 'money_reconciliation_exception_guard') &&
      observed.catalog.triggers.some(
        (item) => item[1] === 'g3_decision_immutable' && ['O', 'A'].includes(item[2]),
      ),
    'required financial provenance guards missing/disabled',
  );
  return {
    migrations: applied.length,
    historySha256: digest(observed.history),
    catalogSha256: digest(observed.catalog),
  };
}

function observeProbeCases(set, docker) {
  const ids = ['legacy', 'provenance'].map((kind) =>
    set.checks
      .find((check) => check.id === `reconciliation-${kind}`)
      .path.split('/')
      .at(-1),
  );
  insist(
    ids.every((id) => /^[a-zA-Z0-9_-]{1,100}$/u.test(id)),
    'invalid reconciliation probe identity',
  );
  const observed = parseOutput(
    sql(
      docker,
      set,
      `BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SELECT json_build_object(
 'legacy', EXISTS(SELECT 1 FROM public."MoneyReconciliationException" e WHERE e.id='${ids[0]}' AND NOT EXISTS(SELECT 1 FROM public."MoneyReconciliationCase" c WHERE c."exceptionId"=e.id)),
 'provenance', EXISTS(SELECT 1 FROM public."MoneyReconciliationException" e JOIN public."MoneyReconciliationCase" c ON c."exceptionId"=e.id JOIN public."MoneyReconciliationDecision" d ON d."exceptionId"=c."exceptionId" AND d.revision=c.revision WHERE e.id='${ids[1]}' AND ((e."resolvedAt" IS NOT NULL AND d.action='RESOLVE' AND e."resolutionCode"=d."reasonCode" AND e."resolvedAt">=d."createdAt") OR (e."resolvedAt" IS NULL AND d.action='REOPEN'))));
ROLLBACK;`,
    ),
  );
  insist(
    observed.legacy === true && observed.provenance === true,
    'actual useful-service fixtures do not cover legacy and decision-backed cases',
  );
  return { legacy: true, provenance: true };
}

function applicationArgs(set, kind, environmentFile) {
  const args = [
    'run',
    '--detach',
    '--pull',
    'never',
    '--name',
    `${set.target.projectName}-${kind}`,
    '--label',
    `io.hsm.recovery-set=${set.id}`,
    '--network',
    set.target.networkId,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '--pids-limit',
    '256',
    '--memory',
    kind === 'api' ? '1g' : '256m',
    '--cpus',
    '1',
    '--restart',
    'no',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=128m',
    '--publish',
    `127.0.0.1:${set.target.ports[kind]}:${kind === 'api' ? 4000 : 8080}`,
  ];
  if (kind === 'api')
    args.push(
      '--env-file',
      environmentFile,
      '--entrypoint',
      'node',
      set.rollback.images.api,
      'dist/main.js',
    );
  else args.push('--entrypoint', 'nginx', set.rollback.images.web, '-g', 'daemon off;');
  return args;
}

function inspectApplications(set, docker, ids, runtime) {
  for (const [index, kind] of ['api', 'web'].entries()) {
    const container = parseOutput(docker('container', 'inspect', ids[index]))[0];
    insist(
      container?.Id === ids[index] &&
        container.Name === `/${set.target.projectName}-${kind}` &&
        container.State?.Running === true &&
        container.Config?.Image === set.rollback.images[kind],
      'started application identity differs',
    );
    insist(
      canonical(container.Config.Entrypoint) === canonical([kind === 'api' ? 'node' : 'nginx']) &&
        canonical(container.Config.Cmd) ===
          canonical(kind === 'api' ? ['dist/main.js'] : ['-g', 'daemon off;']),
      'started application command differs',
    );
    const networks = Object.values(container.NetworkSettings?.Networks || {});
    insist(
      networks.length === 1 && networks[0].NetworkID === set.target.networkId,
      'application is not isolated',
    );
    const host = container.HostConfig || {};
    const ports = {
      [`${kind === 'api' ? 4000 : 8080}/tcp`]: [
        { HostIp: '127.0.0.1', HostPort: String(set.target.ports[kind]) },
      ],
    };
    insist(
      !host.Privileged &&
        host.ReadonlyRootfs === true &&
        host.RestartPolicy?.Name === 'no' &&
        (host.CapDrop || []).includes('ALL') &&
        (host.SecurityOpt || []).includes('no-new-privileges:true') &&
        canonical(host.PortBindings) === canonical(ports),
      'application isolation/loopback bindings differ',
    );
    insist(
      (container.Mounts || []).every(
        (mount) => mount.Type === 'tmpfs' && mount.Destination === '/tmp',
      ),
      'application source/data mounts are forbidden',
    );
    if (kind === 'api') {
      const entries = (container.Config.Env || []).map((entry) => [
        entry.slice(0, entry.indexOf('=')),
        entry.slice(entry.indexOf('=') + 1),
      ]);
      insist(
        new Set(entries.map(([key]) => key)).size === entries.length,
        'duplicate application environment authority',
      );
      const actual = Object.fromEntries(entries);
      insist(
        Object.entries(runtime).every(([key, value]) => actual[key] === value) &&
          actual.HSM_SOURCE_SHA === set.rollback.sourceSha,
        'actual application configuration or disabled workers differ',
      );
    }
  }
}

async function boundedGet(port, route, { headers = {}, request = fetch } = {}) {
  const response = await request(`http://127.0.0.1:${port}${route}`, {
    method: 'GET',
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(2000),
    headers,
  });
  const length = response.headers.get('content-length');
  insist(
    length === null || (/^\d+$/u.test(length) && Number(length) <= 16 * 1024 * 1024),
    'probe response exceeds budget',
  );
  const chunks = [];
  let bytes = 0;
  if (response.body) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.length;
        insist(bytes <= 16 * 1024 * 1024, 'probe response exceeds budget');
        chunks.push(Buffer.from(chunk.value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  return { status: response.status, headers: response.headers, bytes: Buffer.concat(chunks) };
}

function probeDigest(check, bytes, now) {
  if (check.id === 'private-owner') return digest(bytes);
  const body = JSON.parse(bytes.toString('utf8'));
  if (check.id.endsWith('-session')) {
    insist(
      typeof body.id === 'string' &&
        body.status === 'ACTIVE' &&
        Array.isArray(body.roles) &&
        body.roles.includes(check.actor === 'seeker' ? 'customer' : check.actor),
      'authenticated probe returned the wrong role/account state',
    );
  } else {
    insist(
      body.exception?.id === check.path.split('/').at(-1) &&
        body.provenance?.source === 'AUTHORITATIVE_PERSISTENCE' &&
        body.provenance.cache === 'NO_STORE',
      'financial probe lacks authoritative case provenance',
    );
    insist(
      Math.abs(timestamp(body.provenance.readAt) - now) <= 60000,
      'financial observation is stale or future',
    );
    // R33 deliberately emits a new readAt for every request. Strip exactly
    // this validated volatile field; no manifest-defined omission is allowed.
    delete body.provenance.readAt;
  }
  return digest(body);
}
async function usefulService(
  set,
  sessions,
  {
    request = fetch,
    clock = () => performance.now(),
    wallNow = Date.now,
    pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {},
) {
  const get = (kind, route, headers) =>
    boundedGet(set.target.ports[kind], route, { headers, request });
  const deadline = clock() + set.target.startupTimeoutMs;
  let ready;
  // Only readiness observations repeat. No application start, SQL mutation,
  // probe action or failed phase is retried.
  do {
    try {
      const result = await get('api', '/health/ready');
      const body = JSON.parse(result.bytes.toString('utf8'));
      ready =
        result.status === 200 &&
        body.ready === true &&
        Array.isArray(body.dependencies) &&
        ['postgres', 'redis'].every((name) =>
          body.dependencies.some((dep) => dep.name === name && dep.status === 'up'),
        ) &&
        body.dependencies.every((dep) => dep.status === 'up');
    } catch {
      ready = false;
    }
    if (!ready && clock() < deadline) await pause(500);
  } while (!ready && clock() < deadline);
  insist(ready, 'API did not reach useful readiness within approved observation budget');
  const live = await get('api', '/health/live');
  const liveBody = JSON.parse(live.bytes.toString('utf8'));
  insist(
    live.status === 200 &&
      liveBody.status === 'ok' &&
      liveBody.sourceSha === set.rollback.sourceSha,
    'served API source mismatch',
  );
  const buildResponse = await get('web', '/build-info.json');
  const build = JSON.parse(buildResponse.bytes.toString('utf8'));
  const derived = verifyWebBuildInfo(build);
  insist(
    buildResponse.status === 200 &&
      build.sourceSha === set.rollback.sourceSha &&
      build.apiUrl === set.rollback.web.apiOrigin &&
      build.onboardingV2 === set.rollback.web.onboardingV2 &&
      build.stripeSandbox === set.rollback.web.stripeSandbox &&
      derived.fingerprint === set.rollback.web.configFingerprint,
    'served web source/configuration mismatch',
  );
  insist(
    Object.values(sessions).every((cookie) =>
      cookie.startsWith(`${derived.config.authCookiePrefix}_at=`),
    ),
    'served web and API cookie namespaces differ',
  );
  const document = await get('web', '/');
  insist(
    document.status === 200 &&
      document.headers.get('content-security-policy') === DOCUMENT_HEADER_CSP &&
      documentCsp(document.bytes.toString('utf8')) === derived.policy,
    'served web document policy mismatch',
  );
  const results = [];
  const sessionUsers = new Set();
  for (const check of set.checks) {
    const headers = {
      Origin: set.rollback.web.webOrigin,
      'X-Client-Kind': 'web',
      ...(check.actor === 'anonymous' ? {} : { Cookie: sessions[check.actor] }),
    };
    const result = await get('api', check.path, headers);
    insist(
      result.status === check.status &&
        (check.sha256 === null || probeDigest(check, result.bytes, wallNow()) === check.sha256),
      `useful-service check ${check.id} failed`,
    );
    if (check.id.endsWith('-session')) {
      const userId = JSON.parse(result.bytes.toString('utf8')).id;
      insist(!sessionUsers.has(userId), 'role probes must use three independent restored accounts');
      sessionUsers.add(userId);
    }
    if (check.id === 'private-owner')
      insist(
        result.headers.get('cache-control')?.includes('no-store') &&
          result.headers.get('x-content-type-options') === 'nosniff',
        'private evidence privacy headers missing',
      );
    results.push({ id: check.id, status: 'PASS', responseSha256: digest(result.bytes) });
  }
  return {
    mandatoryChecks: results,
    apiSourceSha: liveBody.sourceSha,
    webSourceSha: build.sourceSha,
    webDocumentSha256: digest(document.bytes),
    browserAcceptance: false,
  };
}

async function rehearse(set, options) {
  const now = options.now || Date.now;
  validateRecoverySet(set, { now: now() });
  verifyAuthorization(
    set,
    options.authorization,
    options.publicKeyBytes,
    options.trustedKeySha256,
    { now: now() },
  );
  insist(
    options.approval === `${set.id}@${digest(set)}`,
    'explicit set@digest application rehearsal approval required',
  );
  verifyArtifacts(set, options.artifactDirectory);
  const runtime = inspectRuntime(set, options.runtimeFile);
  const sessions = inspectProbeSessions(options.sessionsFile, runtime.values.AUTH_COOKIE_PREFIX);
  const docker = dockerFor(set, options.run || execute);
  insist(typeof options.lockDirectory === 'string', 'explicit private lock directory required');
  const lockDirectory = path.resolve(options.lockDirectory);
  insist(fs.realpathSync(lockDirectory) === lockDirectory, 'lock directory must not be symlinked');
  const lockRoot = fs.statSync(lockDirectory);
  insist(
    lockRoot.isDirectory() &&
      (process.platform === 'win32' ||
        ((lockRoot.mode & 0o077) === 0 && lockRoot.uid === process.getuid())),
    'lock directory must be private and operator-owned',
  );
  const lockPath = path.join(lockDirectory, `${set.target.projectName}.r36.lock`);
  let descriptor;
  try {
    descriptor = fs.openSync(lockPath, 'wx', 0o600);
  } catch {
    throw new Error('recovery: target lock unavailable; investigate prior attempt before retrying');
  }
  const lockIdentity = fs.fstatSync(descriptor);
  fs.writeFileSync(
    descriptor,
    canonical({
      recoverySetSha256: digest(set),
      targetSha256: digest(set.target),
      nonce: options.authorization.payload.nonce,
      pid: process.pid,
    }),
  );
  fs.fsyncSync(descriptor);
  const phases = [];
  const containers = [];
  let temporary;
  let succeeded = false;
  let currentPhase = 'isolation';
  function phase(name, action) {
    currentPhase = name;
    const value = action();
    phases.push(name);
    return value;
  }
  try {
    phase('approval-nonce', () => {
      const noncePath = path.join(lockDirectory, `r36-${options.authorization.payload.nonce}.used`);
      const nonce = fs.openSync(noncePath, 'wx', 0o600);
      try {
        fs.writeFileSync(
          nonce,
          canonical({ recoverySetSha256: digest(set), targetSha256: digest(set.target) }),
        );
        fs.fsyncSync(nonce);
      } finally {
        fs.closeSync(nonce);
      }
    });
    phase('isolation', () => inspectIsolation(set, docker));
    phase('immutable-images', () => verifyImages(set, docker));
    const before = phase('forward-schema-before', () => observeSchema(set, docker));
    phase('actual-reconciliation-cases', () => observeProbeCases(set, docker));
    // Authorizations may expire during a large artifact read or observation.
    verifyAuthorization(
      set,
      options.authorization,
      options.publicKeyBytes,
      options.trustedKeySha256,
      { now: now() },
    );
    phase('unused-container-names', () => {
      const names = docker('container', 'ls', '--all', '--format', '{{.Names}}').split('\n');
      insist(
        ['api', 'web'].every((kind) => !names.includes(`${set.target.projectName}-${kind}`)),
        'rehearsal containers already exist; no replacement/retry is permitted',
      );
    });
    phase('provenance-guard-transaction', () => {
      verifyAuthorization(
        set,
        options.authorization,
        options.publicKeyBytes,
        options.trustedKeySha256,
        { now: now() },
      );
      const result = parseOutput(sql(docker, set, provenanceSql(randomUUID().replaceAll('-', ''))));
      insist(
        result.provenance === 'PASS' && result.transaction === 'ROLLED_BACK',
        'forward schema provenance behavior failed',
      );
    });
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-r36-env-'));
    const environmentFile = path.join(temporary, 'api.env');
    fs.writeFileSync(environmentFile, runtime.bytes, { flag: 'wx', mode: 0o600 });
    for (const kind of ['api', 'web']) {
      verifyAuthorization(
        set,
        options.authorization,
        options.publicKeyBytes,
        options.trustedKeySha256,
        { now: now() },
      );
      const id = phase(`start-${kind}`, () =>
        docker(...applicationArgs(set, kind, environmentFile)),
      );
      insist(HEX.test(id), 'application start returned an invalid container identity');
      containers.push(id);
    }
    phase('isolation-after-start', () => inspectIsolation(set, docker, containers));
    phase('application-isolation', () =>
      inspectApplications(set, docker, containers, runtime.values),
    );
    currentPhase = 'useful-service';
    const probes = await usefulService(set, sessions, {
      request: options.request,
      clock: options.clock,
      wallNow: now,
      pause: options.pause,
    });
    phases.push('useful-service');
    const after = phase('forward-schema-after', () => observeSchema(set, docker));
    insist(canonical(before) === canonical(after), 'schema lineage changed during rehearsal');
    phase('isolation-after-probes', () => inspectIsolation(set, docker, containers));
    phase('stop-rehearsal-applications', () => docker('stop', '--time', '20', ...containers));
    succeeded = true;
    return {
      status: 'REHEARSAL_PASSED_NOT_RELEASE_ACCEPTED',
      recoverySetSha256: digest(set),
      targetSha256: digest(set.target),
      rollbackSourceSha: set.rollback.sourceSha,
      forwardSchema: after,
      phases,
      probes,
      containersRetained: containers,
      migratorInvocations: 0,
      databaseRestorePerformed: false,
      hostedAcceptance: false,
      releaseAcceptance: false,
    };
  } catch {
    const error = new Error(
      `recovery: ${currentPhase} failed; isolated resources and lock retained; no retry, migration, reset or fallback performed`,
    );
    error.report = {
      status: 'REHEARSAL_FAILED',
      failedPhase: currentPhase,
      recoverySetSha256: digest(set),
      phases,
      containersRetained: containers,
      lockRetained: true,
      hostedAcceptance: false,
      releaseAcceptance: false,
    };
    throw error;
  } finally {
    fs.closeSync(descriptor);
    // Only the tool's private temporary credential snapshot is removed. No
    // application, restored/source data, network or container is deleted.
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
    if (succeeded) {
      const current = fs.lstatSync(lockPath);
      if (current.ino === lockIdentity.ino && current.dev === lockIdentity.dev)
        fs.unlinkSync(lockPath);
    }
  }
}

async function main(args = process.argv.slice(2)) {
  if (args[0] === '--check') {
    insist(args.length === 3, 'usage: rehearse-rollback.cjs --check set.json artifact-directory');
    const set = validateRecoverySet(readJson(args[1]));
    verifyArtifacts(set, args[2]);
    return {
      status: 'NOT_REHEARSED',
      recoverySetSha256: digest(set),
      willRunMigrator: false,
      willRestoreDatabase: false,
      hostedAcceptance: false,
      releaseAcceptance: false,
    };
  }
  insist(
    args.length === 17 &&
      args[0] === '--apply' &&
      args[2] === '--artifacts' &&
      args[4] === '--authorization' &&
      args[6] === '--trusted-key' &&
      args[8] === '--trusted-key-sha256' &&
      args[10] === '--runtime' &&
      args[12] === '--sessions' &&
      args[14] === '--lock-directory' &&
      args[16].includes('@'),
    'usage: rehearse-rollback.cjs --apply set.json --artifacts directory --authorization approval.json --trusted-key key.pem --trusted-key-sha256 sha256 --runtime private.env --sessions private.json --lock-directory directory set@sha256',
  );
  // Source preparation and disposable guard CI remain possible while G3 is
  // blocked. Actual operational Wave 4 execution must satisfy the canonical
  // readiness authority as well as the independently signed target approval.
  // There is deliberately no command-line or environment bypass for this gate.
  const gate = spawnSync(
    process.execPath,
    [path.join(ROOT, '.github/scripts/g3-record.mjs'), '--ready', 'R36'],
    { cwd: ROOT, encoding: 'utf8', timeout: 10000, maxBuffer: 65536 },
  );
  insist(
    gate.status === 0 && !gate.error,
    'canonical G3/R36 readiness is blocked; actual rehearsal did not start',
  );
  const set = validateRecoverySet(readJson(args[1]));
  return rehearse(set, {
    artifactDirectory: args[3],
    authorization: readJson(args[5]),
    publicKeyBytes: readVerifiedFile(args[7], { limit: 16384 }).bytes,
    trustedKeySha256: args[9],
    runtimeFile: args[11],
    sessionsFile: args[13],
    lockDirectory: args[15],
    approval: args[16],
  });
}
if (require.main === module) {
  main()
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(
        error.message.startsWith('recovery:')
          ? error.message
          : 'recovery: rehearsal refused; private inputs withheld',
      );
      if (error.report) console.error(JSON.stringify(error.report, null, 2));
      process.exitCode = 1;
    });
}
module.exports = {
  FORCED_ENV,
  SCHEMA_SQL,
  provenanceSql,
  execute,
  dockerFor,
  inspectIsolation,
  verifyImages,
  inspectRuntime,
  inspectProbeSessions,
  observeSchema,
  sql,
  observeProbeCases,
  applicationArgs,
  inspectApplications,
  boundedGet,
  probeDigest,
  usefulService,
  rehearse,
  main,
};
