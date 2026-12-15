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
  const online = Boolean(
    raw.CLAMAV_HOST || raw.CLAMAV_TLS_DIR || raw.EVIDENCE_SCANNER_DRIVER === 'clamav',
  );
  if (raw.EVIDENCE_SCANNER_DRIVER === 'test')
    throw new Error('B2 development requires a real scanner.');
  return {
    ...raw,
    STORAGE_DRIVER: 'b2',
    NATIVE_LOCAL_MEDIA: 'false',
    PUBLIC_API_URL: raw.PUBLIC_API_URL || 'http://localhost:' + String(raw.PORT || 4000),
    EVIDENCE_SCANNER_DRIVER: online ? 'clamav' : 'none',
    EVIDENCE_SCAN_WORKER_ENABLED: online ? 'true' : 'false',
    CLAMAV_PORT: raw.CLAMAV_PORT || '443',
  };
}
