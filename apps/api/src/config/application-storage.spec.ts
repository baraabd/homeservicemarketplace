import { applicationStorage } from './application-storage';
import { onlineScannerOptions } from './online-clamav';
import { ClamAvMalwareScanner } from '../modules/provider/verification/media/clamav-scanner.adapter';
import { envSchema } from './env.schema';

describe('Private storage for all native application entry points', () => {
  it.each(['local', 's3', undefined, 'b2'])(
    'keeps the B2 profile even with stale %s settings',
    (driver) => {
      const settings = applicationStorage({
        STORAGE_DRIVER: driver,
        NATIVE_LOCAL_MEDIA: 'true',
        PORT: '4010',
        DATABASE_URL: 'postgresql://localhost/hsm',
        JWT_ACCESS_SECRET: 'a'.repeat(48),
        EVIDENCE_MAX_BYTES: '10485760',
      });
      expect(settings).toMatchObject({
        STORAGE_DRIVER: 'b2',
        NATIVE_LOCAL_MEDIA: 'false',
        PUBLIC_API_URL: 'http://localhost:4010',
        EVIDENCE_SCAN_WORKER_ENABLED: 'false',
        EVIDENCE_SCANNER_DRIVER: 'none',
      });
      const parsed = envSchema.safeParse(settings);
      expect(parsed.success).toBe(false);
      if (!parsed.success)
        expect(parsed.error.issues.map((i) => i.path[0])).toContain('B2_APPLICATION_KEY');
    },
  );

  it('uses the remote scanner on direct API starts and rejects the test scanner', () => {
    expect(
      applicationStorage({ CLAMAV_HOST: 'scanner.example.test', CLAMAV_TLS_DIR: '/private' }),
    ).toMatchObject({
      STORAGE_DRIVER: 'b2',
      EVIDENCE_SCANNER_DRIVER: 'clamav',
      EVIDENCE_SCAN_WORKER_ENABLED: 'true',
      CLAMAV_PORT: '443',
    });
    expect(() => applicationStorage({ EVIDENCE_SCANNER_DRIVER: 'test' })).toThrow('real scanner');
  });
  it.each([
    { NODE_ENV: 'production' },
    { APP_ENV: 'staging' },
    { NODE_ENV: 'test' },
    { APP_ENV: 'test' },
  ])('preserves independent runtimes %j', (declared) => {
    expect(applicationStorage(declared)).toBe(declared);
  });
  it.each([
    '127.0.0.1',
    'localhost',
    '::1',
    'api.localhost',
    'https://host.example',
    'scanner.local',
    'example.test:443',
    '127.1',
  ])('rejects local or malformed endpoints %s', (host) => {
    expect(() => onlineScannerOptions(host, process.cwd())).toThrow('remote DNS');
  });
  it('never sends bytes over plaintext when client credentials are missing or unreadable', () => {
    for (const dir of [undefined, 'relative-path', process.cwd()]) {
      const config: Record<string, unknown> = {
        STORAGE_DRIVER: 'b2',
        CLAMAV_HOST: 'scanner.example.test',
        CLAMAV_TLS_DIR: dir,
      };
      expect(
        () => new ClamAvMalwareScanner({ get: (key: string) => config[key] } as never),
      ).toThrow('CLAMAV_TLS_DIR');
    }
  });
});
