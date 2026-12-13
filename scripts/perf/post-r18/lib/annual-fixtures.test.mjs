import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareMarketplace, seedProviderInbox } from './fixtures.mjs';
import { completeFinancialFixture } from './financials.mjs';

const admin = { jar: new Map([['session', 'fixture-admin']]) };
const provider = { jar: new Map([['session', 'fixture-provider']]) };
const seeker = { jar: new Map([['session', 'fixture-seeker']]) };
const annualDatabase = (enabled) => ({ query: async () => ({ rows: [{ enabled }] }) });
const response = (body, status = 200) => Response.json(body, { status });

test('older R27 schemas perform the same provider transitions without touching annual routes', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(new URL(url).pathname);
    return response({});
  });
  assert.equal(await prepareMarketplace(annualDatabase(false), admin, 6), null);
  await completeFinancialFixture(provider, 'fixture', seeker, false);
  assert.deepEqual(calls, [
    '/v1/me/provider/bookings/fixture/start',
    '/v1/me/provider/bookings/fixture/complete',
  ]);
});

test('the disposable annual workload uses versioned admin edits and restores every rule', async (t) => {
  const basic = {
    code: 'basic',
    version: 3,
    mapDelayMinutes: 15,
    maxConcurrentActiveJobs: 1,
    maxSpecialties: 1,
  };
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.headers.Cookie, 'session=fixture-admin');
    if (init.method === 'GET') return response({ plans: [basic] });
    assert.equal(new URL(url).pathname, '/v1/admin/annual-plans/basic');
    assert.equal(init.method, 'PUT');
    const { plan, reason } = JSON.parse(init.body);
    assert.ok(reason.length > 3);
    writes.push(plan);
    return response({ ...plan, version: plan.version + 1 });
  });
  const prepared = await prepareMarketplace(annualDatabase(true), admin, 6);
  await prepared.restore();
  assert.deepEqual(writes, [
    { ...basic, mapDelayMinutes: 0, maxConcurrentActiveJobs: 7 },
    { ...basic, version: 4 },
  ]);
});

test('an annual database with an unavailable catalog cannot fall back to a legacy fixture', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => response({}, 404));
  await assert.rejects(prepareMarketplace(annualDatabase(true), admin, 6), /annual catalog.*404/);
});

test('annual completion is confirmed by the owning seeker with no commission', async (t) => {
  const actors = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.method, 'POST');
    actors.push(init.headers.Cookie);
    if (url.endsWith('/start')) return response({});
    if (url.endsWith('/complete'))
      return response({ booking: { execution: { state: 'awaiting_customer_confirmation' } } });
    assert.equal(new URL(url).pathname, '/v1/me/bookings/fixture/confirm-cash');
    return response({
      id: 'fixture',
      status: 'COMPLETED',
      execution: { state: 'completed', commissionAmountSyp: 0 },
    });
  });
  await completeFinancialFixture(provider, 'fixture', seeker, true);
  assert.deepEqual(actors, [
    'session=fixture-provider',
    'session=fixture-provider',
    'session=fixture-seeker',
  ]);
});

const inboxOwner = { email: 'r27-provider-123-456@perf.local', profileId: 'fixture-provider' };

for (const annual of [false, true]) {
  test(`matches provider notification volumes while retaining real events (annual=${annual})`, async () => {
    const rows = [
      { type: 'BID_ACCEPTED', total: 6 },
      { type: 'BOOKING_CREATED', total: 6 },
    ];
    if (annual) rows.push({ type: 'BOOKING_COMPLETED', total: 6 });
    const db = {
      async query(sql, values) {
        assert.deepEqual(values.slice(0, 2), [inboxOwner.profileId, inboxOwner.email]);
        if (sql.startsWith('SELECT')) return { rows };
        assert.match(sql, /^INSERT INTO "Notification"/);
        assert.match(sql, /'SYSTEM'/);
        return { rowCount: values[2] };
      },
    };
    assert.deepEqual(
      await seedProviderInbox(db, inboxOwner, 6, annual),
      annual ? { native: 18, synthetic: 6 } : { native: 12, synthetic: 12 },
    );
  });
}

test('a missing real provider event fails the run before any synthetic write', async () => {
  const calls = [];
  const db = {
    async query(sql) {
      calls.push(sql);
      return { rows: [{ type: 'BID_ACCEPTED', total: 5 }] };
    },
  };
  await assert.rejects(seedProviderInbox(db, inboxOwner, 6, true), assert.AssertionError);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^SELECT/);
});
