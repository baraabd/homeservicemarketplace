'use strict';

const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { chownSync, mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');
const {
  assertLocalDevelopmentTarget,
  nativeApiEnvironment,
  probeScanner,
  runReview,
} = require('./review-runtime.cjs');

const root = join(__dirname, '../..');
const infra = join(root, 'infra/clamav-online');
const identity = 'scan.hsm.test';

function docker(args, variables = {}, capture = false) {
  const result = spawnSync('docker', args, {
    cwd: infra,
    env: { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', COMPOSE_PROFILES: '', ...variables },
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    encoding: 'utf8',
  });
  if (result.status !== 0)
    throw new Error('scanner-docker-failed: Check Docker Desktop and Compose v2.24.4+.');
  return result.stdout?.trim();
}

// Only mounts a new private directory and the public issuer script. Keep the
// ephemeral CA key in tmpfs. Docker Desktop needs neither Bash nor OpenSSL on Windows.
function issueCredentials(keys, user, invoke) {
  invoke([
    'run',
    '--rm',
    '--network',
    'none',
    '--read-only',
    '--user',
    user,
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,nodev,size=8m,mode=1777',
    '-v',
    join(infra, 'generate-certs.sh') + ':/issue.sh:ro',
    '-v',
    keys + ':/out',
    'node:24.21.0-bookworm',
    'bash',
    '-ec',
    [
      'umask 077',
      "sed 's/\\r$//' /issue.sh > /tmp/issue.sh",
      'bash /tmp/issue.sh "$1" /tmp/pki',
      'cp -R /tmp/pki/client /tmp/pki/server /out/',
    ].join('; '),
    'issuer',
    identity,
  ]);
}

async function withLocalGateway(use, { invoke = docker, home = homedir() } = {}) {
  const endpoint = invoke(
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    {},
    true,
  );
  if (
    ![endpoint, process.env.DOCKER_HOST || endpoint].every((v) =>
      /^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/u.test(v),
    )
  )
    throw new Error('scanner-local-docker-required: Select a local Docker Desktop context.');

  const user = process.getuid?.() ? process.getuid() + ':' + process.getgid() : '1000:1000';
  const project = 'hsm-scan-' + randomUUID();
  const privateDir = mkdtempSync(join(home, '.hsm-scan-'));
  const keys = join(privateDir, 'credentials');
  const compose = (args, capture) =>
    invoke(
      ['compose', '-p', project, '-f', 'compose.yaml', '-f', 'compose.local.yaml', ...args],
      { SCANNER_TLS_DIR: join(keys, 'server'), SCANNER_LOCAL_USER: user },
      capture,
    );

  try {
    // Root-owned hosts keep the outer directory 0700. Only the nested bind
    // mount needs to be writable by the non-root issuer and gateway UID.
    mkdirSync(keys, { mode: 0o700 });
    if (process.getuid?.() === 0) chownSync(keys, 1000, 1000);
    issueCredentials(keys, user, invoke);
    // Check the fully merged Compose model before starting any services.
    const { services } = JSON.parse(compose(['config', '--format', 'json'], true));
    const ports = services.gateway?.ports;
    if (services.clamav?.ports?.length || ports?.length !== 1 || ports[0].host_ip !== '127.0.0.1')
      throw new Error(
        'scanner-binding-invalid: Require a loopback-only gateway and private clamd.',
      );
    try {
      console.log('Starting isolated ClamAV and its authenticated gateway (' + project + ').');
      compose(['up', '-d', '--wait', '--wait-timeout', '900', 'gateway']);
      const binding = compose(['port', 'gateway', '8443'], true);
      const port = /^127\.0\.0\.1:(\d{1,5})$/u.exec(binding)?.[1];
      if (!port || Number(port) < 1 || Number(port) > 65535)
        throw new Error('scanner-binding-invalid: Missing loopback port.');
      await use({
        NODE_ENV: 'development',
        APP_ENV: 'dev',
        STORAGE_DRIVER: 'b2',
        CLAMAV_HOST: identity,
        CLAMAV_PORT: port,
        CLAMAV_TLS_DIR: join(keys, 'client'),
        CLAMAV_TIMEOUT_MS: '60000',
      });
    } finally {
      compose(['down']);
    }
  } finally {
    rmSync(privateDir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function smoke(settings, Scanner, signature) {
  const issue = await probeScanner(settings, Scanner);
  if (issue) throw new Error(issue.message);
  const scanner = new Scanner({ get: (name) => settings[name] });
  const result = await scanner.scan({ assetId: 'eicar-fixture', bytes: Buffer.from(signature) });
  if (result.state !== 'INFECTED')
    throw new Error('scanner-detection-failed: Check official signatures.');
}

async function main(args) {
  const check = args.length === 1 && args[0] === '--smoke';
  if (!check && args.length) throw new Error('Usage: node scripts/dev/clamav-local.cjs [--smoke]');
  if (!check) assertLocalDevelopmentTarget(await nativeApiEnvironment(root, process.env));
  const media = join(root, 'apps/api/dist/modules/provider/verification/media');
  const { ClamAvMalwareScanner } = require(join(media, 'clamav-scanner.adapter.js'));
  const { EICAR_TEST_SIGNATURE } = require(join(media, 'malware-scanner.port.js'));
  await withLocalGateway((settings) =>
    check
      ? smoke(settings, ClamAvMalwareScanner, EICAR_TEST_SIGNATURE)
      : runReview({ environment: { ...process.env, ...settings }, requireScanner: true }),
  );
  if (check) console.log('ClamAV mTLS verified: PING, clean sample and EICAR detection passed.');
}

module.exports = { withLocalGateway, smoke };
if (require.main === module) {
  // Child processes in this console receive Ctrl+C too. Let finally run.
  process.once('SIGINT', () => {
    process.exitCode = 130;
  });
  main(process.argv.slice(2)).catch((error) => {
    if (process.exitCode === 130) return;
    if (error.code === 'MODULE_NOT_FOUND') console.error('Build the API first: pnpm b2:prepare');
    else if (/^(scanner-|review-runtime-|Usage: |Local API )/u.test(error.message))
      console.error(error.message);
    else
      console.error(
        'Local scanner setup failed. Check Docker Desktop and private folder permissions.',
      );
    process.exitCode = 1;
  });
}
