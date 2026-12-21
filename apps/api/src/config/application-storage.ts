import { onlineScannerOptions } from './online-clamav';

function developmentScanner(raw: Record<string, unknown>) {
  const host = String(raw.CLAMAV_HOST ?? '').trim();
  const directory = String(raw.CLAMAV_TLS_DIR ?? '').trim();
  const port = Number(raw.CLAMAV_PORT || 443);
  const timeout = Number(raw.CLAMAV_TIMEOUT_MS ?? 30000);
  // Validate local key material without probing the network at boot. An
  // offline but correctly configured gateway must recover without a restart.
  if (
    host &&
    directory &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535 &&
    Number.isSafeInteger(timeout) &&
    timeout > 0 &&
    timeout <= 2147483647
  ) {
    try {
      onlineScannerOptions(host, directory, { NODE_ENV: raw.NODE_ENV, APP_ENV: raw.APP_ENV });
      return {
        EVIDENCE_SCANNER_DRIVER: 'clamav',
        EVIDENCE_SCAN_WORKER_ENABLED: 'true',
        CLAMAV_HOST: host,
        CLAMAV_TLS_DIR: directory,
        CLAMAV_PORT: String(port),
      };
    } catch {
      // Invalid or unreadable mTLS credentials. Never switch to bare TCP.
    }
  }
  return {
    EVIDENCE_SCANNER_DRIVER: 'none',
    EVIDENCE_SCAN_WORKER_ENABLED: 'false',
    CLAMAV_PORT: '443',
    CLAMAV_TIMEOUT_MS: '30000',
  };
}

/** All three applications share this API. Preserve the isolated test harness
 * and the independent, hardened deployment topology. Neither is a fallback
 * if a development bucket or remote scanner is unavailable. */
export function applicationStorage(raw: Record<string, unknown>) {
  if (
    (raw.NODE_ENV ?? 'development') !== 'development' ||
    (raw.APP_ENV ?? 'dev') !== 'dev' ||
    (raw.CI === 'true' && raw.GITHUB_ACTIONS === 'true' && raw.STORAGE_DRIVER !== 'b2')
  )
    return raw;
  if (raw.EVIDENCE_SCANNER_DRIVER === 'test')
    throw new Error('B2 development requires a real scanner.');
  return {
    ...raw,
    STORAGE_DRIVER: 'b2',
    NATIVE_LOCAL_MEDIA: 'false',
    PUBLIC_API_URL: raw.PUBLIC_API_URL || 'http://localhost:' + String(raw.PORT || 4000),
    ...developmentScanner(raw),
  };
}
