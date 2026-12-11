'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseEnv } = require('node:util');
const {
  fixture,
  NOW,
  hex,
  sessionBody,
  reconciliationBody,
} = require('./validate-recovery-set.test.cjs');
const { digest } = require('./validate-recovery-set.cjs');
const {
  FORCED_ENV,
  SCHEMA_SQL,
  provenanceSql,
  dockerFor,
  inspectRuntime,
  usefulService,
  rehearse,
  boundedGet,
  probeDigest,
} = require('./rehearse-rollback.cjs');
const { webBuildInfo, DOCUMENT_HEADER_CSP } = require('../security-app/web-build-identity.cjs');
const { buildWebCsp, injectWebCsp } = require('../security-app/web-csp.cjs');

function dockerFixture(f, { modify = () => {}, fail = () => false } = {}) {
  const calls = [];
  const apps = [];
  let observedCount = 0;
  const run = (all) => {
    calls.push(all);
    const args = all.slice(2);
    assert.deepEqual(
      all.slice(0, 2),
      args[0] === 'context'
        ? ['--context', f.set.target.dockerContext]
        : ['--host', 'unix:///var/run/docker.sock'],
    );
    if (fail(args)) throw new Error('fixture private Docker credential must not appear');
    let value;
    if (args[0] === 'context') value = 'unix:///var/run/docker.sock';
    else if (args[0] === 'info') value = f.set.target.daemonId;
    else if (args[0] === 'network')
      value = [
        {
          Id: f.set.target.networkId,
          Name: f.set.target.networkName,
          Internal: true,
          Driver: 'bridge',
          Scope: 'local',
          EnableIPv6: false,
          Containers: Object.fromEntries(
            [
              ...Object.values(f.set.target.containers).map((service) => service.id),
              ...apps.map((app) => app.Id),
            ].map((id) => [id, {}]),
          ),
        },
      ];
    else if (args[0] === 'volume') value = [{ Name: args[2], Driver: 'local', Options: {} }];
    else if (args[0] === 'image') {
      const kind = args[2] === f.set.rollback.images.api ? 'api' : 'web';
      value = [
        {
          RepoDigests: [args[2]],
          Config: {
            User: kind === 'api' ? 'app' : 'nginx',
            Volumes: null,
            Labels: {
              'org.opencontainers.image.revision': f.set.rollback.sourceSha,
              'io.hsm.web.api-url': f.set.rollback.web.apiOrigin,
              'io.hsm.web.config-fingerprint': f.set.rollback.web.configFingerprint,
              'io.hsm.web.onboarding-v2': 'true',
              'io.hsm.web.stripe-sandbox': 'false',
            },
          },
        },
      ];
    } else if (args[0] === 'container' && args[1] === 'ls') return '';
    else if (args[0] === 'container') {
      const service = Object.values(f.set.target.containers).find((item) => item.id === args[2]);
      value = service
        ? [
            {
              Id: service.id,
              Name: `/${service.name}`,
              State: { Running: true },
              NetworkSettings: {
                Networks: {
                  isolated: { NetworkID: f.set.target.networkId, Aliases: [service.name] },
                },
              },
              HostConfig: { Privileged: false, PortBindings: {}, CapAdd: [], Devices: [] },
              Mounts: [{ Type: 'volume', Name: f.set.target.volumeNames[0] }],
            },
          ]
        : [structuredClone(apps.find((app) => app.Id === args[2]))];
    } else if (args[0] === 'exec') {
      assert.equal(args.at(-2), '--command');
      assert.equal(args[args.indexOf('--dbname') + 1], f.set.target.database.name);
      if (args.at(-1) === SCHEMA_SQL) {
        value = structuredClone(f.observed);
        observedCount++;
      } else if (args.at(-1).includes("'legacy', EXISTS")) {
        value = { legacy: true, provenance: true };
      } else {
        assert.match(args.at(-1), /BEGIN;[\s\S]+ROLLBACK;/u);
        value = { provenance: 'PASS', transaction: 'ROLLED_BACK' };
      }
    } else if (args[0] === 'run') {
      const kind = args.includes(f.set.rollback.images.api) ? 'api' : 'web';
      const env =
        kind === 'api'
          ? parseEnv(fs.readFileSync(args[args.indexOf('--env-file') + 1], 'utf8'))
          : {};
      const app = {
        Id: hex(kind === 'api' ? 'a' : 'b'),
        Name: `/${f.set.target.projectName}-${kind}`,
        State: { Running: true },
        Config: {
          Image: f.set.rollback.images[kind],
          Entrypoint: [kind === 'api' ? 'node' : 'nginx'],
          Cmd: kind === 'api' ? ['dist/main.js'] : ['-g', 'daemon off;'],
          Env: Object.entries({ ...env, HSM_SOURCE_SHA: f.set.rollback.sourceSha }).map(
            ([key, val]) => `${key}=${val}`,
          ),
        },
        HostConfig: {
          Privileged: false,
          ReadonlyRootfs: true,
          RestartPolicy: { Name: 'no' },
          CapDrop: ['ALL'],
          SecurityOpt: ['no-new-privileges:true'],
          PortBindings: {
            [`${kind === 'api' ? 4000 : 8080}/tcp`]: [
              { HostIp: '127.0.0.1', HostPort: String(f.set.target.ports[kind]) },
            ],
          },
        },
        NetworkSettings: { Networks: { isolated: { NetworkID: f.set.target.networkId } } },
        Mounts: [],
      };
      apps.push(app);
      return app.Id;
    } else if (args[0] === 'stop') return args.slice(3).join('\n');
    else assert.fail(`unrecognized test Docker command ${args.slice(0, 2).join(' ')}`);
    modify(args, value, { observedCount, apps });
    return JSON.stringify(value);
  };
  return { run, calls, apps };
}
function requestFixture(f, change = () => {}) {
  const html = injectWebCsp(
    '<!doctype html><html><head><meta charset="UTF-8" /><title>Recovery fixture</title></head></html>',
    buildWebCsp(f.webEnvironment),
  );
  const requests = [];
  const request = async (url, options) => {
    requests.push({ url, options });
    const parsed = new URL(url);
    assert.equal(parsed.hostname, '127.0.0.1');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'GET');
    const cookie = options.headers?.Cookie || '';
    const actor =
      ['seeker', 'provider', 'admin'].find((name) => cookie.includes(`.${name}.`)) || 'anonymous';
    let status = 200;
    let body;
    const headers = {};
    switch (parsed.pathname) {
      case '/health/ready':
        body = JSON.stringify({
          ready: true,
          dependencies: ['postgres', 'redis'].map((name) => ({ name, status: 'up' })),
        });
        break;
      case '/health/live':
        body = JSON.stringify({ status: 'ok', sourceSha: f.set.rollback.sourceSha });
        break;
      case '/build-info.json':
        body = JSON.stringify(
          webBuildInfo({ sourceSha: f.set.rollback.sourceSha, env: f.webEnvironment, html }),
        );
        break;
      case '/':
        body = html;
        headers['content-security-policy'] = DOCUMENT_HEADER_CSP;
        break;
      case '/v1/auth/me':
        body = JSON.stringify(sessionBody(actor));
        break;
      default:
        if (parsed.pathname.includes('/verification/')) {
          status = { provider: 200, seeker: 404, anonymous: 401 }[actor];
          body = status === 200 ? 'private-document' : 'denied';
          headers['cache-control'] = 'no-store, private';
          headers['x-content-type-options'] = 'nosniff';
        } else {
          const record = reconciliationBody(
            parsed.pathname.endsWith('fixture-legacy') ? 'legacy' : 'provenance',
          );
          record.provenance.readAt = new Date(NOW).toISOString();
          body = JSON.stringify(record);
        }
    }
    const result = { status, body, headers };
    await change(parsed.pathname, result, options);
    return new Response(result.body, { status: result.status, headers: result.headers });
  };
  return { request, requests };
}

