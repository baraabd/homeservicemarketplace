// Run each scenario separately on Linux with the built API, a fresh migrated
// PostgreSQL database named hsm_load_market* (no seed), and disposable Redis.
// DATABASE_URL=postgresql://...@127.0.0.1:.../hsm_load_market REDIS_PORT=... \
//   node scripts/perf/market-load.mjs [jobs|writes|fanout|burst|limited|clock]
// Repeat writes and clock with database timezone UTC and Europe/Vienna.
// The API keeps its real rate limits. Each synthetic account binds its own
// loopback address, except for the explicit shared-IP control.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { summarize } from './post-r18/lib/stats.mjs';

const scenario = process.argv[2];
const bids = ['burst', 'limited'].includes(scenario);
const fanout = scenario === 'fanout';
const clock = scenario === 'clock';
assert(
  bids || fanout || clock || ['jobs', 'writes'].includes(scenario),
  'Specify the load scenario.',
);
const require = createRequire(import.meta.url);
const { startLocalApi, assertLocalLoadTarget } = require('./local-api.cjs');
const target = {
  ...process.env,
  REDIS_HOST: process.env.REDIS_HOST ?? '127.0.0.1',
  JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
};
assertLocalLoadTarget(target);
const url = new URL(target.DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.match(url.pathname, /^\/hsm_load_market[a-z0-9_]*$/);
assert([...url.searchParams.keys()].every((k) => k === 'connection_limit'));
assert.match(target.REDIS_PORT, /^\d{1,5}$/);
url.searchParams.set('connection_limit', '12');

Object.assign(process.env, {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: url.href,
  REDIS_HOST: '127.0.0.1',
  JWT_ACCESS_SECRET: target.JWT_ACCESS_SECRET,
  VERIFICATION_ENFORCED: 'true',
  WORK_ACCESS_ENFORCED: 'true',
  REALTIME_SOCKET_IO: 'false',
  OUTBOX_WORKER_ENABLED: String(!bids && !clock),
});
const { prisma: db, initAccessReferences } = require('../../packages/database/dist');
const {
  SessionService,
} = require('../../apps/api/dist/modules/iam/authentication/services/session.service');
const local = '127.0.0.1';
const categoryId = 'jobs-local-plumbing';
const other = 'jobs-local-other';
const customer = (i) => 'jobs-c-' + i;
const provider = (i) => 'jobs-p-' + i;
const profile = (i) => 'jobs-profile-' + i;
const rows = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const customers = rows(bids ? 501 : 3600, customer);
const providers = rows(bids ? 201 : 3000, provider);
const sessions = new Map();
const report = { scenario, started: new Date().toISOString(), stages: {} };
const round = (ms) => Math.round(ms * 100) / 100;
const requests = '/v1/me/requests';
const feed = '/v1/provider/available-requests';
const bidRoute = '/v1/provider/bids';
const nat = '127.255.255.1';
let port;

async function parallel(n, concurrency, fn) {
  let index = 0;
  const result = [];
  await Promise.all(
    rows(Math.min(n, concurrency), async () => {
      while (index < n) {
        const i = index++;
        result[i] = await fn(i);
      }
    }),
  );
  return result;
}

async function seed(app) {
  const started = performance.now();
  const users = [...customers, ...providers];
  const admin = 'jobs-admin';
  const instant = bids || fanout ? providers.length : 1;
  const matching = bids || fanout ? providers.length : 2;
  const now = new Date(Date.now() - 1000);
  await db.user.createMany({
    data: [...users, admin].map((id) => ({
      id,
      email: id + '@example.invalid',
      firstName: 'اختبار',
      lastName: 'محلي',
      status: 'ACTIVE',
      emailVerifiedAt: now,
    })),
  });
  const role = (i) => (i < customers.length ? 'customer' : 'provider');
  await initAccessReferences(db, { apply: true });
  const roles = new Map((await db.role.findMany()).map((r) => [r.name, r.id]));
  await db.userRole.createMany({
    data: users.map((userId, i) => ({ userId, roleId: roles.get(role(i)) })),
  });
  await db.serviceCategory.createMany({
    data: [categoryId, other].map((id) => ({
      id,
      slug: id,
      labelEn: id,
      labelAr: id === categoryId ? 'سباكة' : 'كهرباء',
      icon: 'wrench',
      isLeaf: true,
      isActive: true,
    })),
  });
  const city = await db.city.create({
    data: {
      cityKey: 'aleppo',
      labelEn: 'Aleppo',
      labelAr: 'حلب',
      countryCode: 'SY',
      latitude: 36.2,
      longitude: 37.15,
    },
  });
  await db.providerProfile.createMany({
    data: providers.map((userId, i) => ({
      id: profile(i),
      userId,
      displayName: 'مهني اختبار',
      initials: 'مت',
      status: 'ACTIVE',
      standingState: 'GOOD',
      onboardingState: 'ACCEPTED',
      verificationState: 'VERIFIED',
      availability: 'ONLINE',
      serviceAreaCountryCode: 'SY',
      serviceAreaCountry: 'Syria',
      serviceAreaCity: 'Aleppo',
      serviceAreaCityKey: 'aleppo',
      serviceAreaCityId: city.id,
      serviceAreaLat: 36.2,
      serviceAreaLng: 37.15,
      serviceAreaRadiusKm: 10,
    })),
  });
  await db.providerProfileServiceCategory.createMany({
    data: providers.map((_, i) => ({
      providerProfileId: profile(i),
      serviceCategoryId: i < matching ? categoryId : other,
    })),
  });
  await db.providerWorkAccessGrant.createMany({
    data: providers.map((_, i) => ({
      providerProfileId: profile(i),
      reason: 'Local load test',
      source: 'MANUAL_OVERRIDE',
      grantedAt: now,
      grantedByUserId: admin,
    })),
  });
  await db.annualPlanSimulation.createMany({
    data: rows(instant, (i) => ({
      providerProfileId: profile(i),
      version: 1,
      action: 'GRANT',
      planCode: 'pro_plus',
      changedByAdminId: admin,
      reason: 'Local load test',
      startsAt: now,
      endsAt: new Date(now.getTime() + 86400000),
    })),
  });
  const service = app.get(SessionService);
  await parallel(fanout ? 3 : users.length, 8, async (i) => {
    const userId = users[i];
    const ipAddress = '127.10.' + Math.floor(i / 250) + '.' + ((i % 250) + 1);
    const { access } = await service.createForLogin({
      userId,
      roles: [role(i)],
      requestId: null,
      device: { ipAddress, userAgent: 'market-load', clientKind: 'WEB' },
    });
    const csrf = randomUUID();
    sessions.set(userId, {
      ipAddress,
      headers: { cookie: 'hsm_at=' + access.token + '; hsm_csrf=' + csrf, 'X-CSRF-Token': csrf },
    });
  });
  report.seed = {
    customers: customers.length,
    providers: providers.length,
    matching,
    instant,
    sessions: sessions.size,
    elapsedMs: round(performance.now() - started),
  };
}

function send(userId, path, body, address) {
  const { ipAddress, headers } = sessions.get(userId);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: local,
        port,
        path,
        localAddress: address ?? ipAddress,
        agent: false,
        method: body ? 'POST' : 'GET',
        headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
        signal: AbortSignal.timeout(60000),
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(text) });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function stage(name, n, run, expected = 200, windowMs = 0) {
  // Timed stages are open-loop. A slow response never postpones the next launch.
  const start = performance.now();
  const elapsed = () => performance.now() - start;
  const statuses = {};
  const codes = {};
  const latency = [];
  let lastStartMs,
    inWindow = 0,
    peak = 0,
    inflight = 0;
  const results = await parallel(n, scenario === 'limited' ? 8 : n, async (i) => {
    const wait = (i * windowMs) / n - elapsed();
    if (wait > 0) await sleep(wait);
    const t = elapsed();
    lastStartMs = t;
    peak = Math.max(peak, ++inflight);
    const { status, data } = await run(i);
    inflight--;
    const end = elapsed();
    latency.push(end - t);
    if (status < 300 && end <= windowMs) inWindow++;
    statuses[status] = (statuses[status] ?? 0) + 1;
    if (data.error) codes[data.error.code] = (codes[data.error.code] ?? 0) + 1;
    return data;
  });
  if (windowMs > elapsed()) await sleep(windowMs - elapsed());
  report.stages[name] = {
    statuses,
    codes,
    peak,
    launchMs: round(lastStartMs),
    durationMs: round(elapsed()),
    latencyMs: summarize(latency),
    ...(windowMs ? { windowMs, inWindow } : {}),
  };
  console.error(name, JSON.stringify(report.stages[name]));
  assert.deepEqual(
    statuses,
    typeof expected === 'number' ? { [expected]: n } : expected,
    name + ' statuses: ' + JSON.stringify(statuses),
  );
  return results;
}

