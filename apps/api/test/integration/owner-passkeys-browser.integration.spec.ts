import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { resolve } from 'node:path';
import { disputeHttpApp, type DisputeHttpApp } from '../support/dispute-http-app';

/**
 * WebAuthn requires a domain, not an IP literal. Serve a minimal page at an
 * ephemeral localhost origin and forward its same-origin API requests intact
 * to the isolated Nest HTTP listener. Do not expose a test OTP/expiry route.
 */
async function localOrigin() {
  let upstream: URL | undefined;
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<!doctype html><title>Passkey acceptance</title>');
    }
    if (!upstream || !req.url?.startsWith('/v1/')) return res.writeHead(404).end();
    const relay = request(
      upstream,
      { method: req.method, path: req.url, headers: req.headers },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      },
    );
    relay.on('error', () => res.destroy());
    req.pipe(relay);
  });
  await new Promise<void>((ready, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ready);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Loopback listener missing');
  return {
    origin: 'http://localhost:' + address.port,
    forward(url: string) {
      upstream = new URL(url);
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

const enabled = process.env.RUN_OWNER_PASSKEY_BROWSER === '1';

(enabled ? describe : describe.skip)('Owner step-up with real Chromium WebAuthn', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp | undefined;
  let page: Awaited<ReturnType<typeof localOrigin>> | undefined;
  let child: ChildProcess | undefined;
  const recruit = 'it-owner-key-' + randomUUID() + '@example.test';

  afterAll(async () => {
    if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill();
    page?.close();
    if (!h) return;
    try {
      const { db, users } = h.fixture;
      const where = { userId: users.reviewer };
      await db.ownerPasskeyChallenge.deleteMany({ where });
      await db.ownerPasskey.deleteMany({ where });
      await db.user.deleteMany({ where: { email: recruit } });
    } finally {
      await h.dispose();
    }
  });

  it('binds a one-time approval to the owner, session and exact decision after OTP', async () => {
    if (
      process.env.RUN_DB_INTEGRATION !== '1' ||
      ![process.env.DATABASE_URL, process.env.REDIS_URL].every(
        (url) => url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname),
      )
    )
      throw new Error('Owner browser acceptance requires isolated loopback PostgreSQL and Redis');
    page = await localOrigin();
    h = await disputeHttpApp({
      primaryAdmin: 'reviewer',
      isolateRateLimits: true,
      env: { FRONTEND_URL: page.origin },
    });
    page.forward(h.url);
    const { users, db } = h.fixture;
    const owner = users.reviewer + '@example.test';
    const secondary = users.independent + '@example.test';
    const web = resolve(__dirname, '../../../web');
    const browser = fork(resolve(web, 'e2e/support/owner-passkeys-browser.cjs'), [], {
      cwd: web,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    child = browser;
    const app = h;
    await new Promise<void>((done, reject) => {
      let completed = false;
      let failure = 'Browser did not finish';
      browser.once('error', reject);
      browser.once('exit', (code) => {
        if (code === 0 && completed) done();
        else reject(new Error(failure));
      });
      browser.on('message', async (msg: { kind: string; value: string }) => {
        if (msg.kind === 'done') {
          completed = true;
          return;
        }
        if (msg.kind === 'failure') {
          failure = msg.value;
          return;
        }
        try {
          if (msg.kind === 'otp' && [owner, secondary].includes(msg.value)) {
            browser.send({ reply: await app.otp(msg.value) });
          } else if (msg.kind === 'expire') {
            const result = await db.ownerPasskeyChallenge.updateMany({
              where: { id: msg.value, userId: users.reviewer },
              data: { expiresAt: new Date(0) },
            });
            if (result.count !== 1) throw new Error('No matching owner challenge');
            browser.send({ reply: true });
          } else throw new Error('Unexpected browser message');
        } catch {
          reject(new Error('Synthetic ' + msg.kind + ' fixture failed'));
        }
      });
      browser.send({ origin: page!.origin, owner, secondary, recruit });
    });

    const where = { userId: users.reviewer };
    expect(await db.staffAccount.count({ where: { user: { email: recruit } } })).toBe(1);
    expect(await db.ownerPasskey.count({ where })).toBe(1);
    expect(await db.ownerPasskeyChallenge.count({ where })).toBe(0);
    const audit = await db.auditEvent.findMany({ where, select: { type: true } });
    expect(audit.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        'OWNER_PASSKEY_REGISTERED',
        'OWNER_PASSKEY_DENIED',
        'OWNER_PASSKEY_VERIFIED',
        'OWNER_DECISION_AUTHORIZED',
        'OWNER_PASSKEY_REMOVED',
      ]),
    );
  });
});