test('remote named pipes and Unix authorities cannot masquerade as local Docker', (t) => {
  const f = fixture(t);
  for (const endpoint of [
    'npipe:////remote/pipe/docker',
    'unix://remote/socket',
    'unix:///var/run/docker.sock\n',
  ]) {
    const calls = [];
    const docker = dockerFor(f.set, (args) => {
      calls.push(args);
      return JSON.stringify(endpoint);
    });
    assert.throws(() => docker('info', '--format', '{{json .ID}}'), /local daemon/u);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('inspect'));
  }
});

test('Docker context is resolved once and subsequent operations pin the local endpoint', (t) => {
  const f = fixture(t);
  const calls = [];
  const docker = dockerFor(f.set, (args) => {
    calls.push(args);
    return JSON.stringify(args.includes('context') ? 'unix:///var/run/docker.sock' : 'daemon');
  });
  docker('info', '--format', '{{json .ID}}');
  docker('container', 'ls', '--all');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].slice(0, 4), [
    '--context',
    f.set.target.dockerContext,
    'context',
    'inspect',
  ]);
  for (const args of calls.slice(1))
    assert.deepEqual(args.slice(0, 2), ['--host', 'unix:///var/run/docker.sock']);
});

test('seeker session acceptance uses the actual customer wire role', (t) => {
  const f = fixture(t);
  const check = f.set.checks.find((entry) => entry.id === 'seeker-session');
  const body = { id: 'fixture-seeker', status: 'ACTIVE', roles: ['customer'] };
  assert.equal(probeDigest(check, Buffer.from(JSON.stringify(body)), NOW), digest(body));
  body.roles = ['seeker'];
  assert.throws(() => probeDigest(check, Buffer.from(JSON.stringify(body)), NOW), /wrong role/u);
});

