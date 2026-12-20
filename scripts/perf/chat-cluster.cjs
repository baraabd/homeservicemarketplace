'use strict';

const { fork } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { assertLocalLoadTarget } = require('./local-api.cjs');

const args = process.argv.slice(2);
const mode = args.find((arg) => arg.startsWith('--mode='))?.slice(7) ?? 'smoke';
const replicas = Number(
  process.env.CHAT_REPLICAS ?? (mode === 'smoke' ? 1 : mode === 'soak' ? 2 : 7),
);
const children = new Set();
let stopping = false;

async function closeAll() {
  stopping = true;
  const exits = Array.from(children, (child) => {
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    return exit;
  });
  await Promise.race([Promise.allSettled(exits), sleep(12000, null, { ref: false })]);
  if (children.size) {
    console.error('API shutdown timed out');
    process.exitCode = 1;
    for (const child of children) child.kill('SIGKILL');
  }
}

async function run() {
  assertLocalLoadTarget();
  if (!Number.isInteger(replicas) || replicas < 1 || replicas > 7)
    throw new Error('Expected 1 to 7 API processes');
  const env = {
    ...process.env,
    PORT: '0',
    APP_ENV: 'test',
    NODE_ENV: 'test',
    REALTIME_SOCKET_IO: 'true',
    OUTBOX_WORKER_ENABLED: 'false',
  };
  const started = Date.now();
  let stop;
  const failure = new Promise((_, reject) => {
    stop = (message) => reject(new Error(message));
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop(signal));
  function launch(file, params, config) {
    const child = fork(require.resolve(file), params, { env: config });
    children.add(child);
    child.once('error', (error) => stop(error.message));
    child.once('exit', (code, signal) => {
      children.delete(child);
      if (stopping && code !== 0) process.exitCode = 1;
      if (!stopping && (file === './local-api.cjs' || code !== 0))
        stop(file + ' stopped ' + (signal ?? code));
    });
    return child;
  }
  const ready = Promise.all(
    Array.from({ length: replicas }, async () => {
      const api = launch('./local-api.cjs', [], env);
      const [message] = await once(api, 'message');
      if (!message.ready || !message.port) throw new Error('API failed to bind');
      return message;
    }),
  );
  const servers = await Promise.race([
    ready,
    failure,
    sleep(90000, null, { ref: false }).then(() => {
      throw new Error('API startup timeout');
    }),
  ]);
  console.log(
    JSON.stringify({ mode, replicas, bootMs: Date.now() - started, node: process.version }),
  );
  const probe = launch('./chat-load.cjs', args, {
    ...env,
    CHAT_PORTS: servers.map((s) => s.port).join(','),
    CHAT_PIDS: servers.map((s) => s.pid).join(','),
  });
  await Promise.race([once(probe, 'exit'), failure]);
}

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeAll);
