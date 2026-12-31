import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recentIncident, smokeSimulator } from './device-ios.mjs';

function fixture({ bootError, installError, deleteError, restart } = {}) {
  const uuid = '11111111-2222-3333-4444-555555555555';
  const calls = [];
  const pauses = [];
  const app = { surface: 'unified', id: 'com.bamrak.client' };
  const report = { stage() {}, log() {}, keep() {} };
  const phone = { model: 'iPhone', runtime: 'iOS' };
  const tools = {
    sim([command, target], timeout) {
      calls.push(command);
      if (command === 'create') return uuid;
      assert.equal(target, uuid);

      if (command === 'bootstatus') {
        assert.ok(timeout > 0 && timeout <= 600000);
        if (bootError) throw bootError;
      }
      if (command === 'install') {
        assert.ok(timeout > 90000 && timeout <= 300000);
        if (installError) throw installError;
      }
      if (command === 'launch') {
        assert.ok(timeout > 0 && timeout <= 120000);
        return app.id + ': 1234';
      }
      if (command === 'delete' && deleteError) throw deleteError;
      return '';
    },
    run(binary, args) {
      assert.equal(binary, '/bin/ps');
      assert.ok(args.includes('1234'));
      return (restart && pauses.length ? 'later' : 'earlier') + ' /App.app/App';
    },
    async sleep(ms) {
      pauses.push(ms);
    },
  };
  return {
    calls,
    pauses,
    smoke: () => smokeSimulator({ app, phone, report, bundle: 'App.app', dir: '.' }, tools),
  };
}

test('simulator boot failure survives a concurrent cleanup failure', async () => {
  const bootError = new Error('boot timeout');
  const { calls, smoke } = fixture({ bootError, deleteError: new Error('delete timeout') });
  await assert.rejects(smoke, (error) => error === bootError);
  assert.deepEqual(calls, ['create', 'bootstatus', 'shutdown', 'delete']);
});

test('a relaunched iOS process fails the test and still collects evidence and cleans up', async () => {
  const { calls, smoke } = fixture({ restart: true });
  await assert.rejects(smoke, /restarted/);
  assert.deepEqual(calls.slice(-3), ['io', 'shutdown', 'delete']);
});

test('a stable iOS process must survive the entire observation period and cleanup', async () => {
  const { calls, pauses, smoke } = fixture();
  await smoke();
  assert.equal(
    pauses.reduce((sum, ms) => sum + ms, 0),
    12000,
  );
  assert.deepEqual(calls, [
    'create',
    'bootstatus',
    'install',
    'launch',
    'io',
    'shutdown',
    'delete',
  ]);
  await assert.rejects(
    fixture({ deleteError: new Error('delete timeout') }).smoke,
    /delete timeout/,
  );
});

test('simulator incidents must be new and match both the bundle and launched process', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ios-diagnostic-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = 'com.bamrak.client';
  const text = '{}\n' + JSON.stringify({ pid: 42, bundleInfo: { CFBundleIdentifier: id } });
  writeFileSync(join(dir, 'App-2026.ips'), text);
  assert.equal(recentIncident(dir, id, '42', 0), text);
  assert.equal(recentIncident(dir, id, '42', Date.now() + 10000), undefined);
  assert.equal(recentIncident(dir, id, '39', 0), undefined);
  assert.equal(recentIncident(dir, 'com.bamrak.professional', '42', 0), undefined);
});

test('a timed-out simulator install still fails, captures evidence and deletes the private device', async () => {
  const installError = new Error('install timeout');
  const { calls, smoke } = fixture({ installError });
  await assert.rejects(smoke, (error) => error === installError);
  assert.deepEqual(calls, ['create', 'bootstatus', 'install', 'io', 'shutdown', 'delete']);
});