test('executable rehearsal preserves forward schema, tests useful service and never invokes old migrator or mounts data', async (t) => {
  const f = fixture(t);
  const docker = dockerFixture(f);
  const http = requestFixture(f);
  const result = await rehearse(f.set, { ...f.options(), run: docker.run, request: http.request });
  assert.equal(result.status, 'REHEARSAL_PASSED_NOT_RELEASE_ACCEPTED');
  assert.equal(result.releaseAcceptance, false);
  assert.equal(result.hostedAcceptance, false);
  assert.equal(result.probes.mandatoryChecks.length, 8);
  assert.equal(result.probes.browserAcceptance, false);
  assert.equal(result.migratorInvocations, 0);
  assert.equal(result.databaseRestorePerformed, false);
  assert.equal(fs.existsSync(path.join(f.dir, `${f.set.target.projectName}.r36.lock`)), false);
  assert.equal(docker.calls.filter((args) => args.includes('run')).length, 2);
  for (const args of docker.calls) {
    for (const forbidden of [
      f.set.rollback.images.migrator,
      'api-migrate',
      'compose',
      'rm',
      'down',
      '--volume',
      '--mount',
      '--privileged',
      '--restart=always',
      'dist/deploy.js',
    ])
      assert.equal(args.includes(forbidden), false);
    assert.equal(
      f.set.source.containerIds.some((id) => args.includes(id)),
      false,
    );
  }
  assert.ok(
    docker.calls
      .filter((args) => args.includes('run'))
      .every((args) => args.includes('--pull') && args.includes('never')),
  );
  const api = docker.apps.find((app) => app.Name.endsWith('-api'));
  for (const [key, value] of Object.entries(FORCED_ENV))
    assert.ok(api.Config.Env.includes(`${key}=${value}`));
});

