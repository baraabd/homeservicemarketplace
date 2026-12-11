#!/usr/bin/env node
'use strict';
const { readCredentials } = require('../refund-recovery/inspect.cjs');
const { verify, summarize, MAX_BYTES } = require('./verify-reconciliation.cjs');
const HELP =
  'Read-only reconciliation inspection: --api-url HTTPS_VERSIONED_BASE --credential-file OWNER_ONLY_JSON [--run-id ID | --exception-id ID]. No provider or financial mutation is issued.';
function fail() {
  throw new Error('RECONCILIATION_INSPECTION_UNAVAILABLE');
}
function parseArgs(argv) {
  if (argv.length === 1 && argv[0] === '--help') return { help: true };
  const values = new Map();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i],
      value = argv[i + 1];
    if (
      !['--api-url', '--credential-file', '--run-id', '--exception-id'].includes(flag) ||
      values.has(flag) ||
      !value ||
      value.startsWith('--')
    )
      fail();
    values.set(flag, value);
  }
  if (
    !values.has('--api-url') ||
    !values.has('--credential-file') ||
    (values.has('--run-id') && values.has('--exception-id'))
  )
    fail();
  const base = new URL(values.get('--api-url'));
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    (base.protocol !== 'https:' &&
      !(base.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(base.hostname)))
  )
    fail();
  const id = values.get('--run-id') ?? values.get('--exception-id');
  if (id && !/^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$/u.test(id)) fail();
  const part = values.has('--exception-id') ? `exceptions/${id}` : `runs${id ? `/${id}` : ''}`;
  base.pathname = `${base.pathname.replace(/\/+$/u, '')}/money/reconciliation/${part}`;
  return {
    endpoint: base,
    credentialFile: values.get('--credential-file'),
    id,
    type: values.has('--exception-id') ? 'EXCEPTION' : id ? 'RUN' : 'RUN_LIST',
  };
}
async function readJson(response) {
  if (
    !response.ok ||
    !/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '') ||
    !response.body
  ) {
    await response.body?.cancel();
    fail();
  }
  const reader = response.body.getReader(),
    chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) fail();
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
async function run(argv, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const options = parseArgs(argv);
  if (options.help) return { help: HELP };
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') fail();
  const response = await fetchImpl(options.endpoint, {
    method: 'GET',
    headers: { accept: 'application/json', ...readCredentials(options.credentialFile) },
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15_000),
  });
  const value = verify(await readJson(response)),
    summary = summarize(value);
  if (
    summary.type !== options.type ||
    (options.type === 'RUN' && value.id !== options.id) ||
    (options.type === 'EXCEPTION' && value.exceptionId !== options.id)
  )
    fail();
  return { ...summary, response: value };
}
async function main(
  argv = process.argv.slice(2),
  { stdout = process.stdout, stderr = process.stderr, ...deps } = {},
) {
  try {
    const result = await run(argv, deps);
    stdout.write(result.help ? `${result.help}\n` : `${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch {
    stderr.write(
      `${JSON.stringify({ verification: 'UNAVAILABLE', externalAcceptance: 'NOT_ESTABLISHED' })}\n`,
    );
    return 2;
  }
}
module.exports = { main, run, parseArgs };
if (require.main === module)
  void main().then((code) => {
    process.exitCode = code;
  });