function job(i, targetProviderHandle) {
  return {
    categoryId,
    idempotencyKey: randomUUID(),
    scheduleType: 'ASAP',
    description: 'تسرب مياه في المطبخ',
    manualAddress: {
      city: 'Aleppo',
      country: 'SY',
      line1: 'Private test address',
      lat: 36.2 + (i % 100) * 0.0001,
      lng: 37.15 + Math.floor(i / 100) * 0.0001,
    },
    targetProviderHandle,
  };
}

async function verifyFeed(name, ids, limit, direct = false) {
  const pending = new Set(ids);
  const started = performance.now();
  const locations = new Set();
  const pages = [];
  let cursor;
  do {
    const query = new URLSearchParams();
    if (limit) query.set('limit', limit);
    if (cursor) query.set('cursor', cursor);
    const { status, data } = await send(provider(0), feed + '?' + query);
    assert.equal(status, 200);
    assert.equal(data.mapAccess.mapDelayMinutes, 0);
    for (const item of data.items) {
      assert(pending.delete(item.id), 'Unknown or duplicate request');
      assert.equal(Boolean(item.isDirectBooking), direct);
      assert(!('seekerUserId' in item || 'line1' in item.location || 'email' in item.seeker));
      assert(Number.isFinite(item.location.lat) && Number.isFinite(item.location.lng));
      locations.add(item.location.lat + ',' + item.location.lng);
    }
    cursor = data.nextCursor;
    pages.push(data.items.length);
    assert(pages.length <= Math.ceil(ids.length / (limit ?? 20)));
  } while (cursor);
  assert.equal(pending.size, 0);
  assert.equal(locations.size, ids.length);
  report.stages[name] = {
    pages,
    unique: ids.length,
    durationMs: round(performance.now() - started),
  };
}

