#!/usr/bin/env node
'use strict';

// Emergency local preservation only. No application, migration, deletion,
// source-volume restore, cloud transfer, or production acceptance is performed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream');

const SOCKET = '/var/run/postgresql';
const RESTORE_DB = 'hsm_restore_check';
const INSPECT =
  '{"id":{{json .Id}},"name":{{json .Name}},"imageId":{{json .Image}},"imageRef":{{json .Config.Image}},"entrypoint0":{{if .Config.Entrypoint}}{{json (index .Config.Entrypoint 0)}}{{else}}null{{end}},"entrypointCount":{{len .Config.Entrypoint}},"command0":{{if .Config.Cmd}}{{json (index .Config.Cmd 0)}}{{else}}null{{end}},"running":{{json .State.Running}},"mounts":{{json .Mounts}},"networkMode":{{json .HostConfig.NetworkMode}},"portBindings":{{json .HostConfig.PortBindings}}}';

function parseArgs(argv) {
  const o = { user: 'postgres', verifyRestore: false };
  const keys = new Map([
    ['--container', 'container'],
    ['--database', 'database'],
    ['--out', 'out'],
    ['--user', 'user'],
  ]);
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (seen.has(key)) throw new Error('Duplicate argument: ' + key);
    seen.add(key);
    if (key === '--verify-restore') {
      o.verifyRestore = true;
      continue;
    }
    if (!keys.has(key) || !argv[i + 1] || argv[i + 1].startsWith('--'))
      throw new Error('Unknown or incomplete argument: ' + key);
    o[keys.get(key)] = argv[++i];
  }
  if (!o.container || !o.database || !o.out)
    throw new Error('Required: --container NAME --database NAME --out ABSOLUTE_DIRECTORY');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(o.container))
    throw new Error('Invalid container name or ID.');
  for (const k of ['database', 'user']) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/.test(o[k]))
      throw new Error(
        'Use a plain PostgreSQL ' + k + ' name; connection strings are not accepted.',
      );
  }
  if (!path.isAbsolute(o.out) || path.resolve(o.out) === path.parse(path.resolve(o.out)).root)
    throw new Error('--out must be an absolute directory below a filesystem root.');
  return o;
}

function assertLocalEndpoint(endpoint) {
  if (
    typeof endpoint !== 'string' ||
    /[\r\n\0]/.test(endpoint) ||
    !(
      /^unix:\/\/\/[^\s]+$/.test(endpoint) ||
      /^npipe:\/\/\/\/\.\/pipe\/[a-zA-Z0-9_.-]+$/i.test(endpoint)
    )
  ) {
    throw new Error(
      'Only a local Unix socket or local Windows named pipe is allowed; remote Docker endpoints are refused.',
    );
  }
  return endpoint;
}

