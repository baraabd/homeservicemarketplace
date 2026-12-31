import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { PNG } from 'pngjs';
import apps from '../mobile-apps.json' with { type: 'json' };
import { ciIdentity } from './mobile-evidence.mjs';
import { externalPath, readAsset } from './mobile-policy.mjs';
import { webSymbols } from './web-symbols.mjs';

class ReviewError extends Error {}

// One signed binary per platform, with independent review evidence for each role.
const roles = ['seeker', 'provider'];
const channels = { web: 'browser', ios: 'TestFlight', android: 'Play internal' };
const digest = (data) => createHash('sha256').update(data).digest('hex');
const checks = (...names) => Object.fromEntries(names.map((name) => [name, false]));

function billing(role, platform, country) {
  const cases = [
    'fieldServiceSettlement',
    country === 'SA' && platform === 'web' ? 'eligibleWalletOnly' : 'applePayHidden',
  ];
  if (role === 'seeker') cases.push('noDigitalPrompt');
  else if (platform === 'web')
    cases.push('authenticatedFallbackPurchase', 'renewal', 'proofAccepted');
  else {
    cases.push('noExternalCheckout', 'existingEntitlement', 'restore');
    cases.push(country === 'SY' ? 'saleBlocked' : 'storefrontOutcome');
  }
  const result = checks(...cases);
  if ('storefrontOutcome' in result) result.storefrontOutcome = null;
  return result;
}

function roleReview(role, platform, markets) {
  return {
    checks: checks(
      'instantBooking',
      'scheduledBooking',
      'pricingAndQuotes',
      'tracking',
      'chatWithMedia',
      'camera',
      'gps',
      'offlineRetry',
      'accountDeletion',
      'safeAreaAndRtl',
      'reviewScreenshotAttached',
    ),
    markets: Object.fromEntries(
      markets.map((country) => [country, billing(role, platform, country)]),
    ),
  };
}

// The expected matrix comes from independent release inputs, never the submitted checklist.
export function checklist(sourceSha, build, markets) {
  if (
    !/^[a-f0-9]{40}$/u.test(sourceSha ?? '') ||
    !/^[1-9]\d{0,9}$/u.test(build ?? '') ||
    Number(build) > 2100000000 ||
    !Array.isArray(markets) ||
    markets.length < 2 ||
    !markets.includes('SY') ||
    markets.some((c) => !/^[A-Z]{2}$/u.test(c)) ||
    new Set(markets).size !== markets.length
  )
    throw new ReviewError(
      'Expected source SHA, build number, SY and at least one other target market',
    );
  const accounts = {};
  for (const role of roles) {
    accounts[role] = {
      vaultRef: null,
      loginAfterRestart: false,
      privateStoreAccessAttached: false,
    };
  }
  const targets = {};
  for (const { id, surface } of apps) {
    for (const [platform, channel] of Object.entries(channels)) {
      targets[surface + '-' + platform] = {
        channel,
        device: null,
        os: null,
        candidateMatchesSourceAndBuild: false,
        ...(platform === 'web'
          ? {}
          : { appId: id, physicalDevice: false, runId: null, attempt: null, manifestSha256: null }),
        sameAccountOnboarding: false,
        roleSwitching: false,
        roles: Object.fromEntries(roles.map((role) => [role, roleReview(role, platform, markets)])),
      };
    }
  }
  return {
    schema: 2,
    sourceSha,
    build,
    markets,
    approvedBy: null,
    accounts,
    targets,
    reviewNotesAttached: false,
  };
}

const ciNumber = /^[1-9]\d{0,19}$/u;
const labels = {
  runId: ciNumber,
  attempt: ciNumber,
  manifestSha256: /^[a-f0-9]{64}$/u,
  storefrontOutcome: /^(?:purchase-renew-cancel-refund|excluded-sale-blocked)$/u,
  approvedBy: /^[a-zA-Z0-9._-]{2,80}$/u,
  vaultRef: /^vault:\/\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)+$/u,
  device: /^(?!.*(?:simulator|emulator|virtual|sdk_gphone|generic))[^\r\n]{3,100}$/iu,
  os: /^(?=.*\d)[^\r\n]{3,100}$/u,
};