async function checkJobs(jobs, acks, direct = false) {
  const stored = await db.serviceRequest.findMany({
    where: { targetProviderId: direct ? profile(0) : null },
    select: {
      id: true,
      idempotencyKey: true,
      seekerUserId: true,
      locationLat: true,
      locationLng: true,
    },
  });
  const byKey = new Map(stored.map((x) => [x.idempotencyKey, x]));
  assert.equal(stored.length, jobs.length);
  assert.equal(byKey.size, jobs.length);
  assert.equal(new Set(acks.map((x) => x.id)).size, jobs.length);
  for (const [i, input] of jobs.entries()) {
    const row = byKey.get(input.idempotencyKey);
    assert(row && row.id === acks[i].id && row.seekerUserId === customers[i % customers.length]);
    assert(Number.isFinite(row.locationLat) && Number.isFinite(row.locationLng));
    assert.equal(Boolean(acks[i].isDirectBooking), direct);
  }
  assert.equal(
    await db.serviceRequestEvent.count({
      where: {
        type: 'REQUEST_CREATED',
        request: { targetProviderId: direct ? profile(0) : null },
      },
    }),
    stored.length,
  );
  report.persisted = stored.length;
}

async function notices(start, n) {
  const expected = n * (fanout ? providers.length : 1);
  const samples = [];
  report.notices = { expected, samples };
  const since = () => round(performance.now() - start);
  let count = 0;
  while (count < expected) {
    count = await db.notification.count({ where: { type: 'REQUEST_AVAILABLE' } });
    const elapsed = since();
    samples.push({ elapsed, count });
    if (count >= expected || elapsed > (fanout ? 90000 : 120000)) break;
    await sleep(fanout ? 300 : 1000);
  }
  console.error('notices', JSON.stringify(samples));
  assert.equal(count, expected);
  // Count every persisted (request, recipient) pair once, including retries.
  const records = await db.$queryRaw`
    SELECT n."resourceId", n."userId", extract(epoch from (n."createdAt"-r."createdAt"))::float8*1000 AS "delay"
    FROM "Notification" n JOIN "ServiceRequest" r ON r.id=n."resourceId"
    WHERE n."type"='REQUEST_AVAILABLE'`;
  assert.equal(records.length, expected);
  const allowed = new Set(fanout ? providers : [provider(0)]);
  assert(records.every((x) => allowed.has(x.userId)));
  assert.equal(new Set(records.map((x) => x.resourceId + ':' + x.userId)).size, expected);
  report.notices.delayMs = summarize(records.map((x) => x.delay));
  report.notices.deliveryBatches = await db.outboxEvent.count({
    where: { eventType: 'request.available.batch', status: 'PROCESSED' },
  });
  report.notices.dead = await db.outboxEvent.count({ where: { status: 'DEAD' } });
  assert.equal(report.notices.dead, 0);
  if (!fanout) {
    report.notices.deferred = await db.outboxEvent.count({
      where: {
        status: 'PENDING',
        availableAt: { gt: new Date() },
        eventType: 'request.available.batch',
      },
    });
    assert.equal(report.notices.deferred, n);
  }
}

