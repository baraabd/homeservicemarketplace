import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { productionWebOrigin } from '../../../scripts/deploy/production-web-origin.mjs';
import { readAsset } from './mobile-policy.mjs';
import { associationFiles } from '../app-associations.ts';

// Apple's uncompressed AASA limit. Both documents have a small, fixed scope.
const maxBytes = 128 * 1024;

function checkDocument(name, bytes, expected) {
  let text;
  let parsed;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    // JSON parser diagnostics can contain the response, e.g. a sign-in page.
    throw new Error('Invalid association JSON for ' + name);
  }
  // These generated files contain only whitespace-free identifiers and paths.
  // Round-tripping also rejects duplicate object keys silently lost by JSON.parse.
  if (
    !isDeepStrictEqual(parsed, expected) ||
    text.replace(/[\t\r\n ]/gu, '') !== JSON.stringify(parsed)
  )
    throw new Error('Unexpected association content for ' + name);
}

async function deployedDocument(origin, name) {
  const url = new URL('/.well-known/' + name, origin);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    const type = response.headers.get('content-type') ?? '';
    if (
      response.status !== 200 ||
      response.redirected ||
      !response.body ||
      !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/iu.test(type)
    ) {
      await response.body?.cancel();
      throw new Error();
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new Error();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } catch {
    throw new Error('Expected direct HTTPS 200 JSON for ' + name);
  }
}

/** Validate the public website files before signing. Compare the deployment
 * with the same trusted identifiers, never with values copied from the server. */
export async function verifyAssociations({ webDir, host, env, live, platform }) {
  const origin = productionWebOrigin(
    {
      HSM_WEB_ORIGIN: env.HSM_WEB_ORIGIN ?? host.origin,
      DEPLOY_TARGET: 'production',
    },
    'build',
  );
  if (host.href !== origin + '/' || typeof live !== 'boolean')
    throw new Error('Expected the canonical app-link host and an explicit verification mode');

  if (platform !== undefined && !['android', 'ios'].includes(platform))
    throw new Error('Unknown association platform');
  const files = associationFiles(env, { required: platform ?? true });
  const dir = join(webDir, '.well-known');
  if (!(await lstat(dir)).isDirectory()) throw new Error('Expected a real .well-known directory');
  for (const [name, expected] of Object.entries(files)) {
    checkDocument(name, readAsset(join(dir, name), maxBytes), expected);
  }
  if (live) {
    for (const [name, expected] of Object.entries(files))
      checkDocument(name, await deployedDocument(origin, name), expected);
  }
}