async function resolveDockerEndpoint(run, env) {
  // DOCKER_CONTEXT takes precedence over DOCKER_HOST. Explicit --host is pinned
  // on every later call; inherited routing variables are removed for those calls.
  if (!env.DOCKER_CONTEXT && env.DOCKER_HOST) return assertLocalEndpoint(env.DOCKER_HOST);
  const args = ['context', 'inspect'];
  if (env.DOCKER_CONTEXT) args.push(env.DOCKER_CONTEXT);
  args.push('--format', '{{json .Endpoints.docker.Host}}');
  const r = await run('docker', args, { env, label: 'Docker context inspection' });
  return assertLocalEndpoint(JSON.parse(r.stdout.trim()));
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let fd;
    try {
      if (options.outputFile) fd = fs.openSync(options.outputFile, 'wx', 0o600);
    } catch (e) {
      reject(e);
      return;
    }
    let child;
    try {
      child = spawn(command, args, {
        shell: false,
        windowsHide: true,
        env: options.env,
        stdio: [options.inputFile ? 'pipe' : 'ignore', fd === undefined ? 'pipe' : fd, 'pipe'],
      });
    } catch (e) {
      if (fd !== undefined) fs.closeSync(fd);
      reject(e);
      return;
    }
    if (fd !== undefined) fs.closeSync(fd);
    let stdout = '',
      stderrBytes = 0,
      ioError,
      spawnError;
    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 4 * 1024 * 1024) {
        ioError = new Error('Metadata output exceeded the limit.');
        child.kill();
      }
    });
    // Error SQL can contain user rows. Never echo or persist raw stderr.
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
    });
    child.on('error', (e) => {
      spawnError = e;
    });
    const inputFinished = options.inputFile
      ? new Promise((done) => {
          pipeline(fs.createReadStream(options.inputFile), child.stdin, (e) => {
            if (e && !(options.allowInputEpipe && e.code === 'EPIPE')) ioError = e;
            done();
          });
        })
      : Promise.resolve();
    child.on('close', async (code, signal) => {
      await inputFinished;
      if (spawnError) {
        reject(
          new Error(
            (options.label || command) + ' could not start (' + (spawnError.code || 'error') + ').',
          ),
        );
        return;
      }
      if (ioError) {
        reject(
          new Error(
            (options.label || command) + ' I/O failed (' + (ioError.code || 'error') + ').',
          ),
        );
        return;
      }
      if ((code !== 0 || signal) && !options.allowFailure) {
        reject(
          new Error(
            (options.label || command) +
              ' failed (exit ' +
              code +
              (signal ? ', signal ' + signal : '') +
              '). Raw error text is suppressed to protect data.',
          ),
        );
        return;
      }
      resolve({ stdout, code, signal, stderrBytes });
    });
  });
}

function assertOutputOutsideGit(directory) {
  let probe = fs.realpathSync(directory);
  while (true) {
    if (fs.existsSync(path.join(probe, '.git')))
      throw new Error('Backup output must be outside every Git working tree.');
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
}

function buildRestoreArgs(imageId, name) {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageId))
    throw new Error('A full existing image ID is required.');
  return [
    'create',
    '--pull',
    'never',
    '--name',
    name,
    '--label',
    'hsm.purpose=local-backup-restore-check',
    '--network',
    'none',
    '--restart',
    'no',
    '--env',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    '--env',
    'POSTGRES_USER=postgres',
    '--env',
    'POSTGRES_DB=' + RESTORE_DB,
    '--entrypoint',
    'docker-entrypoint.sh',
    imageId,
    'postgres',
  ];
}

function assertIsolation(target, source) {
  if (
    !/^[a-f0-9]{64}$/.test(target.id || '') ||
    target.id === source.id ||
    target.imageId !== source.imageId ||
    target.networkMode !== 'none'
  )
    throw new Error('Restore isolation verification failed.');
  if (target.portBindings && Object.keys(target.portBindings).length)
    throw new Error('Restore target publishes ports.');
  const original = new Set(
    (source.mounts || []).flatMap((m) => [m.Name, m.Source]).filter(Boolean),
  );
  if (
    (target.mounts || []).some(
      (m) => m.Type !== 'volume' || [m.Name, m.Source].some((v) => v && original.has(v)),
    )
  )
    throw new Error('Restore target has a bind mount or shares an original mount.');
}

function safeMetadata(raw) {
  return {
    id: raw.id,
    name: raw.name,
    imageId: raw.imageId,
    imageRef: raw.imageRef,
    entrypoint0: raw.entrypoint0,
    entrypointCount: raw.entrypointCount,
    command0: raw.command0,
    running: raw.running,
    networkMode: raw.networkMode,
    portBindings: raw.portBindings,
    mounts: (raw.mounts || []).map((m) => ({
      Type: m.Type,
      Name: m.Name,
      Source: m.Source,
      Destination: m.Destination,
      RW: m.RW,
    })),
  };
}

async function digest(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return { bytes: fs.statSync(file).size, sha256: h.digest('hex') };
}

