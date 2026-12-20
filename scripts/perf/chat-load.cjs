'use strict';

// Run after migrating a fresh test database and starting the matching local APIs.
// CHAT_PORTS=4100,4101 node scripts/perf/chat-load.cjs --mode=smoke
// Sequence, burst and replies each need a new DB and seven API ports.
// Soak defaults to 660 connections and 500 conversations at 4 messages/second.
// Supply CHAT_PIDS in port order to include Linux RSS samples in the JSON lines.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const { assertLocalLoadTarget } = require('./local-api.cjs');
const { seed } = require('./chat-load-fixtures.cjs');
const { messages, connect, close, rotate, controls } = require('./chat-load-client.cjs');

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'smoke' },
    seconds: { type: 'string' },
    scale: { type: 'string' },
  },
});
const { mode } = values;
assert.ok(['smoke', 'sequence', 'burst', 'replies', 'soak'].includes(mode));
const smoke = mode === 'smoke',
  soak = mode === 'soak';
assert.ok(soak || (!values.seconds && !values.scale));
const scale = soak ? Number(values.scale ?? 10) : smoke ? 1 : 100;
const seconds = Number(values.seconds ?? 43200);
assert.ok(Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400);
assert.ok(Number.isInteger(scale) && scale >= 1 && scale <= 100);
const ports = (process.env.CHAT_PORTS ?? '').split(',').map(Number);
const pids = process.env.CHAT_PIDS?.split(',').map(Number) ?? [];
assert.ok(ports.every((p) => Number.isInteger(p) && p >= 1024 && p <= 65535));
assert.equal(new Set(ports).size, ports.length);
assert.ok(
  pids.every((p) => Number.isSafeInteger(p) && p > 0) &&
    (!pids.length || pids.length === ports.length),
);
assert.ok(ports.length * 1000 >= 66 * scale);
if (!smoke && !soak) assert.equal(ports.length, 7);
assertLocalLoadTarget();
const { prisma: db } = require('../../packages/database');

const now = () => performance.now();
const round = (x) => Math.round(x * 10) / 10;
const print = (event, data = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
const faults = new Map();
const fault = (reason) => faults.set(reason, (faults.get(reason) ?? 0) + 1);
const count = (rows, value) => {
  rows[value] = (rows[value] ?? 0) + 1;
};
const pending = new Map();
let actors = [],
  rooms = [],
  rotations = 0,
  restored = 0,
  peakApiMiB = 0,
  peakDriverMiB = 0,
  verified = 0;
function distribution(samples) {
  samples.sort((a, b) => a - b);
  if (!samples.length) return { n: 0 };
  const get = (q) => round(samples[Math.ceil(q * samples.length) - 1]);
  return { n: samples.length, p50: get(0.5), p95: get(0.95), p99: get(0.99), max: get(1) };
}
function snapshot(group = actors) {
  const rss = pids.map((pid) => {
    const status = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
    return round(Number(status.match(/VmRSS:\s+(\d+)/)[1]) / 1024);
  });
  const apiMiB = round(rss.reduce((a, b) => a + b, 0));
  const driverMiB = round(process.memoryUsage.rss() / 1048576);
  peakApiMiB = Math.max(peakApiMiB, apiMiB);
  peakDriverMiB = Math.max(peakDriverMiB, driverMiB);
  return {
    connections: group.filter((a) => a.socket?.connected).length,
    memberships: group.reduce((sum, a) => sum + a.joined, 0),
    rotations,
    restored,
    verified,
    driverMiB,
    peakDriverMiB,
    ...(pids.length ? { rss, apiMiB, peakApiMiB } : {}),
    faults: Object.fromEntries(faults),
  };
}
async function pool(items, n, fn) {
  let index = 0,
    failure;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      try {
        while (!failure && index < items.length) await fn(items[index++]);
      } catch (error) {
        failure ??= error;
      }
    }),
  );
  if (failure) throw failure;
}
function receive(actor, { conversationId, message }) {
  if (!actor.rooms.includes(conversationId)) return fault('foreign event');
  // An inbox hint contains no text and never counts as a receipt.
  if (!message) return;
  if (message.body === 'تأكيد موعد الزيارة') return;
  const op = pending.get(message.body);
  if (!op || op.room !== conversationId || message.senderRole !== op.role)
    return fault('mismatched or late receipt');
  const side = actor === op.recipient ? 'recipient' : actor === op.sender ? 'sender' : null;
  if (!side) return fault('unexpected recipient');
  if (side === 'recipient' && op.offline) return fault('Offline test received live event');
  if (op[side + 'Id']) return fault('duplicate receipt');
  op[side + 'Id'] = message.id;
  op[side + 'Ms'] = now() - op.start;
}
async function join(group, concurrency, label) {
  const limitProbe = label === 'limit';
  const times = [];
  const start = now();
  await pool(group, concurrency, async (a) => {
    const ms = await connect(a, receive, fault, { limitProbe, reconnect: label === 'rejoin' });
    if (ms !== false) times.push(ms);
  });
  print(label, {
    attempts: group.length,
    limitRejections: group.length - times.length,
    handshakeMs: distribution(times),
    durationMs: round(now() - start),
    ...snapshot(limitProbe ? group : actors),
  });
  assert.equal(times.length, limitProbe ? 1000 : group.length);
  if (!limitProbe) assert.ok(group.every((a) => a.joined === a.rooms.length));
}

