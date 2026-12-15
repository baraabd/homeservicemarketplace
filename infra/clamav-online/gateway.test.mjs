import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connect } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { createGateway, RequestFrames } from './gateway.mjs';

const ping = Buffer.from('zPING\0');
const scan = Buffer.from('zINSTREAM\0');
function length(value) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(value);
  return size;
}
const sample = Buffer.concat([scan, length(3), Buffer.from('abc'), length(0)]);

test('commands, headers and content can cross TLS records', () => {
  for (const packet of [ping, sample]) {
    const parser = new RequestFrames();
    const parts = Array.from(packet, (byte) => parser.consume(Buffer.from([byte]))).filter(Boolean);
    assert.deepEqual(Buffer.concat(parts), packet);
    assert.equal(parser.complete, true);
    assert.throws(() => parser.consume(ping), /trailing-data/);
  }
});

test('rejects unknown commands, empty scans, pipelining, excessive chunks and totals', () => {
  for (const packet of [
    Buffer.from('zVERSION\0'),
    Buffer.concat([ping, scan]),
    Buffer.concat([scan, length(0)]),
    Buffer.concat([sample, ping]),
    Buffer.concat([scan, length(65537)]),
  ])
    assert.throws(() => new RequestFrames().consume(packet));
  const parser = new RequestFrames();
  parser.consume(scan);
  const chunk = Buffer.concat([length(65536), Buffer.alloc(65536)]);
  for (let i = 0; i < 400; i++) parser.consume(chunk);
  assert.throws(() => parser.consume(length(1)), /oversize-stream/);
  const fragmented = new RequestFrames();
  fragmented.consume(scan);
  const tiny = Buffer.concat([length(1), Buffer.from('a')]);
  for (let i = 0; i < 8192; i++) fragmented.consume(tiny);
  assert.throws(() => fragmented.consume(tiny), /oversize-stream/);
});

test('mTLS is mandatory and the gateway relays only matching, complete replies', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hsm-mtls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('./generate-certs.sh', import.meta.url));
  const servername = 'scanner.example.test';
  const pki = join(dir, 'pki');
  execFileSync('bash', [script, servername, pki], { stdio: 'pipe' });
  assert.throws(() => execFileSync('bash', [script, servername, pki], { stdio: 'pipe' }));
  const host = '127.0.0.1';
  const requests = [];
  let verdict = 'PONG\0';
  const scanner = createServer((socket) => {
    const chunks = [];
    socket.on('data', (data) => {
      chunks.push(data);
      const request = Buffer.concat(chunks);
      if (request.equals(ping) || request.equals(sample)) {
        requests.push(request);
        socket.end(verdict);
      }
    });
  });
  scanner.listen(0, host);
  await once(scanner, 'listening');
  t.after(() => scanner.close());
  const gateway = createGateway(join(pki, 'server'), { host, port: scanner.address().port });
  gateway.listen(0, host);
  await once(gateway, 'listening');
  t.after(() => gateway.close());
  const read = (file) => readFileSync(join(pki, 'client', file));

  async function send(packet, options = {}) {
    const socket = connect({
      host,
      servername,
      port: gateway.address().port,
      ca: read('ca.pem'),
      cert: read('client.pem'),
      key: read('client.key'),
      ...options,
    });
    socket.setTimeout(3000, () => socket.destroy(new Error('timeout')));
    socket.once('secureConnect', () => socket.write(packet));
    let response = '';
    for await (const data of socket) response += data.toString();
    return response;
  }
  await assert.rejects(send(ping, { key: undefined, cert: undefined }), /certificate required/i);
  await assert.rejects(send(ping, { servername: 'other.example.test' }), /altnames/i);
  await assert.rejects(send(ping, { maxVersion: 'TLSv1.2' }), /protocol version/i);
  assert.equal(await send(Buffer.from('zVERSION\0')), '');
  assert.deepEqual(requests, []);
  assert.equal(await send(ping), verdict);
  for (const reply of ['stream: OK\0', 'stream: Fixture FOUND\0']) {
    verdict = reply;
    assert.equal(await send(sample), verdict);
  }
  for (const invalid of ['PONG\0', 'stream: OK', 'stream: OK\0extra', 'x'.repeat(4097)]) {
    verdict = invalid;
    assert.equal(await send(sample), '');
  }
  scanner.close();
  await once(scanner, 'close');
  assert.equal(await send(sample), '');
});
