'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { withLocalGateway, smoke } = require('./clamav-local.cjs');

function scenario(
  t,
  {
    endpoint = 'unix:///var/run/docker.sock',
    binding = '127.0.0.1:50001',
    host = '127.0.0.1',
  } = {},
) {
  const home = mkdtempSync(join(tmpdir(), 'hsm-scan test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls = [];
  function invoke(args, variables) {
    calls.push({ args, variables });
    if (args[0] === 'context') return endpoint;
    if (args.includes('config'))
      return JSON.stringify({
        services: {
          gateway: { ports: [{ host_ip: host }] },
          clamav: {},
        },
      });
    if (args.includes('port')) return binding;
  }
  return { home, invoke, calls };
}

test('creates a temporary local stack, binds API settings to its port, removes only owned resources', async (t) => {
  const local = scenario(t);
  let keys;
  await withLocalGateway(async (settings) => {
    keys = dirname(settings.CLAMAV_TLS_DIR);
    assert.ok(existsSync(keys));
    assert.deepEqual(settings, {
      NODE_ENV: 'development',
      APP_ENV: 'dev',
      STORAGE_DRIVER: 'b2',
      CLAMAV_HOST: 'scan.hsm.test',
      CLAMAV_PORT: '50001',
      CLAMAV_TLS_DIR: join(keys, 'client'),
      CLAMAV_TIMEOUT_MS: '60000',
    });
  }, local);
  assert.equal(existsSync(keys), false);
  const [, issuer, config, up, port, down] = local.calls;
  assert.ok(issuer.args.includes('none') && issuer.args.includes('--tmpfs'));
  assert.ok(issuer.args.includes(keys + ':/out'));
  assert.match(config.args[2], /^hsm-scan-[\da-f-]{36}$/u);
  for (const command of [config, up, port, down]) {
    assert.equal(command.args[2], config.args[2]);
    assert.ok(command.args.includes('compose.local.yaml'));
    assert.equal(command.variables.SCANNER_TLS_DIR, join(keys, 'server'));
  }
  assert.ok(up.args.includes('--wait'));
  assert.ok(down.args.includes('down'));
});

test('refuses remote Docker, a public binding or untrusted port before the API can start', async (t) => {
  const launch = () => assert.fail('API was started');
  const remote = scenario(t, { endpoint: 'ssh://other-machine' });
  await assert.rejects(withLocalGateway(launch, remote), /local-docker-required/u);
  assert.equal(remote.calls.length, 1);
  const exposed = scenario(t, { host: '0.0.0.0' });
  await assert.rejects(withLocalGateway(launch, exposed), /binding-invalid/u);
  assert.equal(
    exposed.calls.some(({ args }) => args.includes('up')),
    false,
  );
  for (const binding of ['0.0.0.0:41', '127.0.0.1:65536', '127.0.0.1:20\n:::20']) {
    const local = scenario(t, { binding });
    await assert.rejects(withLocalGateway(launch, local), /binding-invalid/u);
    assert.ok(local.calls.at(-1).args.includes('down'));
  }
});

test('cleanup also runs on a failed readiness check', async (t) => {
  const local = scenario(t, { endpoint: 'npipe:////./pipe/dockerDesktopLinuxEngine' });
  let keys;
  await assert.rejects(
    withLocalGateway(async (settings) => {
      keys = dirname(settings.CLAMAV_TLS_DIR);
      throw new Error('not ready');
    }, local),
    /not ready/u,
  );
  assert.ok(local.calls.at(-1).args.includes('down'));
  assert.equal(existsSync(keys), false);
});

test('positive and negative controls are both required', async () => {
  const settings = { CLAMAV_PORT: '3000' };
  const signature = 'synthetic detection marker';
  class Fixture {
    async ping() {
      return 'PONG\0';
    }
    async scan({ bytes }) {
      return { state: bytes.toString() === signature ? 'INFECTED' : 'CLEAN' };
    }
  }
  class AlwaysClean extends Fixture {
    async scan() {
      return { state: 'CLEAN' };
    }
  }
  class Failing extends Fixture {
    async scan() {
      return { state: 'FAILED' };
    }
  }
  await smoke(settings, Fixture, signature);
  await assert.rejects(smoke(settings, AlwaysClean, signature), /detection-failed/u);
  await assert.rejects(smoke(settings, Failing, signature), /scanner-unavailable/u);
});
