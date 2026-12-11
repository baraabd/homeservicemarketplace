'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const helper = require('./first-postgres-backup.cjs');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsm-backup-helper-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const IMAGE = 'sha256:' + 'a'.repeat(64);
const SOURCE_ID = 'b'.repeat(64);
const TARGET_ID = 'c'.repeat(64);
const SOURCE = {
  id: SOURCE_ID,
  name: '/hsm-postgres',
  imageId: IMAGE,
  imageRef: 'postgres:16-alpine',
  entrypoint0: 'docker-entrypoint.sh',
  entrypointCount: 1,
  command0: 'postgres',
  running: true,
  mounts: [
    {
      Type: 'volume',
      Name: 'original_pg',
      Source: '/original',
      Destination: '/var/lib/postgresql/data',
    },
  ],
  networkMode: 'default',
  portBindings: { '5432/tcp': [{ HostPort: '5432' }] },
};
const TARGET = {
  ...SOURCE,
  id: TARGET_ID,
  name: '/isolated',
  mounts: [
    { Type: 'volume', Name: 'new_pg', Source: '/new', Destination: '/var/lib/postgresql/data' },
  ],
  networkMode: 'none',
  portBindings: {},
};

test('requires explicit safe source/database/output and rejects connection strings', (t) => {
  const out = tmp(t);
  const valid = [
    '--container',
    'hsm-postgres',
    '--database',
    'homeservicemarketplace',
    '--out',
    out,
  ];
  assert.equal(helper.parseArgs(valid).database, 'homeservicemarketplace');
  for (const bad of [
    'postgres://host/db',
    'host=remote',
    '--dbname=other',
    'db; DROP DATABASE x',
    'db with spaces',
  ]) {
    assert.throws(() =>
      helper.parseArgs(['--container', 'hsm-postgres', '--database', bad, '--out', out]),
    );
  }
  assert.throws(() => helper.parseArgs([]));
  assert.throws(() => helper.parseArgs([...valid, '--container', 'another']));
  assert.throws(() => helper.parseArgs(['--container', '-host', '--database', 'db', '--out', out]));
});

test('rejects TCP/SSH/nonlocal named pipes and accepts only local transports', () => {
  for (const endpoint of [
    'tcp://127.0.0.1:2375',
    'tcp://remote:2376',
    'ssh://host',
    'unix://host/socket',
    'npipe:////remote/pipe/docker',
    'unix:///tmp/socket\n',
  ])
    assert.throws(() => helper.assertLocalEndpoint(endpoint));
  assert.equal(
    helper.assertLocalEndpoint('unix:///var/run/docker.sock'),
    'unix:///var/run/docker.sock',
  );
  assert.equal(
    helper.assertLocalEndpoint('npipe:////./pipe/dockerDesktopLinuxEngine'),
    'npipe:////./pipe/dockerDesktopLinuxEngine',
  );
});

test('enforces effective context precedence and refuses remote effective host', async () => {
  let calls = 0;
  const run = async (_cmd, args) => {
    calls++;
    assert.deepEqual(args.slice(0, 3), ['context', 'inspect', 'desktop-linux']);
    return { stdout: '"unix:///var/run/docker.sock"' };
  };
  assert.equal(
    await helper.resolveDockerEndpoint(run, {
      DOCKER_CONTEXT: 'desktop-linux',
      DOCKER_HOST: 'tcp://remote:2375',
    }),
    'unix:///var/run/docker.sock',
  );
  assert.equal(calls, 1);
  await assert.rejects(
    helper.resolveDockerEndpoint(() => assert.fail('must not inspect unrelated context'), {
      DOCKER_HOST: 'ssh://remote',
    }),
  );
  await assert.rejects(
    helper.resolveDockerEndpoint(async () => ({ stdout: '"ssh://remote"' }), {
      DOCKER_CONTEXT: 'production',
    }),
  );
});

test('streams native binary output byte-for-byte without text encoding', async (t) => {
  const file = path.join(tmp(t), 'binary.dump');
  const js =
    'const b=Buffer.alloc(65536);for(let i=0;i<b.length;i++)b[i]=i%256;for(let i=0;i<32;i++)process.stdout.write(b)';
  await helper.runProcess(process.execPath, ['-e', js], { outputFile: file });
  const data = fs.readFileSync(file);
  assert.equal(data.length, 2 * 1024 * 1024);
  for (let i = 0; i < data.length; i++) assert.equal(data[i], i % 256);
});

test('never overwrites an existing archive', async (t) => {
  const file = path.join(tmp(t), 'existing.dump');
  fs.writeFileSync(file, 'original');
  await assert.rejects(
    helper.runProcess(process.execPath, ['-e', 'process.stdout.write("replacement")'], {
      outputFile: file,
    }),
    { code: 'EEXIST' },
  );
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
});