function send(room, body, reply) {
  const sender = reply ? room.provider : room.customer;
  const recipient = reply ? room.customer : room.provider;
  const op = {
    room: room.id,
    body,
    sender,
    recipient,
    start: now(),
    role: reply ? 'PROVIDER' : 'SEEKER',
    key: randomUUID(),
  };
  pending.set(body, op);
  sender.last = recipient.last = op;
  op.done = messages(sender, room.id, { body, idempotencyKey: op.key })
    .then(({ status, data }) => {
      op.status = status;
      if (status === 201 && data.message?.body === body && data.message.senderRole === op.role)
        op.id = data.message.id;
      else op.error = data.error?.code ?? data.code ?? 'unexpected HTTP reply';
    })
    .catch((e) => {
      op.error = e.code ?? e.message;
    })
    .finally(() => {
      op.httpMs = now() - op.start;
    });
  return op;
}

async function verify(batch, label, start, launchMs) {
  await Promise.all(batch.map((op) => op.done));
  const doneMs = now() - start;
  const until = now() + 12500;
  if (!smoke && !soak) await sleep(12500);
  else
    while (
      batch.some((op) => op.id && ((!op.recipientId && !op.restoredMs) || !op.senderId)) &&
      now() < until
    )
      await sleep(20);
  const successful = batch.filter((op) => op.id);
  const rows = await db.message.findMany({
    where: { id: { in: successful.map((op) => op.id) } },
    select: {
      id: true,
      body: true,
      senderUserId: true,
      conversationId: true,
      idempotencyKey: true,
    },
  });
  const persisted = new Map(rows.map((row) => [row.id, row]));
  const status = {},
    errors = {},
    recipient = [],
    recovery = [],
    sender = [];
  let stored = 0;
  for (const op of batch) {
    pending.delete(op.body);
    count(status, op.status ?? 'network');
    if (op.error) count(errors, op.error);
    if (!op.id) continue;
    const row = persisted.get(op.id);
    if (
      row?.body === op.body &&
      row.senderUserId === op.sender.id &&
      row.conversationId === op.room &&
      row.idempotencyKey === op.key
    )
      stored++;
    if (op.offline && op.restoredMs) recovery.push(op.restoredMs);
    if (!op.offline && op.recipientId === op.id) recipient.push(op.recipientMs);
    if (op.senderId === op.id) sender.push(op.senderMs);
  }
  verified += stored;
  const result = {
    label,
    n: batch.length,
    launchMs: round(launchMs),
    doneMs: round(doneMs),
    status,
    errors,
    stored,
    distinctRows: rows.length,
    distinctRooms: new Set(rows.map((m) => m.conversationId)).size,
    httpMs: distribution(batch.map((op) => op.httpMs)),
    recipientMs: distribution(recipient),
    senderMs: distribution(sender),
    recoveryMs: distribution(recovery),
  };
  if (
    [stored, rows.length, recipient.length + recovery.length, sender.length].some(
      (n) => n !== batch.length,
    )
  )
    fault('incomplete ' + label);
  print('round', { ...result, ...snapshot() });
  return successful.filter((op) => !op.offline && op.recipientId !== op.id);
}