test('all PostgreSQL observations and guard transactions run with an explicit clean environment', async (t) => {
  const f = fixture(t);
  const docker = dockerFixture(f);
  await rehearse(f.set, { ...f.options(), run: docker.run, request: requestFixture(f).request });
  const commands = docker.calls.filter((args) => args.includes('exec'));
  assert.ok(commands.length >= 3, 'schema, persisted cases and transaction checks must execute');
  for (const command of commands) {
    const containerIndex = command.indexOf(f.set.target.containers.postgres.id);
    assert.deepEqual(command.slice(containerIndex + 1, command.indexOf('psql') + 1), [
      '/usr/bin/env',
      '-i',
      'PATH=/usr/local/bin:/usr/bin:/bin',
      'PGHOST=/var/run/postgresql',
      'PGPORT=5432',
      'PGCONNECT_TIMEOUT=5',
      'PGCLIENTENCODING=UTF8',
      'psql',
    ]);
    assert.ok(command.includes('-X'));
    assert.ok(command.includes('-w'));
    assert.ok(command.includes('ON_ERROR_STOP=1'));
    assert.equal(command[command.indexOf('--username') + 1], 'postgres');
    assert.equal(command[command.indexOf('--dbname') + 1], f.set.target.database.name);
  }
  // Linux containers execute this same prefix. On POSIX also run the actual
  // env program against a harmless process probe, without Docker or a database.
  // The Windows lane asserts the Docker argv above; real PG16/18 CI exercises it.
  if (process.platform !== 'win32') {
    const command = commands[0];
    const entry = command.indexOf('/usr/bin/env');
    const result = spawnSync(
      command[entry],
      [
        ...command.slice(entry + 1, command.indexOf('psql')),
        process.execPath,
        '-e',
        'process.stdout.write(JSON.stringify(process.env))',
      ],
      {
        encoding: 'utf8',
        timeout: 5000,
        env: {
          ...process.env,
          PGHOST: 'unapproved.invalid',
          PGHOSTADDR: '203.0.113.1',
          PGPORT: '6543',
          PGSERVICE: 'unapproved',
          PGSERVICEFILE: '/not-approved/service.conf',
          PGSYSCONFDIR: '/not-approved',
          PGOPTIONS: '-c search_path=unapproved',
          PGPASSWORD: 'unit-only',
          PGPASSFILE: '/not-approved/pgpass',
          PGCONNECT_TIMEOUT: '99',
          PGCLIENTENCODING: 'LATIN1',
          PSQLRC: '/not-approved/psqlrc',
          HOME: '/not-approved',
          PATH: '/not-approved',
        },
      },
    );
    assert.equal(result.status, 0, 'clean environment probe must execute without inherited PATH');
    assert.deepEqual(JSON.parse(result.stdout), {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      PGHOST: '/var/run/postgresql',
      PGPORT: '5432',
      PGCONNECT_TIMEOUT: '5',
      PGCLIENTENCODING: 'UTF8',
    });
  }
});

for (const [label, change, phase] of [
  [
    'non-isolated network',
    (args, value) => {
      if (args[0] === 'network') value[0].Internal = false;
    },
    'isolation',
  ],
  [
    'remote daemon',
    (args, value) => {
      if (args[0] === 'network') value[0].Driver = 'overlay';
    },
    'isolation',
  ],
  [
    'unapproved peer',
    (args, value) => {
      if (args[0] === 'network') value[0].Containers[hex('f')] = {};
    },
    'isolation',
  ],
  [
    'source mount',
    (args, value) => {
      if (args[0] === 'container' && args[1] === 'inspect')
        value[0].Mounts = [{ Type: 'bind', Source: '/source-data' }];
    },
    'isolation',
  ],
  [
    'remote volume alias',
    (args, value) => {
      if (args[0] === 'volume') value[0].Options = { type: 'nfs', device: '/source' };
    },
    'isolation',
  ],
  [
    'wrong image revision',
    (args, value) => {
      if (args[0] === 'image')
        value[0].Config.Labels['org.opencontainers.image.revision'] = 'e'.repeat(40);
    },
    'immutable-images',
  ],
  [
    'root image user',
    (args, value) => {
      if (args[0] === 'image') value[0].Config.User = '0:app';
    },
    'immutable-images',
  ],
  [
    'wrong live database',
    (args, value) => {
      if (args.at(-1) === SCHEMA_SQL) value.systemIdentifier = '9999999999999999999';
    },
    'forward-schema-before',
  ],
  [
    'superuser application role',
    (args, value) => {
      if (args.at(-1) === SCHEMA_SQL) value.roles[0][1] = true;
    },
    'forward-schema-before',
  ],
  [
    'changed migration checksum',
    (args, value) => {
      if (args.at(-1) === SCHEMA_SQL) value.history[0].checksum = hex('0');
    },
    'forward-schema-before',
  ],
  [
    'mislabelled legacy/provenance fixture',
    (args, value) => {
      if (args.at(-1)?.includes("'legacy', EXISTS")) value.provenance = false;
    },
    'actual-reconciliation-cases',
  ],
])
  test(`blocks ${label} before any application start`, async (t) => {
    const f = fixture(t);
    const docker = dockerFixture(f, { modify: change });
    await assert.rejects(
      rehearse(f.set, { ...f.options(), run: docker.run }),
      new RegExp(`${phase} failed`, 'u'),
    );
    assert.equal(docker.apps.length, 0);
    assert.equal(fs.existsSync(path.join(f.dir, `${f.set.target.projectName}.r36.lock`)), true);
  });

