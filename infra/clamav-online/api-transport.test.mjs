import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import dns from 'node:dns';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createGateway } from './gateway.mjs';
import { ClamAvMalwareScanner } from '../../apps/api/dist/modules/provider/verification/media/clamav-scanner.adapter.js';

for (const host of ['scan.example.test', 'scan.hsm.test']) {
  test(
    'compiled API authenticates ' + host + ' for PING and scanning without a TCP fallback',
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'hsm-scan-client-'));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const pki = join(dir, 'keys');
      const loopback = '127.0.0.1';
      const script = fileURLToPath(new URL('./generate-certs.sh', import.meta.url));
      execFileSync('bash', [script, host, pki], { stdio: 'pipe' });
      const probes = [];
      const peer = createServer((socket) => {
        let request = Buffer.alloc(0);
        socket.on('data', (chunk) => {
          request = Buffer.concat([request, chunk]);
          if (request.equals(Buffer.from('zPING\0'))) {
            probes.push('ping');
            socket.end('PONG\0');
          } else if (request.equals(Buffer.from('zINSTREAM\0\0\0\0\x03abc\0\0\0\0'))) {
            probes.push('scan');
            socket.end('stream: OK\0');
          }
        });
      });
      peer.listen(0, loopback);
      await once(peer, 'listening');
      t.after(() => peer.close());
      const gateway = createGateway(join(pki, 'server'), {
        host: loopback,
        port: peer.address().port,
      });
      gateway.listen(0, loopback);
      await once(gateway, 'listening');
      t.after(() => gateway.close());
      t.mock.method(dns, 'lookup', (name, options, resolve) => {
        assert.ok(['scan.example.test', 'wrong.example.test'].includes(name));
        if (options.all) resolve(null, [{ address: loopback, family: 4 }]);
        else resolve(null, loopback, 4);
      });
      const scanner = (name, env = {}) => {
        const settings = {
          ...env,
          STORAGE_DRIVER: 'b2',
          CLAMAV_HOST: name,
          CLAMAV_PORT: gateway.address().port,
          CLAMAV_TLS_DIR: join(pki, 'client'),
          CLAMAV_TIMEOUT_MS: 3000,
        };
        return new ClamAvMalwareScanner({ get: (key) => settings[key] });
      };
      if (host === 'scan.hsm.test') {
        for (const env of [
          {},
          { NODE_ENV: 'development' },
          { NODE_ENV: 'production', APP_ENV: 'dev' },
          { NODE_ENV: 'development', APP_ENV: 'staging' },
          { NODE_ENV: 'test', APP_ENV: 'test' },
        ])
          assert.throws(() => scanner(host, env), /restricted to development/);
      }
      const client = scanner(
        host,
        host === 'scan.hsm.test' ? { NODE_ENV: 'development', APP_ENV: 'dev' } : {},
      );
      const input = { assetId: 'fixture', bytes: Buffer.from('abc') };
      assert.equal(await client.ping(AbortSignal.timeout(3000)), 'PONG\0');
      assert.equal((await client.scan(input)).state, 'CLEAN');
      assert.equal((await scanner('wrong.example.test').scan(input)).state, 'FAILED');
      assert.deepEqual(probes, ['ping', 'scan']);
    },
  );
}
