import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PNG } from 'pngjs';
import apps from '../mobile-apps.json' with { type: 'json' };
import { ciIdentity, fingerprintFile } from './mobile-evidence.mjs';
import { webSymbols } from './web-symbols.mjs';
import { releaseGate } from './release-readiness.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-acceptance-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const args = [dir, 'a'.repeat(40), '21', 'SY,SA,AE'];
  const file = (name) => join(dir, name);
  releaseGate([...args, '--template']);
  const review = JSON.parse(readFileSync(file('review.json'), 'utf8'));
  const save = () => writeFileSync(file('review.json'), JSON.stringify(review));
  const seal = () => releaseGate([...args, '--seal']);
  return { review, args, file, save, seal };
}

// Synthetic test data exists only under tmpdir. The release service has no fixture mode.
function completed(t) {
  const data = fixture(t);
  const { review, save } = data;
  function sign(record) {
    for (const [k, v] of Object.entries(record)) {
      if (v === false) record[k] = true;
      else if (k === 'storefrontOutcome') record[k] = 'purchase-renew-cancel-refund';
      else if (v && typeof v === 'object') sign(v);
    }
  }
  sign(review);
  review.approvedBy = 'fixture';
  for (const role of Object.keys(review.accounts))
    review.accounts[role].vaultRef = 'vault://qa/' + role;
  for (const item of Object.values(review.targets)) {
    item.device = 'test device';
    item.os = 'test OS 1';
    if (item.appId)
      Object.assign(item, { runId: '306', attempt: '2', manifestSha256: '0'.repeat(64) });
  }
  save();
  return data;
}

function writeReceipt({ file, review, save }, key, receipt) {
  const name = file(key + '.manifest.json');
  writeFileSync(name, JSON.stringify(receipt));
  review.targets[key].manifestSha256 = fingerprintFile(name).sha256;
  save();
}

function attachments(data) {
  const { file, review } = data;
  writeFileSync(file('review-notes.md'), 'Demo review steps');
  let i = 0;
  for (const role of ['seeker', 'provider']) {
    for (const platform of ['web', 'ios', 'android']) {
      const png = new PNG({ width: 320, height: 640 });
      png.data.fill(255);
      png.data[0] = ++i;
      writeFileSync(file(role + '-' + platform + '.png'), PNG.sync.write(png));
    }
  }
  execFileSync(
    'python3',
    [
      '-I',
      '-c',
      `
import json, plistlib, sys, zipfile
with zipfile.ZipFile('web.zip', 'w') as f:
    f.writestr('index.html', '<html></html>')
for app in json.loads(sys.argv[1]):
    for suffix, prefix in [('.ipa', 'Payload/App.app/'), ('.aab', 'base/assets/')]:
        with zipfile.ZipFile(app['surface'] + suffix, 'w') as f:
            f.writestr(prefix+'public/index.html', '<html></html>')
            f.writestr(prefix+'capacitor.config.json', json.dumps({'appId': app['id']}))
            if suffix == '.ipa':
                f.writestr(prefix+'Info.plist', plistlib.dumps({'CFBundleIdentifier': app['id'], 'CFBundleVersion': '21'}))
                f.writestr(prefix+'App', 'test')
            else:
                for name in ['BundleConfig.pb', 'base/manifest/AndroidManifest.xml', 'base/dex/classes.dex']:
                    f.writestr(name, 'test')
`,
      JSON.stringify(apps),
    ],
    { cwd: file('.') },
  );
  for (const { surface } of apps) {
    for (const platform of ['ios', 'android']) {
      const ios = platform === 'ios';
      const symbols = { bytes: 42, sha256: 'b'.repeat(64) };
      writeReceipt(data, surface + '-' + platform, {
        ...ciIdentity(
          { GITHUB_SHA: review.sourceSha, GITHUB_RUN_ID: '306', GITHUB_RUN_ATTEMPT: '2' },
          surface,
        ),
        schema: 1,
        status: 'passed',
        stage: 'distribution',
        sourceSha: review.sourceSha,
        platform,
        [platform]: { versionCode: Number(review.build) },
        files: { [webSymbols]: symbols, [ios ? 'dSYMs.zip' : 'mapping.txt']: symbols },
        distribution: fingerprintFile(file(surface + (ios ? '.ipa' : '.aab'))),
      });
    }
  }
}