test('expired or absent independent approval never reaches Docker', async (t) => {
  const f = fixture(t);
  let calls = 0;
  const run = () => {
    calls++;
  };
  await assert.rejects(rehearse(f.set, { ...f.options(), approval: 'yes', run }), /explicit/u);
  const options = f.options();
  options.now = () => NOW + 1800000;
  await assert.rejects(rehearse(f.set, { ...options, run }), /expired/u);
  assert.equal(calls, 0);
});

for (const [key, value] of [
  ['OUTBOX_WORKER_ENABLED', 'true'],
  ['MAIL_DISPATCHER_ENABLED', 'true'],
  ['NODE_OPTIONS', '--require=/source/inject.cjs'],
  ['OPENAI_API_KEY', 'real-provider-key'],
  ['SMTP_HOST', 'real.smtp.example.test'],
  ['S3_ENDPOINT', 'http://original-storage:9000'],
  [
    'DATABASE_URL',
    'postgresql://recovery_app:password@hsm-recovery-fixture-postgres/recovery_db?host=original-db',
  ],
])
  test(`rejects unsafe runtime ${key} even when signed configuration digest is updated`, (t) => {
    const f = fixture(t);
    fs.appendFileSync(f.runtimeFile, `${key}=${value}\n`);
    f.set.runtimeConfigSha256 = digest(fs.readFileSync(f.runtimeFile));
    assert.throws(() => inspectRuntime(f.set, f.runtimeFile), /recovery:/u);
  });

test('partial application failure retains state without cleanup, restart, fallback or secret leakage', async (t) => {
  const f = fixture(t);
  const docker = dockerFixture(f, {
    fail: (args) => args[0] === 'run' && args.includes(f.set.rollback.images.web),
  });
  await assert.rejects(rehearse(f.set, { ...f.options(), run: docker.run }), (error) => {
    assert.equal(error.report.failedPhase, 'start-web');
    assert.equal(error.report.containersRetained.length, 1);
    assert.equal(error.message.includes('private Docker credential'), false);
    return true;
  });
  assert.equal(docker.calls.filter((args) => args.includes('run')).length, 2);
  assert.equal(
    docker.calls.some((args) => args.includes('stop') || args.includes('rm')),
    false,
  );
});

test('forward schema changed by old executable blocks successful rehearsal', async (t) => {
  const f = fixture(t);
  const docker = dockerFixture(f, {
    modify: (args, value, context) => {
      if (args.at(-1) === SCHEMA_SQL && context.observedCount === 2)
        value.catalog.functions[0][2] = 'changed';
    },
  });
  await assert.rejects(
    rehearse(f.set, { ...f.options(), run: docker.run, request: requestFixture(f).request }),
    /forward-schema-after failed/u,
  );
  assert.equal(
    docker.calls.some((args) => args.includes('stop')),
    false,
  );
});

