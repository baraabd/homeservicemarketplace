import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { createServer } from 'node:tls';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_CHUNK = 64 * 1024;
const MAX_FRAMES = 8192;
const PING = 'zPING\0';
const SCAN = 'zINSTREAM\0';

// Parse incrementally. Never forward a client-selected command or permit a
// second command after the terminating frame, even in the same TLS record.
export class RequestFrames {
  command = '';
  complete = false;
  header = Buffer.alloc(4);
  headerBytes = 0;
  remaining = 0;
  total = 0;
  frames = 0;

  consume(data) {
    let offset = 0;
    const starting = this.command !== SCAN;
    if (this.complete) throw new Error('trailing-data');
    while (this.command !== SCAN && offset < data.length) {
      this.command += String.fromCharCode(data[offset++]);
      if (!PING.startsWith(this.command) && !SCAN.startsWith(this.command))
        throw new Error('unknown-command');
      if (this.command === PING) {
        if (offset !== data.length) throw new Error('trailing-data');
        this.complete = true;
        return Buffer.from(PING);
      }
    }
    if (this.command !== SCAN) return null;
    const payload = data.subarray(offset);
    while (offset < data.length) {
      if (this.complete) throw new Error('trailing-data');
      if (this.remaining) {
        const length = Math.min(this.remaining, data.length - offset);
        this.remaining -= length;
        offset += length;
        continue;
      }
      this.header[this.headerBytes++] = data[offset++];
      if (this.headerBytes !== 4) continue;
      this.headerBytes = 0;
      this.remaining = this.header.readUInt32BE();
      if (this.remaining === 0) {
        if (!this.total) throw new Error('empty-stream');
        this.complete = true;
        continue;
      }
      this.total += this.remaining;
      if (this.remaining > MAX_CHUNK || this.total > MAX_BYTES || ++this.frames > MAX_FRAMES)
        throw new Error('oversize-stream');
    }
    return starting ? Buffer.concat([Buffer.from(SCAN), payload]) : payload;
  }
}

function validReply(command, reply) {
  if (command === PING) return reply === 'PONG\0';
  if (reply === 'stream: OK\0') return true;
  const suffix = ' FOUND\0';
  return reply.endsWith(suffix) && /^stream: [ -~]{1,256}$/u.test(reply.slice(0, -suffix.length));
}

function relay(client, upstream) {
  const request = new RequestFrames();
  const scanner = createConnection(upstream);
  let reply = '';
  const deadline = setTimeout(abort, 60_000).unref();

  function abort() {
    client.destroy();
    scanner.destroy();
    clearTimeout(deadline);
  }
  client.on('close', abort);
  client.on('error', abort);
  client.setTimeout(10_000, abort);
  scanner.on('error', abort);
  scanner.on('drain', () => client.resume());
  client.on('data', (data) => {
    try {
      const validated = request.consume(data);
      if (request.complete) client.setTimeout(0);
      if (validated && !scanner.write(validated)) client.pause();
    } catch {
      abort();
    }
  });
  scanner.on('data', (data) => {
    if (!request.complete || reply.length + data.length > 4096) return abort();
    reply += data.toString('latin1');
  });
  scanner.on('end', () => {
    if (!request.complete || !validReply(request.command, reply)) return abort();
    client.end(reply, 'latin1');
  });
}

export function createGateway(directory, upstream) {
  const server = createServer(
    {
      ca: readFileSync(join(directory, 'ca.pem')),
      cert: readFileSync(join(directory, 'server.pem')),
      key: readFileSync(join(directory, 'server.key')),
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.3',
      handshakeTimeout: 5000,
    },
    (client) => relay(client, upstream),
  );
  server.maxConnections = 32;
  return server;
}

if (import.meta.main) {
  const env = process.env;
  const server = createGateway(env.SCANNER_TLS_DIR || '/run/scanner', {
    host: env.CLAMD_HOST || 'clamav',
    port: Number(env.CLAMD_PORT || 3310),
  });
  server.listen(Number(env.GATEWAY_PORT || 8443), env.GATEWAY_BIND || '0.0.0.0');
}
