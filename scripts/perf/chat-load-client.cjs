'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { io } = require('socket.io-client');
const { setTimeout: sleep } = require('node:timers/promises');

// Bind each local synthetic client independently. Do not trust proxy headers,
// change application throttles, or retry failed writes in the measurements.
function request(actor, path, body, refresh = false) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: actor.port,
        localAddress: actor.address,
        agent: false,
        path,
        method: body ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json',
          'x-client-kind': 'mobile',
          ...(refresh
            ? { 'x-refresh-token': actor.refresh }
            : { Authorization: 'Bearer ' + actor.token }),
        },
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
          } catch {
            reject(new Error('Invalid response (' + res.statusCode + ')'));
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(60_000, () => req.destroy(new Error('HTTP timeout')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function messages(actor, id, body) {
  const prefix = actor.role === 'customer' ? 'me' : 'provider';
  return request(actor, '/v1/' + prefix + '/conversations/' + id + '/messages', body);
}

function subscribe(actor, conversationId) {
  return actor.socket.timeout(15_000).emitWithAck('subscribe:conversation', { conversationId });
}

function close(actor) {
  actor.socket?.disconnect();
  actor.joined = 0;
}

async function connect(actor, onMessage, onFault, { limitProbe = false, reconnect = false } = {}) {
  const socket = io('http://127.0.0.1:' + actor.port, {
    autoConnect: false,
    forceNew: true,
    reconnection: false,
    transports: ['websocket'],
    upgrade: false,
    localAddress: actor.address,
    auth: { token: actor.token, application: actor.role, reconnect },
  });
  actor.socket = socket;
  const started = performance.now();
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Missing connection acknowledgement')), 20_000);
    const finish = (value) => {
      clearTimeout(timer);
      resolve(value);
    };
    socket.once('connection.ack', finish);
    socket.once('error', (error) => finish({ code: error.code }));
    socket.once('connect_error', () => finish({ code: 'CONNECT_ERROR' }));
    socket.connect();
  });
  socket.off('error');
  if (limitProbe && result.code === 'REALTIME_CONNECTION_LIMIT') {
    close(actor);
    return false;
  }
  assert.equal(result.userId, actor.id, result.code ?? 'Invalid connection acknowledgement');
  assert.equal(result.recovery?.mode, 'rest');
  socket.on('error', (e) => onFault(e.code ?? 'socket error'));
  socket.on('disconnect', (reason) => {
    actor.joined = 0;
    if (reason !== 'io client disconnect') onFault(reason);
  });
  socket.on('realtime.event', (e) => {
    if (e.type === 'message.created') onMessage(actor, e.payload);
  });
  const handshakeMs = performance.now() - started;
  if (!limitProbe) {
    for (const id of actor.rooms) {
      const ack = await subscribe(actor, id);
      assert.ok(
        ack?.ok && ack.room === 'conversation:' + id,
        ack?.code ?? 'Invalid room acknowledgement',
      );
      actor.joined++;
    }
  }
  return handshakeMs;
}

async function rotate(actor, onMessage, onFault) {
  close(actor);
  const { status, data } = await request(actor, '/v1/auth/refresh', {}, true);
  assert.equal(status, 200, 'Refresh failed (' + status + ')');
  assert.equal(data.userId, actor.id);
  assert.ok(
    data.tokens?.accessToken &&
      data.tokens.refreshToken &&
      data.tokens.refreshToken !== actor.refresh,
  );
  actor.refresh = data.tokens.refreshToken;
  actor.token = data.tokens.accessToken;
  await connect(actor, onMessage, onFault, { reconnect: true });
}

async function controls(db, rooms) {
  const { id, bookingId, customer, provider } = rooms[0];
  const outsider = rooms[1].customer;
  const data = { body: 'تأكيد موعد الزيارة', idempotencyKey: 'control-send-' + id };
  const replay = await Promise.all(Array.from({ length: 15 }, () => messages(customer, id, data)));
  const ids = new Set(replay.map((x) => x.data.message?.id));
  const result = {
    replayed: replay.filter((x) => x.status === 201).length,
    uniqueIds: ids.size,
    stored: await db.message.count({
      where: { conversationId: id, idempotencyKey: data.idempotencyKey },
    }),
    foreign: (await messages(outsider, id, data)).status,
    subscription: await subscribe(outsider, id),
  };
  await db.booking.update({ where: { id: bookingId }, data: { status: 'COMPLETED' } });
  const closed = { body: 'اختبار إغلاق المحادثة', idempotencyKey: 'control-closed-' + id };
  result.closedCustomer = (await messages(customer, id, closed)).status;
  result.closedProvider = (await messages(provider, id, closed)).status;
  await sleep(250);
  return result;
}

module.exports = { messages, connect, close, rotate, controls };