function verifyFields(expected, actual, path = 'review', field = '') {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if (
      !actual ||
      typeof actual !== 'object' ||
      !isDeepStrictEqual(Object.keys(actual).sort(), Object.keys(expected).sort())
    )
      throw new ReviewError('Missing or unexpected fields in ' + path);
    for (const [key, value] of Object.entries(expected))
      verifyFields(value, actual[key], path + '.' + key, key);
    return;
  }
  const ok =
    expected === null
      ? typeof actual === 'string' && actual === actual.trim() && labels[field].test(actual)
      : isDeepStrictEqual(actual, expected === false ? true : expected);
  if (!ok) throw new ReviewError('Unverified release field ' + path);
}

// Read the signed build's identity and web entry point without extracting archive paths.
// Signature and version checks remain the responsibility of the release builders.
const inspect = `
import io, json, plistlib, sys, zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    prefix = sys.argv[1]
    if len(archive.namelist()) != len(set(archive.namelist())):
        raise ValueError()
    def read(name):
        info = archive.getinfo(prefix + name)
        if not 0 < info.file_size <= 1024 * 1024:
            raise ValueError()
        return archive.read(info)
    if prefix and json.loads(read('capacitor.config.json'))['appId'] != sys.argv[2]:
        raise ValueError()
    if b'<html' not in read('public/index.html' if prefix else 'index.html').lower():
        raise ValueError()
    if prefix == 'Payload/App.app/':
        info = plistlib.loads(read('Info.plist'))
        if info['CFBundleIdentifier'] != sys.argv[2] or info['CFBundleVersion'] != sys.argv[3]:
            raise ValueError()
        if not archive.getinfo(prefix + 'App').file_size:
            raise ValueError()
    if prefix == 'base/assets/':
        for name in ['BundleConfig.pb', 'base/manifest/AndroidManifest.xml', 'base/dex/classes.dex']:
            if not archive.getinfo(name).file_size:
                raise ValueError()
`;

function candidate(bytes, prefix = '', id = '', build = '') {
  const result = spawnSync('python3', ['-I', '-c', inspect, prefix, id, build], {
    input: bytes,
    timeout: 30000,
    killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH },
  });
  if (result.status !== 0) throw new ReviewError('Invalid candidate archive or missing Python 3');
}

function screenshot(bytes, seen) {
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (Math.min(width, height) < 320 || width * height > 20000000)
    throw new ReviewError('Invalid screenshot dimensions');
  const { data } = PNG.sync.read(bytes);
  const pixels = digest(data);
  if (seen.has(pixels) || !data.some((x, i) => x !== data[i % 4]))
    throw new ReviewError('Duplicate or empty screenshot');
  seen.add(pixels);
}

// The reviewer copies the run identity and receipt digest from the trusted signing job.
// A passing simulator, a retry or another app's distribution cannot substitute for it.
function verifyDistribution(manifest, review, surface, platform, artifact) {
  const target = review.targets[surface + '-' + platform];
  const identity = ciIdentity(
    {
      GITHUB_SHA: review.sourceSha,
      GITHUB_RUN_ID: target.runId,
      GITHUB_RUN_ATTEMPT: target.attempt,
    },
    surface,
  );
  const symbols = [webSymbols, platform === 'ios' ? 'dSYMs.zip' : 'mapping.txt'];
  if (
    manifest.schema !== 1 ||
    manifest.status !== 'passed' ||
    manifest.stage !== 'distribution' ||
    manifest.sourceSha !== review.sourceSha ||
    manifest.platform !== platform ||
    Object.entries(identity).some(([field, value]) => manifest[field] !== value) ||
    manifest[platform]?.versionCode !== Number(review.build) ||
    manifest.ios?.signing === 'simulator-only' ||
    manifest.simulator ||
    !isDeepStrictEqual(manifest.distribution, artifact) ||
    symbols.some((name) => {
      const file = manifest.files?.[name];
      return (
        !Number.isSafeInteger(file?.bytes) ||
        file.bytes <= 0 ||
        !labels.manifestSha256.test(file.sha256 ?? '')
      );
    })
  )
    throw new ReviewError('Distribution manifest mismatch for ' + surface + ' ' + platform);
}

