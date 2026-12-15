import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { createSecureContext, type ConnectionOptions } from 'node:tls';

export function onlineScannerOptions(
  host: string,
  directory: string | undefined,
): ConnectionOptions {
  // Use one DNS identity for addressing, SNI and certificate verification.
  if (
    !directory ||
    !isAbsolute(directory) ||
    host.length > 253 ||
    !host.includes('.') ||
    isIP(host) ||
    /(?:^|\.)(?:localhost|local)$/iu.test(host) ||
    host.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label)) ||
    !/[a-z]/iu.test(host.split('.').at(-1) ?? '')
  ) {
    throw new Error('Online ClamAV requires a remote DNS name and an absolute CLAMAV_TLS_DIR.');
  }
  try {
    const secureContext = createSecureContext({
      minVersion: 'TLSv1.3',
      ca: readFileSync(join(directory, 'ca.pem')),
      cert: readFileSync(join(directory, 'client.pem')),
      key: readFileSync(join(directory, 'client.key')),
    });
    return { servername: host, secureContext, rejectUnauthorized: true };
  } catch {
    // Never log system paths or the contents of a malformed key.
    throw new Error('Check the online ClamAV client certificate, key and CA in CLAMAV_TLS_DIR.');
  }
}