async function publish() {
  const n = fanout ? 3 : scenario === 'jobs' ? 500 : 4200;
  const jobs = rows(n, (i) => job(i));
  const start = performance.now();
  const acks = await stage(
    'publish',
    n,
    (i) => send(customers[i % customers.length], requests, jobs[i]),
    201,
    fanout ? 0 : 60000,
  );
  await notices(start, n);
  await checkJobs(jobs, acks);
  if (fanout) return;
  if (scenario === 'writes') {
    const [page] = await stage('afterWrites', 1, () => send(provider(0), feed));
    assert.equal(page.items.length, 20);
    return;
  }
  const ids = acks.map((x) => x.id);
  await verifyFeed('defaultFeed', ids);
  await verifyFeed('feed100', ids, 100);
  const replays = await stage('replay', 20, () => send(customer(0), requests, jobs[0]), 201);
  assert(replays.every((r) => r.id === ids[0]));
  assert.equal(await db.serviceRequest.count(), n);
  // Each group mixes 60 customer lists, 7 owned details and 3 provider reads.
  const mixed = await stage(
    'reads4200',
    4200,
    (i) => {
      const group = Math.floor(i / 70);
      const slot = i % 70;
      if (slot < 60) return send(customer(group * 60 + slot), requests);
      if (slot < 67) {
        const j = group * 7 + slot - 60;
        return send(customer(j), requests + '/' + ids[j]);
      }
      if (slot === 69) return send(provider(0), feed + '/' + ids[group]);
      return send(provider(slot - 67), feed);
    },
    200,
    60000,
  );
  for (let i = 0; i < 60; i++) {
    const block = mixed.slice(i * 70 + 60, (i + 1) * 70);
    assert(block.slice(0, 7).every((x, j) => x.id === ids[7 * i + j]));
    assert.equal(block[7].items.length, 20);
    assert.equal(block[8].items.length, 0);
    assert.equal(block[9].id, ids[i]);
  }
  // Each 11 reads cover 6 customers and 5 providers, once per account.
  const reads = await stage(
    'reads6600',
    6600,
    (i) =>
      i % 11 < 6
        ? send(customer(Math.floor(i / 11) * 6 + (i % 11)), requests)
        : send(provider(Math.floor(i / 11) * 5 + (i % 11) - 6), feed),
    200,
    60000,
  );
  assert(
    reads.every(
      (x, i) => Array.isArray(x.items) && (i % 11 < 6 || x.items.length === (i === 6 ? 20 : 0)),
    ),
  );
  await stage(
    'sharedNat',
    120,
    (i) => send(customer(i), requests, undefined, nat),
    { 200: 100, 429: 20 },
    3000,
  );
  await stage('afterPressure', 1, () => send(customer(0), requests));
  assert.equal(await db.notification.count({ where: { type: 'REQUEST_AVAILABLE' } }), n);
}