export function reviewDigest(directory, expected) {
  const root = externalPath({ directory }, 'directory', true);
  const hashes = {};
  function evidence(file, limit) {
    const bytes = readAsset(join(root, file), limit);
    hashes[file] = digest(bytes);
    return bytes;
  }
  const review = JSON.parse(evidence('review.json', 1024 * 1024));
  verifyFields(expected, review);
  if (new Set(Object.values(review.accounts).map((a) => a.vaultRef)).size !== roles.length)
    throw new ReviewError('Separate review account references required');
  const notes = evidence('review-notes.md', 65536).toString('utf8');
  if (!notes.trim() || /(?:password|bearer|otp|token|secret)\s*[:=]/iu.test(notes))
    throw new ReviewError('Missing or unsafe review notes');
  const seen = new Set();
  for (const platform of Object.keys(channels)) {
    for (const role of roles)
      screenshot(evidence(role + '-' + platform + '.png', 16 * 1024 * 1024), seen);
  }
  const limit = 512 * 1024 * 1024;
  candidate(evidence('web.zip', limit));
  for (const { id, surface } of apps) {
    for (const platform of ['ios', 'android']) {
      const ios = platform === 'ios';
      const target = surface + '-' + platform;
      const filename = target + '.manifest.json';
      const receipt = evidence(filename, 128 * 1024);
      if (hashes[filename] !== review.targets[target].manifestSha256)
        throw new ReviewError('Untrusted distribution manifest for ' + target);
      const archive = surface + (ios ? '.ipa' : '.aab');
      const bytes = evidence(archive, limit);
      verifyDistribution(JSON.parse(receipt), review, surface, platform, {
        bytes: bytes.length,
        sha256: hashes[archive],
      });
      candidate(bytes, ios ? 'Payload/App.app/' : 'base/assets/', id, expected.build);
    }
  }
  return digest(JSON.stringify(hashes));
}

export function releaseGate(args, approvedDigest) {
  const [directory, sourceSha, build, markets, mode] = args;
  const expected = checklist(sourceSha, build, markets?.split(','));
  if (args.length === 5 && mode === '--template') {
    const root = externalPath({ directory }, 'directory', true);
    writeFileSync(join(root, 'review.json'), JSON.stringify(expected, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    return 'Incomplete review checklist created. Release remains blocked.';
  }
  const seal = args.length === 5 && mode === '--seal';
  if (!seal && (args.length !== 4 || !/^[a-f0-9]{64}$/u.test(approvedDigest ?? '')))
    throw new ReviewError('Expected independent MOBILE_REVIEW_SHA256 approval');
  const sha256 = reviewDigest(directory, expected);
  if (seal) return sha256;
  if (sha256 !== approvedDigest)
    throw new ReviewError('Evidence differs from the approved release');
  return 'Approved review evidence verified for ' + sourceSha + ' build ' + build;
}

if (import.meta.main) {
  try {
    console.log(releaseGate(process.argv.slice(2), process.env.MOBILE_REVIEW_SHA256));
  } catch (error) {
    // Limit output to known gate messages. Never echo filesystem or JSON errors.
    console.error(
      error instanceof ReviewError ? error.message : 'Release evidence unavailable or invalid',
    );
    process.exitCode = 1;
  }
}