test('templates fail closed, bind independent inputs and cannot overwrite a review', (t) => {
  const { args, seal, review } = fixture(t);
  assert.throws(seal, /approvedBy/);
  assert.throws(() => releaseGate(args), /approval/);
  assert.throws(() => releaseGate([...args, '--template']), /EEXIST/);
  for (const markets of ['SA,AE', 'SY,SY', 'SY', 'SY,aa'])
    assert.throws(() => releaseGate([...args.slice(0, 3), markets, '--template']), /target market/);
  assert.equal(review.schema, 2);
  assert.deepEqual(Object.keys(review.targets), ['unified-web', 'unified-ios', 'unified-android']);
  assert.deepEqual(Object.keys(review.accounts), ['seeker', 'provider']);
  for (const target of Object.values(review.targets)) {
    assert.equal(target.sameAccountOnboarding, false);
    assert.equal(target.roleSwitching, false);
    assert.equal(target.roles.seeker.markets.SY.noDigitalPrompt, false);
    assert.equal(target.roles.provider.checks.accountDeletion, false);
    if (target.channel === 'browser') {
      assert.equal(target.roles.provider.markets.SY.authenticatedFallbackPurchase, false);
    } else {
      assert.equal(target.appId, 'com.bamrak.client');
      assert.equal(target.roles.provider.markets.SY.saleBlocked, false);
      assert.equal(target.roles.provider.markets.SA.storefrontOutcome, null);
    }
  }
});

test('missing checks, simulator runs, unknown fields and incomplete regional tests all block approval', (t) => {
  const { review, save, seal } = completed(t);
  const target = review.targets['unified-ios'];
  const { seeker, provider } = target.roles;
  for (const [object, key, bad] of [
    [target, 'physicalDevice', false],
    [target, 'device', 'iPhone Simulator'],
    [target, 'sameAccountOnboarding', false],
    [target, 'roleSwitching', false],
    [target.roles, 'provider', undefined],
    [seeker.checks, 'accountDeletion', undefined],
    [provider.checks, 'camera', false],
    [seeker.markets.SY, 'noDigitalPrompt', false],
    [provider.markets.SY, 'saleBlocked', false],
    [provider.markets, 'AE', undefined],
    [provider.markets.SY, 'applePayHidden', false],
    [provider.markets.SA, 'storefrontOutcome', 'skipped'],
    [review.targets['unified-web'].roles.provider.markets.SY, 'proofAccepted', false],
    [review.accounts.seeker, 'loginAfterRestart', false],
    [review.accounts.seeker, 'password', 'unwanted'],
    [review.accounts.seeker, 'vaultRef', review.accounts.provider.vaultRef],
  ]) {
    const original = object[key];
    object[key] = bad;
    save();
    assert.throws(seal, /Unverified|fields|Separate review/);
    object[key] = original;
  }
});

test('an approval covers one exact reviewed set, including role evidence and both native binaries', (t) => {
  const data = completed(t);
  const { args, file, seal } = data;
  assert.throws(seal, /ENOENT/);
  attachments(data);
  const digest = seal();
  assert.match(releaseGate(args, digest), /Approved/);
  assert.throws(
    () => releaseGate([args[0], 'b'.repeat(40), ...args.slice(2)], digest),
    /sourceSha/,
  );
  assert.throws(() => releaseGate([args[0], args[1], '22', args[3]], digest), /build/);
  data.review.build = '22';
  data.save();
  assert.throws(
    () => releaseGate([args[0], args[1], '22', args[3], '--seal']),
    /Distribution manifest/,
  );
  data.review.build = '21';
  data.save();
  writeFileSync(file('review-notes.md'), 'Different notes');
  assert.throws(() => releaseGate(args, digest), /differs/);
  copyFileSync(file('unified.aab'), file('unified.ipa'));
  assert.throws(seal, /Distribution manifest/);
  copyFileSync(file('provider-web.png'), file('provider-ios.png'));
  assert.throws(seal, /Duplicate/);
  writeFileSync(file('provider-ios.png'), 'Not a valid screenshot');
  assert.throws(seal);
});

test('approved releases reject substituted receipts, simulator evidence and another CI attempt', (t) => {
  const data = completed(t);
  const { file, seal } = data;
  attachments(data);
  const key = 'unified-ios';
  const name = file(key + '.manifest.json');
  const current = JSON.parse(readFileSync(name));
  writeFileSync(name, '{}');
  assert.throws(seal, /Untrusted distribution/);
  for (const patch of [
    { sourceSha: 'b'.repeat(40) },
    { runId: '307' },
    { attempt: '3' },
    { platform: 'android' },
    { appId: 'com.bamrak.professional' },
    { surface: 'seeker' },
    { surface: 'provider' },
    { stage: 'installation' },
    { status: 'failed' },
    { files: {} },
    { ios: { versionCode: 21, signing: 'simulator-only' } },
    { distribution: { ...current.distribution, bytes: 1 } },
  ]) {
    writeReceipt(data, key, { ...current, ...patch });
    assert.throws(seal, /Distribution manifest/);
  }
});
