import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { createSecureContext, type ConnectionOptions } from 'node:tls';

export const LOCAL_SCANNER_IDENTITY = 'scan.hsm.test';

export function onlineScannerOptions(
  host: string,
  directory: string | undefined,
  runtime?: { NODE_ENV?: unknown; APP_ENV?: unknown },
): ConnectionOptions {
  // A reserved DNS identity keeps SNI and certificate verification identical
  // to the online gateway, without modifying the developer's hosts file.
  const localGateway = host.toLowerCase() === LOCAL_SCANNER_IDENTITY;
  if (localGateway && (runtime?.NODE_ENV !== 'development' || runtime.APP_ENV !== 'dev')) {
    throw new Error('The local ClamAV gateway is restricted to development.');
  }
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
    return {
      ...(localGateway ? { host: '127.0.0.1' } : {}),
      servername: host,
      secureContext,
      rejectUnauthorized: true,
    };
  } catch {
    // Never log system paths or the contents of a malformed key.
    throw new Error('Check the online ClamAV client certificate, key and CA in CLAMAV_TLS_DIR.');
  }
}