async function inHistory(op) {
  const { status, data } = await messages(op.recipient, op.room);
  if (status !== 200) return false;
  const matching = data.items.filter((m) => m.id === op.id);
  return (
    matching.length === 1 && matching[0].body === op.body && matching[0].senderRole === op.role
  );
}

async function runRound(label, durationMs, reply = false) {
  const start = now(),
    batch = [];
  for (const [i, room] of rooms.entries()) {
    if (durationMs) {
      const delay = start + (durationMs * i) / rooms.length - now();
      if (delay > 0) await sleep(delay);
    }
    batch.push(send(room, 'تأكيد موعد الصيانة ' + label + ' ' + i, reply));
  }
  const missed = await verify(batch, label, start, now() - start);
  if (missed.length) {
    let recovered = 0;
    await pool(missed, 16, async (op) => {
      if (await inHistory(op)) recovered++;
    });
    print('history', { missed: missed.length, recovered });
  }
}

// Deliberately lose one event every minute. A missing socket receipt is
// acceptable only for this client, and only after an exact REST read on
// the reauthenticated connection. Keep these out of the delivery percentiles.
async function restore(op) {
  await op.done;
  assert.ok(op.id, 'Write failed during planned disconnect');
  while (!op.senderId && now() - op.start < 12_500) await sleep(20);
  assert.equal(op.senderId, op.id, 'Sender receipt missing during planned disconnect');
  await connect(op.recipient, receive, fault, { reconnect: true });
  assert.ok(await inHistory(op), 'Missing or duplicate message in recovered history');
  op.restoredMs = now() - op.start;
  restored++;
}

function outstanding(op) {
  return op && (!op.id || !op.senderId || (!op.recipientId && !op.restoredMs));
}

async function runSoak(ttlSeconds) {
  // Spread the first renewal over 75% of the token lifetime. Rotate via the
  // public mobile endpoint, rejoin rooms, and keep sending on other pairs.
  assert.ok(Number.isInteger(ttlSeconds) && ttlSeconds >= 10);
  const interval = (ttlSeconds * 750) / actors.length;
  const start = now(),
    end = start + seconds * 1000;
  const active = new Set();
  function track(work) {
    const task = work.catch((e) => fault(e.message)).finally(() => active.delete(task));
    active.add(task);
  }
  let next = 0,
    roomIndex = 0,
    maxLagMs = 0;
  async function renew() {
    const actor = actors[next++ % actors.length];
    assert.ok(!actor.rotating, 'Overlapping refresh');
    actor.rotating = true;
    const op = actor.last;
    while (outstanding(op) && now() - op.start < 15_000) await sleep(20);
    assert.ok(!outstanding(op), 'Outstanding message blocked refresh');
    await rotate(actor, receive, fault);
    rotations++;
    actor.rotating = false;
  }
  let batch = [],
    batchStart = start;
  try {
    for (let i = 0; i < seconds * 4; i++) {
      const target = start + i * 250;
      while (start + (next + 1) * interval < target) {
        const due = start + (next + 1) * interval;
        if (due > now()) await sleep(due - now());
        track(renew());
      }
      if (target > now()) await sleep(target - now());
      if (faults.size) throw new Error('Soak failure ' + JSON.stringify(snapshot()));
      maxLagMs = Math.max(maxLagMs, now() - target);
      assert.ok(maxLagMs < 1000, 'Driver interrupted during soak at send ' + i);
      const offline = i % 240 === 120;
      const reply = Math.floor(i / rooms.length) % 2 === 1;
      let room;
      const limit = roomIndex + rooms.length;
      do {
        assert.ok(roomIndex < limit, 'No room available during refresh');
        room = rooms[roomIndex++ % rooms.length];
      } while (
        room.customer.rotating ||
        room.provider.rotating ||
        outstanding(room.customer.last) ||
        outstanding(room.provider.last)
      );
      if (offline) close(reply ? room.customer : room.provider);
      const op = send(room, 'موعد الزيارة ' + i, reply);
      if (offline) {
        op.offline = true;
        track(restore(op));
      }
      batch.push(op);
      if (batch.length === 240 || i === seconds * 4 - 1) {
        track(verify(batch, 'soak', batchStart, now() - batchStart));
        batch = [];
        batchStart = target + 250;
      }
    }
  } finally {
    await Promise.all(active);
  }
  while (end > now()) await sleep(end - now());
  print('soak-end', {
    seconds,
    elapsedMs: round(now() - start),
    maxLagMs: round(maxLagMs),
    ...snapshot(),
  });
  assert.equal(rotations, next, 'Incomplete refresh cycle');
  assert.equal(restored, Math.floor((seconds + 29) / 60), 'Incomplete recovery cycle');
  assert.equal(verified, seconds * 4);
}