async function main(argv, dependencies = {}) {
  const o = parseArgs(argv);
  const run = dependencies.run || runProcess;
  const env = dependencies.env || process.env;
  const endpoint = await resolveDockerEndpoint(run, env);
  const childEnv = { ...env };
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'])
    delete childEnv[key];
  const docker = (args, opts = {}) =>
    run('docker', ['--host', endpoint, ...args], { ...opts, env: childEnv });
  const inspect = async (id) =>
    safeMetadata(
      JSON.parse(
        (
          await docker(['inspect', '--type', 'container', '--format', INSPECT, id], {
            label: 'Container metadata inspection',
          })
        ).stdout,
      ),
    );
  const source = await inspect(o.container);
  if (
    !source.running ||
    !/^[a-f0-9]{64}$/.test(source.id || '') ||
    !/^sha256:[a-f0-9]{64}$/.test(source.imageId)
  )
    throw new Error(
      'Source PostgreSQL container must already be running with a known image ID. Nothing was started.',
    );
  const sourceExec = (args, opts = {}) =>
    docker(
      [
        'exec',
        ...(opts.inputFile ? ['-i'] : []),
        '--env',
        'PGHOSTADDR=',
        '--env',
        'PGSERVICE=',
        '--env',
        'PGSERVICEFILE=',
        '--env',
        'PGOPTIONS=',
        source.id,
        ...args,
      ],
      opts,
    );
  const sourceDbArgs = [
    '-h',
    SOCKET,
    '-p',
    '5432',
    '-U',
    o.user,
    '-d',
    o.database,
    '--no-password',
  ];
  const identitySql =
    "SELECT json_build_object('database',current_database(),'serverVersion',current_setting('server_version'),'inRecovery',pg_is_in_recovery());";
  const identity = JSON.parse(
    (
      await sourceExec(
        ['psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...sourceDbArgs, '-c', identitySql],
        { label: 'Read-only source database verification' },
      )
    ).stdout.trim(),
  );
  if (identity.database !== o.database)
    throw new Error('The database identity did not match the requested database.');
  const dumpVersion = (
    await sourceExec(['pg_dump', '--version'], { label: 'pg_dump version' })
  ).stdout.trim();
  const dumpMajor = /PostgreSQL\)\s+(\d+)/.exec(dumpVersion)?.[1];
  if (!dumpMajor || dumpMajor !== /^(\d+)/.exec(identity.serverVersion)?.[1])
    throw new Error('Source server and pg_dump major versions differ.');
  fs.mkdirSync(o.out, { recursive: true, mode: 0o700 });
  assertOutputOutsideGit(o.out);
  const suffix =
    new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(6).toString('hex');
  const dir = path.join(fs.realpathSync(o.out), 'hsm-first-backup-' + suffix);
  fs.mkdirSync(dir, { mode: 0o700 });
  const dumpFile = path.join(dir, 'database.dump');
  const tocFile = path.join(dir, 'archive-list.txt');
  const manifestFile = path.join(dir, 'manifest.json');
  const manifestFd = fs.openSync(manifestFile, 'wx', 0o600);
  const manifest = {
    schemaVersion: 1,
    startedAt: new Date().toISOString(),
    status: 'IN_PROGRESS',
    scope: 'ONE_POSTGRESQL_DATABASE_ONLY',
    applicationPreservation: 'PARTIAL_DATABASE_ONLY',
    source,
    identity,
    dumpVersion,
    archive: { file: 'database.dump', status: 'NOT_STARTED' },
    restore: { requested: o.verifyRestore, status: 'NOT_RUN' },
    limits: [
      'Plaintext backup: copy to protected encrypted independent storage.',
      'No media, Redis, roles/passwords outside this database, service secrets, or cloud data is backed up.',
      'Archive listing alone does not read all table data or prove restorability.',
      'Optional restore excludes ownership and ACLs; it is not complete role/security recovery.',
      'No shared database/media snapshot, R36, hosted recovery, RPO/RTO, or production acceptance is established.',
    ],
  };
  const save = () => {
    const b = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
    fs.writeSync(manifestFd, b, 0, b.length, 0);
    fs.ftruncateSync(manifestFd, b.length);
    fs.fsyncSync(manifestFd);
  };
  save();
  try {
    manifest.archive.status = 'DUMP_IN_PROGRESS';
    save();
    const dump = await sourceExec(['pg_dump', ...sourceDbArgs, '--format=custom'], {
      outputFile: dumpFile,
      label: 'Database dump',
    });
    const header = Buffer.alloc(5),
      headerFd = fs.openSync(dumpFile, 'r+');
    try {
      fs.fsyncSync(headerFd);
      fs.readSync(headerFd, header, 0, 5, 0);
    } finally {
      fs.closeSync(headerFd);
    }
    if (header.toString('ascii') !== 'PGDMP' || fs.statSync(dumpFile).size < 128)
      throw new Error('The archive has no valid custom-format header or is too small.');
    Object.assign(manifest.archive, await digest(dumpFile), {
      status: dump.stderrBytes ? 'DUMP_WRITTEN_REVIEW_REQUIRED' : 'DUMP_WRITTEN',
      nativeStderrBytes: dump.stderrBytes,
    });
    save();
    if (dump.stderrBytes)
      throw new Error(
        'pg_dump wrote diagnostic messages; preserved archive needs local review before acceptance.',
      );
    const listing = await sourceExec(['pg_restore', '--list'], {
      inputFile: dumpFile,
      outputFile: tocFile,
      allowInputEpipe: true,
      label: 'Archive table-of-contents check',
    });
    if (listing.stderrBytes)
      throw new Error('Archive inspection wrote diagnostic messages; acceptance is incomplete.');
    if (fs.statSync(tocFile).size === 0) throw new Error('Archive table of contents is empty.');
    manifest.archive.status = 'ARCHIVE_READABLE';
    manifest.archive.tableOfContents = { file: 'archive-list.txt', ...(await digest(tocFile)) };
    save();
    if (o.verifyRestore) {
      if (
        !/^(?:(?:docker\.io\/)?library\/)?postgres(?::|@)/.test(source.imageRef || '') ||
        source.entrypoint0 !== 'docker-entrypoint.sh' ||
        source.entrypointCount !== 1 ||
        source.command0 !== 'postgres'
      )
        throw new Error(
          'Automatic restore refuses a custom PostgreSQL image reference or entrypoint; the database dump is retained.',
        );
      const targetName = 'hsm-restore-check-' + crypto.randomBytes(10).toString('hex');
      manifest.restore = {
        requested: true,
        status: 'CREATING',
        containerName: targetName,
        database: RESTORE_DB,
        imageId: source.imageId,
        network: 'none',
        publishedPorts: [],
        sourceMounts: false,
        authentication: 'Local trust in a new container without network/ports',
        ownershipAndAclRestored: false,
        retainedAfterExit: true,
      };
      save();
      await docker(buildRestoreArgs(source.imageId, targetName), {
        label: 'Create isolated restore container',
      });
      const target = await inspect(targetName);
      assertIsolation(target, source);
      manifest.restore.containerId = target.id;
      save();
      await docker(['start', target.id], { label: 'Start isolated PostgreSQL' });
      const targetExec = (args, opts = {}) =>
        docker(
          [
            'exec',
            ...(opts.inputFile ? ['-i'] : []),
            '--env',
            'PGHOSTADDR=',
            '--env',
            'PGSERVICE=',
            '--env',
            'PGSERVICEFILE=',
            '--env',
            'PGOPTIONS=',
            target.id,
            ...args,
          ],
          opts,
        );
      let ready = false;
      for (let i = 0; i < 60; i++) {
        // The image's temporary initialization server accepts Unix sockets.
        // Loopback TCP plus a real DB query waits for the FINAL server instead.
        const r = await targetExec(
          [
            'psql',
            '-X',
            '-A',
            '-t',
            '-v',
            'ON_ERROR_STOP=1',
            '-h',
            '127.0.0.1',
            '-p',
            '5432',
            '-U',
            'postgres',
            '-d',
            RESTORE_DB,
            '--no-password',
            '-c',
            'SELECT current_database();',
          ],
          { allowFailure: true, label: 'Isolated final PostgreSQL readiness' },
        );
        if (r.code === 0 && r.stdout.trim() === RESTORE_DB) {
          ready = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (!ready)
        throw new Error('Isolated PostgreSQL did not become ready; the target is retained.');
      assertIsolation(await inspect(target.id), source);
      manifest.restore.status = 'RESTORING';
      save();
      const restoredRun = await targetExec(
        [
          'pg_restore',
          '-h',
          SOCKET,
          '-p',
          '5432',
          '-U',
          'postgres',
          '-d',
          RESTORE_DB,
          '--no-password',
          '--no-owner',
          '--no-acl',
          '--exit-on-error',
          '--single-transaction',
        ],
        { inputFile: dumpFile, label: 'Isolated database restore' },
      );
      if (restoredRun.stderrBytes)
        throw new Error('Restore wrote diagnostic messages; target is retained for local review.');
      const verificationSql =
        "SELECT json_build_object('database',current_database(),'tables',(SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')));";
      const restored = JSON.parse(
        (
          await targetExec(
            [
              'psql',
              '-X',
              '-A',
              '-t',
              '-v',
              'ON_ERROR_STOP=1',
              '-h',
              SOCKET,
              '-p',
              '5432',
              '-U',
              'postgres',
              '-d',
              RESTORE_DB,
              '--no-password',
              '-c',
              verificationSql,
            ],
            { label: 'Read-only restored database verification' },
          )
        ).stdout.trim(),
      );
      if (restored.database !== RESTORE_DB)
        throw new Error('Unexpected restore database identity.');
      manifest.restore.status = 'RESTORE_SUCCEEDED_WITHOUT_OWNER_OR_ACL';
      manifest.restore.verification = restored;
    }
    manifest.status = o.verifyRestore
      ? 'DATABASE_COPY_RESTORE_CHECK_PASSED'
      : 'DATABASE_COPY_ARCHIVE_READABLE';
    manifest.finishedAt = new Date().toISOString();
    save();
    return {
      directory: dir,
      manifest: manifestFile,
      applicationPreservation: manifest.applicationPreservation,
      archiveStatus: manifest.archive.status,
      restoreStatus: manifest.restore.status,
      bytes: manifest.archive.bytes,
      sha256: manifest.archive.sha256,
      restoreContainer: manifest.restore.containerName,
    };
  } catch (e) {
    manifest.status = 'INCOMPLETE';
    manifest.failure = e.message;
    manifest.finishedAt = new Date().toISOString();
    if (manifest.archive.status === 'DUMP_IN_PROGRESS')
      manifest.archive.status = 'PARTIAL_OR_FAILED_RETAINED';
    if (manifest.restore.requested && manifest.restore.status !== 'NOT_RUN')
      manifest.restore.status = 'FAILED_TARGET_RETAINED';
    save();
    throw new Error(
      e.message +
        '\nPreserved output: ' +
        dir +
        '\nRead manifest.json locally. Do not treat this as a completed backup.',
      { cause: e },
    );
  } finally {
    fs.closeSync(manifestFd);
  }
}

module.exports = {
  parseArgs,
  assertLocalEndpoint,
  resolveDockerEndpoint,
  runProcess,
  buildRestoreArgs,
  assertIsolation,
  assertOutputOutsideGit,
  main,
};
if (require.main === module) {
  if (process.argv.includes('--help')) {
    console.log(
      'node first-postgres-backup.cjs --container hsm-postgres --database homeservicemarketplace --out "D:\\HSM-Backups" [--user postgres] [--verify-restore]\nOutput must be outside Git. This copies one database only; user files need a separate preservation step. No source container or database is started, stopped, deleted, migrated, or restored over.',
    );
  } else {
    main(process.argv.slice(2))
      .then((r) => console.log(JSON.stringify(r, null, 2)))
      .catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
      });
  }
}
