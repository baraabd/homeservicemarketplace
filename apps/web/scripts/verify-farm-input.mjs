import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import apps from '../mobile-apps.json' with { type: 'json' };
import { ciIdentity, fingerprintFile } from './mobile-evidence.mjs';
import { readAsset } from './mobile-policy.mjs';
import { verifyUniversalApk } from './device-packages.mjs';

// The digest comes from the build job output, independently of the files
// downloaded from the artifact store. Check it before requesting OIDC tokens.
export function verifyFarmInput(dir, surface, env, verify = verifyUniversalApk) {
  const run = ciIdentity(env, surface);
  const bytes = readAsset(join(dir, 'manifest.json'), 128 * 1024);
  if (createHash('sha256').update(bytes).digest('hex') !== env.MOBILE_MANIFEST_SHA256)
    throw new Error('Untrusted build manifest');
  const data = JSON.parse(bytes);
  if (
    data.schema !== 1 ||
    data.platform !== 'android' ||
    data.status !== 'passed' ||
    data.sourceSha !== run.sha ||
    Object.entries(run).some(([key, value]) => data[key] !== value)
  )
    throw new Error('Wrong CI run, attempt, source, role or result');
  for (const name of ['mapping.txt', 'universal.apk']) {
    if (!isDeepStrictEqual(fingerprintFile(join(dir, name)), data.files[name]))
      throw new Error('Unexpected artifact digest for ' + name);
  }
  verify({
    env,
    apk: join(dir, 'universal.apk'),
    app: apps.find((a) => a.surface === surface),
    versionCode: data.android.versionCode,
    sdkVersion: data.extract.spec.sdkVersion,
    certificateChain: data.integrity.certificateChain,
  });
}
if (import.meta.main) verifyFarmInput(process.argv[2], process.argv[3], process.env);