async function compete(handle) {
  const [publicJob] = await stage(
    'publicJob',
    1,
    () => send(customer(500), requests, job(500)),
    201,
  );
  const postBid = (i, requestId, user) =>
    send(user, bidRoute, {
      requestId,
      amountDecimal: String(300 - i) + '.00',
      currency: 'SYP',
      pricingType: 'FIXED',
    });
  const bidsFor = (id) => requests + '/' + id + '/bids';
  const accept = (actor, request, id) => send(actor, bidsFor(request) + '/' + id + '/accept', {});
  const submit = (i) => postBid(i, publicJob.id, provider(i + 1));
  const offers = await stage('submit', 200, submit, 201);
  const unique = new Set(offers.map((x) => x.bid.id));
  assert.equal(unique.size, 200);
  const stored = await db.bid.findMany({ where: { requestId: publicJob.id } });
  assert.equal(stored.length, 200);
  assert(stored.every((x) => unique.has(x.id) && x.status === 'PENDING'));
  assert.equal(new Set(stored.map((x) => x.providerId)).size, 200);
  assert.equal(
    await db.notification.count({ where: { userId: customer(500), type: 'BID_RECEIVED' } }),
    200,
  );
  assert.equal(
    await db.serviceRequestEvent.count({
      where: { requestId: publicJob.id, type: 'REQUEST_UPDATED' },
    }),
    200,
  );
  await stage('duplicate', 20, submit, 409);
  assert.equal(await db.bid.count(), 200);
  const list = (sort = 'recommended') =>
    send(customer(500), bidsFor(publicJob.id) + '?sort=' + sort);
  const [all] = await stage('allBids', 1, () => list());
  assert.deepEqual(new Set(all.items.map((x) => x.id)), unique);
  const [sorted] = await stage('lowestFirst', 1, () => list('price'));
  assert.equal(sorted.items.length, 200);
  assert(sorted.items.every((x, i, a) => i === 0 || x.amount >= a[i - 1].amount));
  const refresh = await stage('refresh', 12, () => list());
  assert(refresh.every((x) => x.items.length === 200));
  const race = await stage(
    'acceptRace',
    20,
    (i) => accept(customer(500), publicJob.id, offers[i].bid.id),
    { 200: 1, 409: 19 },
  );
  const winner = race.find((x) => x.booking);
  assert.equal(await db.booking.count(), 1);
  assert.equal((await db.booking.findFirstOrThrow()).bidId, winner.bid.id);
  assert.equal(await db.bid.count({ where: { status: 'REJECTED' } }), 199);
  const [after] = await stage('afterAccept', 1, () => list());
  assert.deepEqual(
    after.items.map((x) => x.id),
    [winner.bid.id],
  );

  const jobs = rows(500, (i) => job(i, handle));
  const invite = (i) => send(customer(i), requests, jobs[i]);
  const invites = await stage('invites', 500, invite, 201);
  const ids = invites.map((x) => x.id);
  await checkJobs(jobs, invites, true);
  const replay = await stage('inviteReplay', 20, invite, 201);
  assert(replay.every((r, i) => r.id === ids[i]));
  assert.equal(await db.serviceRequest.count(), 501);
  await verifyFeed('targetFeed', ids, 100, true);
  const details = await stage('targetDetail', 20, (i) => send(provider(0), feed + '/' + ids[i]));
  assert(details.every((x, i) => x.id === ids[i] && x.isDirectBooking));
  await stage('private', 20, (i) => send(provider(i + 1), feed + '/' + ids[i]), 404);
  const directBids = await stage('directOffers', 12, (i) => postBid(i, ids[i], provider(0)), 201);
  await stage('capacity', 12, (i) => accept(customer(i), ids[i], directBids[i].bid.id), {
    200: 4,
    409: 8,
  });
  const bookings = await db.booking.findMany({
    where: { providerId: profile(0) },
    include: { execution: true },
  });
  assert.equal(bookings.length, 4);
  assert(bookings.every((x) => x.execution));
  assert.equal(bookings.filter((x) => x.execution?.queued).length, 1);
  await stage('finalRead', 1, () => send(provider(0), feed));
  report.invariants = {
    bids: stored.length,
    publicWinners: 1,
    private: ids.length,
    active: 3,
    queued: 1,
  };
}

async function probeClock(app) {
  const {
    OutboxRepository,
  } = require('../../apps/api/dist/infrastructure/outbox/outbox.repository');
  const repository = app.get(OutboxRepository);
  for (const offset of [-15, 15]) {
    await repository.enqueue({
      aggregateType: 'Probe',
      aggregateId: String(offset),
      eventType: 'probe',
      payload: {},
      availableAt: new Date(Date.now() + offset * 60000),
    });
  }
  report.claimed = (await repository.claimBatch('probe', 10)).map((event) =>
    Number(event.aggregateId),
  );
  assert.deepEqual(report.claimed, [-15]);
}

let app;
try {
  assert.equal(await db.user.count(), 0, 'Use a new empty migrated local database.');
  assert.equal(await db.outboxEvent.count(), 0, 'Unexpected events in disposable database.');
  const [settings] =
    await db.$queryRaw`SELECT current_setting('TimeZone') as timezone, current_database() as name`;
  assert.equal('/' + settings.name, url.pathname);
  report.timezone = settings.timezone;
  app = await startLocalApi();
  port = app.getHttpServer().address().port;
  if (clock) await probeClock(app);
  else {
    await seed(app);
    if (bids)
      await compete(
        (await db.providerProfile.findUniqueOrThrow({ where: { id: profile(0) } })).directoryHandle,
      );
    else await publish();
  }
  report.passed = true;
} finally {
  report.completed = new Date().toISOString();
  console.log(JSON.stringify(report));
  if (app) await app.close();
  await db.$disconnect();
}
