import type { S3Client } from '@aws-sdk/client-s3';
import type { AppConfigService } from '../../../config/app-config.service';
import { S3RestrictedStorageAdapter } from '../../../infrastructure/storage/s3-restricted-storage.adapter';
import { ClamAvMalwareScanner } from '../../provider/verification/media/clamav-scanner.adapter';
import { workspaceWorkerConfig } from './workspace-worker.config';

describe('independent dispute worker S3 configuration', () => {
  const s3 = {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://localhost/test',
    DISPUTE_WORKER_MODE: 'shadow',
    METRICS_TOKEN: 'synthetic-worker-metrics-token',
    STORAGE_DRIVER: 's3',
    S3_RESTRICTED_BUCKET: 'restricted-worker-fixture',
    S3_ENDPOINT: 'https://storage.fixture.invalid',
  };
  let previousChecksum: string | undefined;

  beforeEach(() => {
    previousChecksum = process.env.AWS_REQUEST_CHECKSUM_CALCULATION;
    process.env.AWS_REQUEST_CHECKSUM_CALCULATION = 'WHEN_SUPPORTED';
  });
  afterEach(() => {
    if (previousChecksum === undefined) delete process.env.AWS_REQUEST_CHECKSUM_CALCULATION;
    else process.env.AWS_REQUEST_CHECKSUM_CALCULATION = previousChecksum;
  });

  it('starts the independent ClamAV client when an internal endpoint omits TLS settings', () => {
    const values: Record<string, unknown> = workspaceWorkerConfig({
      ...s3,
      DISPUTE_WORKER_MODE: 'enforce',
      DISPUTE_WORKER_APPROVAL_REF: 'CI.POLICY',
      DISPUTE_WORKER_INFRA_REF: 'CI.DISPOSABLE',
      EVIDENCE_SCANNER_DRIVER: 'clamav',
      CLAMAV_HOST: 'scanner.fixture.invalid',
    });
    const config = {
      get: (key: string) => {
        if (!(key in values)) throw new Error('dispute-worker-unexpected-config');
        return values[key];
      },
    } as AppConfigService;
    expect(new ClamAvMalwareScanner(config).isRealScanner).toBe(true);
    expect(values.CLAMAV_PORT).toBe(3310);
  });

  it('defaults the mutual TLS gateway to 443 and respects an explicit port', () => {
    const settings = { ...s3, CLAMAV_TLS_DIR: '/fixture/client' };
    expect(workspaceWorkerConfig(settings).CLAMAV_PORT).toBe(443);
    expect(workspaceWorkerConfig({ ...settings, CLAMAV_PORT: '9443' }).CLAMAV_PORT).toBe(9443);
  });

  it.each([undefined, 'aws', 'minio'])(
    'constructs the real restricted adapter with the strict worker config for %s',
    async (mode) => {
      const parsed = workspaceWorkerConfig({ ...s3, S3_PORTFOLIO_PRIVACY_MODE: mode });
      const values: Record<string, unknown> = {
        ...parsed,
        S3_FORCE_PATH_STYLE: parsed.S3_FORCE_PATH_STYLE === 'true',
      };
      const requested: string[] = [];
      // This is the independent bootstrap's fail-closed configuration boundary.
      // Construct the installed adapter without sending any storage request.
      const config = {
        get: (key: string) => {
          requested.push(key);
          if (!(key in values)) throw new Error('dispute-worker-unexpected-config');
          return values[key];
        },
      } as AppConfigService;
      const adapter = new S3RestrictedStorageAdapter(config);
      try {
        const client = Reflect.get(adapter, 'client') as S3Client;
        expect(requested).toContain('S3_PORTFOLIO_PRIVACY_MODE');
        expect(await client.config.requestChecksumCalculation()).toBe(
          mode === 'minio' ? 'WHEN_REQUIRED' : 'WHEN_SUPPORTED',
        );
      } finally {
        adapter.close();
      }
    },
  );

  it('rejects unknown storage modes instead of silently choosing AWS behavior', () => {
    expect(() =>
      workspaceWorkerConfig({ ...s3, S3_PORTFOLIO_PRIVACY_MODE: 'unsupported' }),
    ).toThrow('dispute-worker-invalid-configuration');
  });

  it.each([undefined, 'aws'])(
    'constructs native AWS storage with an omitted endpoint for %s',
    async (mode) => {
      const env: NodeJS.ProcessEnv = { ...s3, S3_PORTFOLIO_PRIVACY_MODE: mode };
      delete env.S3_ENDPOINT;
      expect(Object.hasOwn(env, 'S3_ENDPOINT')).toBe(false);
      const parsed = workspaceWorkerConfig(env);
      const values: Record<string, unknown> = {
        ...parsed,
        S3_FORCE_PATH_STYLE: parsed.S3_FORCE_PATH_STYLE === 'true',
      };
      const config = {
        get: (key: string) => {
          if (!(key in values)) throw new Error('dispute-worker-unexpected-config');
          return values[key];
        },
      } as AppConfigService;
      const adapter = new S3RestrictedStorageAdapter(config);
      try {
        const client = Reflect.get(adapter, 'client') as S3Client;
        expect(Object.hasOwn(parsed, 'S3_ENDPOINT')).toBe(true);
        expect(client.config.endpoint).toBeUndefined();
        expect(await client.config.requestChecksumCalculation()).toBe('WHEN_SUPPORTED');
      } finally {
        adapter.close();
      }
    },
  );

  it.each([
    undefined,
    'ftp://storage.fixture.invalid',
    'https://username@storage.fixture.invalid',
    'https://storage.fixture.invalid?unreviewed=true',
    'https://storage.fixture.invalid#fragment',
  ])('requires an explicit clean HTTP(S) MinIO endpoint: %s', (endpoint) => {
    expect(() =>
      workspaceWorkerConfig({ ...s3, S3_PORTFOLIO_PRIVACY_MODE: 'minio', S3_ENDPOINT: endpoint }),
    ).toThrow('dispute-worker-minio-endpoint-required');
  });

  it('allows the explicit disposable HTTP MinIO endpoint in tests', () => {
    expect(() =>
      workspaceWorkerConfig({
        ...s3,
        S3_PORTFOLIO_PRIVACY_MODE: 'minio',
        S3_ENDPOINT: 'http://127.0.0.1:19000',
      }),
    ).not.toThrow();
  });

  it.each(['production', 'staging'])('still requires TLS for enforced MinIO in %s', (NODE_ENV) => {
    expect(() =>
      workspaceWorkerConfig({
        ...s3,
        NODE_ENV,
        DISPUTE_WORKER_MODE: 'enforce',
        DISPUTE_WORKER_APPROVAL_REF: 'CI.POLICY',
        DISPUTE_WORKER_INFRA_REF: 'CI.DISPOSABLE',
        EVIDENCE_SCANNER_DRIVER: 'clamav',
        CLAMAV_HOST: 'scanner.fixture.invalid',
        METRICS_TOKEN: 'synthetic'.repeat(5),
        S3_PORTFOLIO_PRIVACY_MODE: 'minio',
        S3_ENDPOINT: 'http://storage.fixture.invalid',
      }),
    ).toThrow('dispute-worker-storage-tls-required');
  });
});