test('native failure preserves partial bytes and suppresses raw error data', async (t) => {
  const file = path.join(tmp(t), 'partial.dump');
  await assert.rejects(
    helper.runProcess(
      process.execPath,
      [
        '-e',
        'process.stdout.write("PGDMPpartial");process.stderr.write("private-row-marker");process.exit(7)',
      ],
      { outputFile: file, label: 'Database dump' },
    ),
    (e) => /exit 7/.test(e.message) && !e.message.includes('private-row-marker'),
  );
  assert.equal(fs.readFileSync(file, 'utf8'), 'PGDMPpartial');
});

test('allows an early successful TOC reader but preserves nonzero failure', async (t) => {
  const input = path.join(tmp(t), 'large.dump');
  fs.writeFileSync(input, Buffer.alloc(8 * 1024 * 1024));
  const early = 'process.stdin.once("data",()=>{process.stdout.write("TOC");process.exit(0)})';
  assert.equal(
    (
      await helper.runProcess(process.execPath, ['-e', early], {
        inputFile: input,
        allowInputEpipe: true,
      })
    ).stdout,
    'TOC',
  );
  await assert.rejects(
    helper.runProcess(process.execPath, ['-e', early.replace('exit(0)', 'exit(4)')], {
      inputFile: input,
      allowInputEpipe: true,
    }),
    /exit 4/,
  );
});

test('output under a Git working tree is rejected', (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, '.git'));
  fs.mkdirSync(path.join(dir, 'backups'));
  assert.throws(
    () => helper.assertOutputOutsideGit(path.join(dir, 'backups')),
    /outside every Git/,
  );
});

test('restore command uses exact existing image, no network/ports/bind/source mount', () => {
  const args = helper.buildRestoreArgs(IMAGE, 'hsm-restore-check-123');
  assert.equal(args[args.indexOf('--pull') + 1], 'never');
  assert.equal(args[args.indexOf('--network') + 1], 'none');
  assert.ok(args.includes(IMAGE));
  for (const forbidden of [
    '--publish',
    '-p',
    '--mount',
    '--volume',
    '-v',
    '--volumes-from',
    '--rm',
  ])
    assert.equal(args.includes(forbidden), false);
  assert.throws(() => helper.buildRestoreArgs('postgres:latest', 'bad'));
  helper.assertIsolation(TARGET, SOURCE);
  for (const bad of [
    { ...TARGET, id: SOURCE_ID },
    { ...TARGET, networkMode: 'default' },
    { ...TARGET, portBindings: { '5432/tcp': [] } },
    { ...TARGET, mounts: SOURCE.mounts },
    { ...TARGET, mounts: [{ Type: 'bind', Source: '/host' }] },
  ])
    assert.throws(() => helper.assertIsolation(bad, SOURCE));
});

function mockDocker({
  failDump = false,
  warningDump = false,
  customImage = false,
  unsafeTarget = false,
} = {}) {
  const calls = [];
  const run = async (command, args, options = {}) => {
    calls.push({ command, args, options });
    if (args[0] === 'context')
      return { stdout: '"unix:///var/run/docker.sock"', code: 0, stderrBytes: 0 };
    assert.deepEqual(args.slice(0, 2), ['--host', 'unix:///var/run/docker.sock']);
    assert.equal(options.env.DOCKER_CONTEXT, undefined);
    const a = args.slice(2);
    const ok = (stdout) => ({ stdout, code: 0, stderrBytes: 0 });
    if (a[0] === 'inspect') {
      const source = a.at(-1) === 'hsm-postgres';
      return ok(
        JSON.stringify(
          source
            ? { ...SOURCE, imageRef: customImage ? 'custom-postgres:test' : SOURCE.imageRef }
            : { ...TARGET, networkMode: unsafeTarget ? 'default' : 'none' },
        ),
      );
    }
    if (a.includes('psql') && a.includes('SELECT current_database();')) {
      assert.equal(a[a.indexOf('-h') + 1], '127.0.0.1');
      return ok('hsm_restore_check\n');
    }
    if (a.includes('psql'))
      return ok(
        JSON.stringify(
          a.includes(SOURCE_ID)
            ? { database: 'homeservicemarketplace', serverVersion: '16.9', inRecovery: false }
            : { database: 'hsm_restore_check', tables: 10 },
        ),
      );
    if (a.includes('pg_dump') && a.includes('--version')) return ok('pg_dump (PostgreSQL) 16.9');
    if (a.includes('pg_dump')) {
      fs.writeFileSync(
        options.outputFile,
        Buffer.concat([Buffer.from('PGDMP'), Buffer.alloc(2048)]),
        { flag: 'wx' },
      );
      if (failDump) throw new Error('Simulated native dump failure');
      return { stdout: '', code: 0, stderrBytes: warningDump ? 12 : 0 };
    }
    if (a.includes('pg_restore') && a.includes('--list')) {
      fs.writeFileSync(options.outputFile, 'archive listing\n', { flag: 'wx' });
      return ok('');
    }
    if (
      a[0] === 'create' ||
      a[0] === 'start' ||
      a.includes('pg_isready') ||
      a.includes('pg_restore')
    )
      return ok('');
    throw new Error('Unexpected mocked command');
  };
  return { run, calls };
}