test('actual enabled worker configuration is refused before useful-service probes', async (t) => {
  const f = fixture(t);
  const docker = dockerFixture(f, {
    modify: (args, value) => {
      if (args[0] === 'container' && args[1] === 'inspect' && value[0].Name.endsWith('-api'))
        value[0].Config.Env = value[0].Config.Env.map((entry) =>
          entry === 'OUTBOX_WORKER_ENABLED=false' ? 'OUTBOX_WORKER_ENABLED=true' : entry,
        );
    },
  });
  await assert.rejects(
    rehearse(f.set, {
      ...f.options(),
      run: docker.run,
      request: () => assert.fail('unsafe worker reached HTTP probes'),
    }),
    /application-isolation failed/u,
  );
});

test('financial digest ignores only fresh readAt while preserving all financial content', (t) => {
  const f = fixture(t);
  const check = f.set.checks.find((entry) => entry.id === 'reconciliation-legacy');
  const body = reconciliationBody('legacy');
  body.provenance.readAt = new Date(NOW).toISOString();
  assert.equal(probeDigest(check, Buffer.from(JSON.stringify(body)), NOW), check.sha256);
  body.provenance.readAt = new Date(NOW + 1000).toISOString();
  assert.equal(probeDigest(check, Buffer.from(JSON.stringify(body)), NOW), check.sha256);
  body.exception.kind = 'MISSING_ACTIVATION';
  assert.notEqual(probeDigest(check, Buffer.from(JSON.stringify(body)), NOW), check.sha256);
  body.provenance.readAt = new Date(NOW - 60001).toISOString();
  assert.throws(
    () => probeDigest(check, Buffer.from(JSON.stringify(body)), NOW),
    /stale or future/u,
  );
});

test('positive session bodies must represent the requested active role', (t) => {
  const f = fixture(t);
  const check = f.set.checks.find((entry) => entry.id === 'admin-session');
  assert.throws(
    () => probeDigest(check, Buffer.from(JSON.stringify(sessionBody('seeker'))), NOW),
    /wrong role/u,
  );
  const body = sessionBody('admin');
  body.status = 'SUSPENDED';
  assert.throws(() => probeDigest(check, Buffer.from(JSON.stringify(body)), NOW), /account state/u);
});

test('three valid tokens for one multi-role account cannot replace three independent role accounts', async (t) => {
  const f = fixture(t);
  const common = {
    id: 'one-shared-account',
    status: 'ACTIVE',
    roles: ['customer', 'provider', 'admin'],
  };
  for (const check of f.set.checks.filter((entry) => entry.id.endsWith('-session')))
    check.sha256 = digest(common);
  const http = requestFixture(f, (route, response) => {
    if (route === '/v1/auth/me') response.body = JSON.stringify(common);
  });
  await assert.rejects(
    rehearse(f.set, { ...f.options(), run: dockerFixture(f).run, request: http.request }),
    /useful-service failed/u,
  );
});

test('real service denial/content mismatch blocks success and never follows a redirect', async (t) => {
  const f = fixture(t);
  const docker = dockerFixture(f);
  const request = requestFixture(f, (route, response) => {
    if (route.includes('/verification/')) response.status = 302;
  }).request;
  await assert.rejects(
    rehearse(f.set, { ...f.options(), run: docker.run, request }),
    /useful-service failed/u,
  );
  assert.equal(
    docker.calls.some((args) => args.includes('stop')),
    false,
  );
});

test('readiness observations have a bounded deadline and do not retry mutations', async (t) => {
  const f = fixture(t);
  let clock = 0;
  let calls = 0;
  const request = async () => {
    calls++;
    throw new Error('not ready');
  };
  await assert.rejects(
    usefulService(
      f.set,
      {},
      {
        request,
        clock: () => clock,
        pause: async (ms) => {
          clock += ms;
        },
      },
    ),
    /budget/u,
  );
  assert.equal(clock, 1000);
  assert.equal(calls, 2);
});

test('response stream is byte bounded even without Content-Length', async () => {
  const request = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(16 * 1024 * 1024 + 1));
          controller.close();
        },
      }),
    );
  await assert.rejects(boundedGet(14000, '/health/ready', { request }), /budget/u);
});

