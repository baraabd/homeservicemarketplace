'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createRequire } = require('node:module');
const path = require('node:path');
const { ROOT } = require('../runtime/toolchain.cjs');
const { missingApiOutputs, prepareApiCache } = require('./preflight.cjs');

const dist = path.join(ROOT, 'apps/api/dist');
const controller = 'modules/annual-plans/annual-sandbox.controller.js';
const service = 'modules/annual-plans/annual-sandbox.service.js';
const schema = 'config/env.schema.js';

async function main() {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || !['verify', 'simulate-missing-output'].includes(mode))
    throw new Error('Invalid mode');
  assert.deepEqual(await missingApiOutputs(), [], 'All compiled API modules must exist');
  if (mode === 'verify') {
    require(path.join(dist, schema));
    require(path.join(dist, 'config/env.validation.js'));
    const fromController = createRequire(path.join(dist, controller));
    assert.equal(fromController.resolve('./annual-sandbox.service'), path.join(dist, service));
    console.log('PASS compiled API configuration loads and the annual sandbox service resolves');
    return;
  }
  // Fault injection is restricted to a disposable CI checkout after a real
  // development compile. No user data, migrations or .env files are removed.
  assert.equal(process.env.CI, 'true', 'Fault injection requires a disposable CI checkout');
  const cache = path.join(ROOT, 'apps/api/.cache/api-dev.tsbuildinfo');
  await fs.access(cache);
  await fs.unlink(path.join(dist, service));
  const diagnostic = await prepareApiCache(ROOT, false);
  assert.deepEqual(diagnostic.missing, [service]);
  assert.equal(diagnostic.cacheNeedsRepair, true);
  await fs.access(cache);
  await fs.access(path.join(dist, controller));

  await fs.unlink(path.join(dist, schema));
  const result = await prepareApiCache();
  assert.equal(result.cacheRemoved, true);
  assert.deepEqual(result.missing, [schema, service]);
  console.log('PASS missing service and schema invalidate only the development build cache');
}
main().catch(() => {
  console.error('FAIL real API emission regression check');
  process.exitCode = 1;
});
