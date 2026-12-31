import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureIOSPrompts } from './mobile-permissions.mjs';

test('unified iOS template describes both roles in Arabic and English', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bamrak-permissions-'));
  const template = fileURLToPath(
    new URL('../node_modules/@capacitor/cli/assets/ios-spm-template.tar.gz', import.meta.url),
  );
  const read = (path) => readFileSync(join(dir, path), 'utf8');
  try {
    execFileSync('tar', [
      '-xzf',
      template,
      '-C',
      dir,
      'App/App/Info.plist',
      'App/App.xcodeproj/project.pbxproj',
    ]);
    configureIOSPrompts(dir, (path, pattern, replacement) => {
      const original = read(path);
      assert.equal(original.match(pattern)?.length, 1, path);
      writeFileSync(join(dir, path), original.replace(pattern, replacement));
    });
    const project = read('App/App.xcodeproj/project.pbxproj');
    assert.match(project, /InfoPlist\.strings in Resources/);
    const declarations = read('App/App/Info.plist');
    assert.match(declarations, /service address.*booked customer/);
    assert.match(declarations, /service request.*identity document/);
    assert.match(declarations, /NSMicrophoneUsageDescription/);
    assert.doesNotMatch(declarations, /UIBackgroundModes/);
    for (const lang of ['en', 'ar']) {
      const file = lang + '.lproj/InfoPlist.strings';
      assert.ok(project.includes(file));
      const values = read('App/App/' + file);
      for (const [, key] of declarations.matchAll(/<key>(NS\w+UsageDescription)<\/key>/g)) {
        assert.ok(values.includes('"' + key + '" = "'));
      }
      assert.match(values, lang === 'ar' ? /الميكروفون/ : /microphone/);
      assert.match(
        values,
        lang === 'ar' ? /طلب الخدمة.*مستند الهوية/ : /service request.*identity document/,
      );
      assert.match(
        values,
        lang === 'ar' ? /عنوان الخدمة.*عميل الحجز/ : /service address.*booked customer/,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
