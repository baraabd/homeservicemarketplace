'use strict';

const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const api = createRequire(resolve(__dirname, '../../apps/api/package.json'));

// Never run load fixtures against an ordinary development or hosted database.
function assertLocalLoadTarget(env = process.env) {
  const db = new URL(env.DATABASE_URL);
  if (
    !['postgres:', 'postgresql:'].includes(db.protocol) ||
    !['localhost', '127.0.0.1'].includes(db.hostname) ||
    !/^\/hsm_load_[a-z0-9_]+$/.test(db.pathname) ||
    [...db.searchParams.keys()].some(
      (key) => !['connection_limit', 'pool_timeout', 'schema'].includes(key),
    ) ||
    !['localhost', '127.0.0.1'].includes(env.REDIS_HOST) ||
    !/^\d{1,5}$/.test(env.REDIS_PORT ?? '') ||
    Number(env.REDIS_PORT) < 1 ||
    Number(env.REDIS_PORT) > 65535 ||
    !env.JWT_ACCESS_SECRET ||
    [env.NODE_ENV, env.APP_ENV].some((v) => v && v !== 'test')
  ) {
    throw new Error('Use an isolated hsm_load_* database, local Redis and test credentials only');
  }
}

// Reuse the production modules, versioning, validation, guards and clustered
// transport. Only the listener and external integrations are local to the test.
async function startLocalApi() {
  assertLocalLoadTarget();
  const port = Number(process.env.PORT ?? 0);
  if (!port) delete process.env.PORT;
  Object.assign(process.env, {
    NODE_ENV: 'test',
    APP_ENV: 'test',
    LOG_LEVEL: 'error',
    MAIL_DISPATCHER_ENABLED: 'false',
    SMTP_HOST: '',
    OTEL_TRACES_SAMPLER_RATIO: '0',
    VERIFICATION_EXPIRY_WORKER_ENABLED: 'false',
    EVIDENCE_SCAN_WORKER_ENABLED: 'false',
    PUBLIC_MEDIA_CLEANUP_WORKER_ENABLED: 'false',
    STORAGE_DRIVER: 'local',
    MONGODB_ENABLED: 'false',
    EVIDENCE_SCANNER_DRIVER: 'test',
    THROTTLE_REDIS_REQUIRED: 'true',
    REALTIME_ALLOW_SINGLE_INSTANCE: 'false',
    SPECIALTY_AI_ENABLED: 'false',
    REQUEST_INTAKE_AI_ENABLED: 'false',
    FRONTEND_URL: process.env.FRONTEND_URL || 'http://127.0.0.1:5173',
  });
  api('reflect-metadata');
  const { NestFactory } = api('@nestjs/core');
  const { ValidationPipe, VersioningType } = api('@nestjs/common');
  const { AppModule } = api('./dist/app.module');
  const { AppConfigService } = api('./dist/config/app-config.service');
  const { buildRequestBodyParser } = api('./dist/infrastructure/http/request-body');
  const { RealtimeSocketAdapter } = api('./dist/modules/realtime/realtime-socket.adapter');
  const app = await NestFactory.create(AppModule, {
    logger: ['error'],
    abortOnError: false,
    bodyParser: false,
  });
  try {
    app.set('trust proxy', false);
    app.use(api('cookie-parser')());
    app.use(buildRequestBodyParser());
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    const config = app.get(AppConfigService);
    if (config.get('REALTIME_SOCKET_IO')) {
      const adapter = new RealtimeSocketAdapter(app, config);
      await adapter.connectToRedis();
      app.useWebSocketAdapter(adapter);
    }
    await app.listen(port, '127.0.0.1');
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
module.exports = { startLocalApi, assertLocalLoadTarget };

// Cumulative, fixed-cardinality measurements. No identifiers or payloads.
async function reportGateway(app) {
  const { MetricsService } = api('./dist/infrastructure/telemetry/metrics.service');
  const registry = app.get(MetricsService).registry;
  const report = { event: 'gateway', pid: process.pid };
  for (const name of [
    'realtime_recheck_duration_seconds',
    'realtime_delivery_duration_seconds',
    'realtime_backpressure_total',
  ]) {
    const metric = registry.getSingleMetric(name);
    if (!metric) throw new Error('Missing load evidence: ' + name);
    const { values } = await metric.get();
    report[name] = Object.fromEntries(
      values.map((row) => [row.labels.le ?? row.labels.limit ?? row.metricName, row.value]),
    );
  }
  console.log(JSON.stringify(report));
}

if (require.main === module) {
  startLocalApi()
    .then((app) => {
      const ready = { ready: true, port: app.getHttpServer().address().port, pid: process.pid };
      if (process.send) process.send(ready);
      else console.log(JSON.stringify(ready));
      let closing = false;
      const close = async () => {
        if (closing) return;
        closing = true;
        try {
          if (process.env.REALTIME_SOCKET_IO === 'true') await reportGateway(app);
        } catch (error) {
          console.error(error);
          process.exitCode = 1;
        }
        try {
          await app.close();
        } catch (error) {
          console.error(error);
          process.exitCode = 1;
        }
        if (process.connected) process.disconnect();
      };
      process.once('SIGTERM', close);
      process.once('SIGINT', close);
      process.once('disconnect', close);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