test('cooperative lock refuses a concurrent attempt and preserves running owner', async (t) => {
  const f = fixture(t);
  const docker = dockerFixture(f);
  let entered;
  const reached = new Promise((resolve) => {
    entered = resolve;
  });
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const http = requestFixture(f, async (route) => {
    if (route === '/health/ready') {
      entered();
      await wait;
    }
  });
  const first = rehearse(f.set, { ...f.options(), run: docker.run, request: http.request });
  await reached;
  await assert.rejects(
    rehearse(f.set, { ...f.options(), run: () => assert.fail('second attempt reached Docker') }),
    /lock unavailable/u,
  );
  release();
  assert.equal((await first).status, 'REHEARSAL_PASSED_NOT_RELEASE_ACCEPTED');
});

test('consumed signed nonce cannot run another rehearsal after a successful attempt', async (t) => {
  const f = fixture(t);
  const options = f.options();
  await rehearse(f.set, {
    ...options,
    run: dockerFixture(f).run,
    request: requestFixture(f).request,
  });
  await assert.rejects(
    rehearse(f.set, { ...options, run: () => assert.fail('spent nonce reached Docker') }),
    /approval-nonce failed/u,
  );
});

test('fixed provenance SQL exercises legacy, decision-required and immutable history with rollback only', () => {
  const query = provenanceSql('1'.repeat(32));
  assert.match(query, /R36 legacy provenance guard failed/u);
  assert.match(query, /R36 missing decision was accepted/u);
  assert.match(query, /R36 immutable decision was altered/u);
  assert.equal(/\bCOMMIT\b|\bDROP\b|\bTRUNCATE\b|\bCREATE\b/iu.test(query), false);
  assert.match(query, /ROLLBACK;\s*SELECT/u);
  assert.throws(() => provenanceSql("'; COMMIT; --"), /identity/u);
});

test('actual CLI rejects unbound apply before any Docker call', () => {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'rehearse-rollback.cjs'), '--apply', 'untrusted.json'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /usage:/u);
  assert.equal(result.stderr.includes('ENOENT'), false);
});

test('actual CLI checks canonical G3/R36 readiness before reading operational inputs', (t) => {
  const f = fixture(t);
  const scriptDir = path.join(f.dir, 'scripts', 'production', 'recovery');
  const securityDir = path.join(f.dir, 'scripts', 'production', 'security-app');
  const gateDir = path.join(f.dir, '.github', 'scripts');
  for (const dir of [scriptDir, securityDir, gateDir]) fs.mkdirSync(dir, { recursive: true });
  for (const name of ['rehearse-rollback.cjs', 'validate-recovery-set.cjs'])
    fs.copyFileSync(path.join(__dirname, name), path.join(scriptDir, name));
  for (const name of ['web-build-identity.cjs', 'web-csp.cjs'])
    fs.copyFileSync(path.join(__dirname, '..', 'security-app', name), path.join(securityDir, name));
  // A separate temporary source tree supplies its own canonical gate; no
  // production gate file, bypass argument or runtime override is changed.
  fs.writeFileSync(
    path.join(gateDir, 'g3-record.mjs'),
    "import fs from 'node:fs'; fs.writeFileSync('gate-called.json', JSON.stringify(process.argv.slice(2))); process.exitCode = 1;\n",
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(scriptDir, 'rehearse-rollback.cjs'),
      '--apply',
      'absent-set.json',
      '--artifacts',
      'absent-artifacts',
      '--authorization',
      'absent-approval.json',
      '--trusted-key',
      'absent-key.pem',
      '--trusted-key-sha256',
      hex('1'),
      '--runtime',
      'absent.env',
      '--sessions',
      'absent-sessions.json',
      '--lock-directory',
      f.dir,
      `r36-fixture@${hex('2')}`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /canonical G3\/R36 readiness is blocked/u);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.dir, 'gate-called.json'), 'utf8')), [
    '--ready',
    'R36',
  ]);
  assert.equal(result.stderr.includes('cannot read'), false);
});