test('whole workflow records truthful database-only scope and isolated restore', async (t) => {
  const dir = tmp(t),
    mocked = mockDocker();
  const r = await helper.main(
    [
      '--container',
      'hsm-postgres',
      '--database',
      'homeservicemarketplace',
      '--out',
      dir,
      '--verify-restore',
    ],
    {
      run: mocked.run,
      env: { DOCKER_CONTEXT: 'desktop-linux', DOCKER_HOST: 'ssh://ignored-remote' },
    },
  );
  const m = JSON.parse(fs.readFileSync(r.manifest, 'utf8'));
  assert.equal(m.status, 'DATABASE_COPY_RESTORE_CHECK_PASSED');
  assert.equal(m.applicationPreservation, 'PARTIAL_DATABASE_ONLY');
  assert.equal(m.restore.ownershipAndAclRestored, false);
  assert.equal(m.restore.retainedAfterExit, true);
  assert.equal(
    m.archive.sha256,
    crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(r.directory, 'database.dump')))
      .digest('hex'),
  );
  for (const call of mocked.calls) {
    const a = call.args;
    for (const token of ['rm', 'stop', 'kill', 'down', 'prune', 'dropdb'])
      assert.equal(a.includes(token), false);
    if (
      a.includes(SOURCE_ID) &&
      (a.includes('psql') || (a.includes('pg_dump') && !a.includes('--version')))
    ) {
      assert.equal(a[a.indexOf('-h') + 1], '/var/run/postgresql');
      assert.ok(a.includes('--no-password'));
    }
    if (a.includes(SOURCE_ID) || a.includes(TARGET_ID)) {
      const containerIndex = Math.max(a.indexOf(SOURCE_ID), a.indexOf(TARGET_ID));
      if (a.includes('psql') || a.includes('pg_dump') || a.includes('pg_restore')) {
        assert.deepEqual(a.slice(containerIndex + 1, containerIndex + 10), [
          'env',
          '-u',
          'PGHOSTADDR',
          '-u',
          'PGSERVICE',
          '-u',
          'PGSERVICEFILE',
          '-u',
          'PGOPTIONS',
        ]);
        for (const variable of ['PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS']) {
          assert.equal(
            a.includes(variable + '='),
            false,
            'Empty service values are still interpreted by libpq',
          );
        }
      }
    }
  }
});

test('failure and warning never produce accepted backup or trigger restore', async (t) => {
  for (const config of [{ failDump: true }, { warningDump: true }]) {
    const out = path.join(tmp(t), 'output'),
      mocked = mockDocker(config);
    await assert.rejects(
      helper.main(
        [
          '--container',
          'hsm-postgres',
          '--database',
          'homeservicemarketplace',
          '--out',
          out,
          '--verify-restore',
        ],
        { run: mocked.run, env: {} },
      ),
    );
    const backup = path.join(out, fs.readdirSync(out)[0]);
    const m = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
    assert.equal(m.status, 'INCOMPLETE');
    assert.equal(fs.existsSync(path.join(backup, 'database.dump')), true);
    assert.equal(
      mocked.calls.some((c) => c.args.includes('create')),
      false,
    );
  }
});

test('custom image or unsafe target preserves readable archive and blocks restore', async (t) => {
  for (const config of [{ customImage: true }, { unsafeTarget: true }]) {
    const out = path.join(tmp(t), 'output'),
      mocked = mockDocker(config);
    await assert.rejects(
      helper.main(
        [
          '--container',
          'hsm-postgres',
          '--database',
          'homeservicemarketplace',
          '--out',
          out,
          '--verify-restore',
        ],
        { run: mocked.run, env: {} },
      ),
    );
    const backup = path.join(out, fs.readdirSync(out)[0]);
    const m = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
    assert.equal(m.status, 'INCOMPLETE');
    assert.equal(m.archive.status, 'ARCHIVE_READABLE');
    assert.equal(
      mocked.calls.some(
        (c) => c.args.includes('pg_restore') && c.args.includes('--single-transaction'),
      ),
      false,
    );
  }
});