async function main() {
  const initialMessage = mode === 'replies' || soak;
  print('setup', { mode, scale, ports, ...(soak ? { seconds } : {}) });
  const fixtures = await seed(db, { ports, scale, initialMessage });
  ({ actors, rooms } = fixtures);
  print('seeded', {
    users: actors.length,
    rooms: rooms.length,
    crossReplicaRooms: rooms.filter((r) => r.customer.port !== r.provider.port).length,
    ttlSeconds: fixtures.ttlSeconds,
  });
  if (mode === 'sequence') {
    const subset = actors.slice(0, 1100).map((a) => ({ ...a, port: ports[0] }));
    try {
      await join(subset, 28, 'limit');
    } finally {
      subset.forEach(close);
    }
    await sleep(2000);
  }
  await join(actors, smoke ? 10 : 84, 'ready');
  if (soak) await runSoak(fixtures.ttlSeconds);
  if (smoke || mode === 'sequence') {
    if (!smoke) await sleep(15000);
    await runRound('normal', smoke ? 500 : 60000);
    const group = actors.filter((_, i) => i % 10 === 0);
    group.forEach(close);
    await join(group, 66, 'rejoin');
    await runRound('reply', smoke ? 1000 : 30000, true);
    if (!smoke) await runRound('repeat', 60000);
    await runRound('burst', 0);
  }
  if (mode === 'replies') await runRound('stressReply', 30000, true);
  if (mode === 'burst') {
    await runRound('spike', 0);
    const offline = actors.filter((a) => !a.socket.connected);
    if (offline.length) await join(offline, 50, 'rejoin');
    await runRound('paced', 60000);
  }
  const end = snapshot();
  print('end', end);
  assert.equal(end.connections, actors.length);
  assert.equal(end.memberships, 2 * rooms.length);
  assert.equal(await db.message.count(), verified + (initialMessage ? rooms.length : 0));
  if (smoke) {
    const previous = { ...actors[0] };
    await rotate(actors[0], receive, fault);
    rotations++;
    assert.equal(
      (await messages(previous, rooms[0].id)).status,
      401,
      'Previous credentials survived refresh',
    );
  }
  const result = await controls(db, rooms);
  print('controls', result);
  assert.deepEqual(result, {
    replayed: 15,
    uniqueIds: 1,
    stored: 1,
    foreign: 404,
    subscription: { ok: false, code: 'FORBIDDEN' },
    closedCustomer: 403,
    closedProvider: 403,
  });
  assert.equal(await db.message.count(), verified + (initialMessage ? rooms.length : 0) + 1);
}
// The supervisor owns the API replicas. Losing its IPC channel invalidates
// the run. Do not leave a detached driver retrying a disappeared environment.
if (process.channel) {
  process.once('disconnect', () => process.exit(1));
  process.channel.unref();
}
const monitor = setInterval(() => {
  try {
    snapshot();
  } catch {
    fault('Missing API process');
  }
}, 1000);
main()
  .then(async () => {
    actors.forEach(close);
    if (mode === 'sequence') {
      await sleep(5000);
      print('cooldown5s', snapshot());
      await sleep(30000);
    }
    assert.equal(faults.size, 0, JSON.stringify(Object.fromEntries(faults)));
    print('pass', snapshot());
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
    // A failed HTTP stream or stuck DB client cannot keep the supervisor alive.
    setTimeout(() => process.exit(1), 5_000).unref();
  })
  .finally(async () => {
    clearInterval(monitor);
    actors.forEach(close);
    await db.$disconnect();
  });
