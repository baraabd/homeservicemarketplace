import type { S3Client } from '@aws-sdk/client-s3';
import type { AppConfigService } from '../../../../config/app-config.service';
import { S3RestrictedStorageAdapter } from '../../../../infrastructure/storage/s3-restricted-storage.adapter';
import { retentionWorkerConfig } from './retention-worker.config';
const base = {
  DATABASE_URL: 'postgresql://localhost/test',
  RESTRICTED_STORAGE_DIR: '/tmp/test-restricted',
};
it('defaults closed and needs neither JWT nor public media credentials', () => {
  expect(retentionWorkerConfig(base).EVIDENCE_RETENTION_MODE).toBe('off');
});
it('allows read-only shadow without asserting approval', () => {
  const c = retentionWorkerConfig({ ...base, EVIDENCE_RETENTION_MODE: 'shadow' });
  expect(c.policy.approvalReference).toBe('UNAPPROVED.SHADOW');
});
it('cannot enforce without separate policy and infrastructure signoff references', () => {
  expect(() => retentionWorkerConfig({ ...base, EVIDENCE_RETENTION_MODE: 'enforce' })).toThrow();
  expect(() =>
    retentionWorkerConfig({
      ...base,
      EVIDENCE_RETENTION_MODE: 'enforce',
      EVIDENCE_RETENTION_APPROVAL_REF: 'PRIVACY.12',
      EVIDENCE_RETENTION_INFRA_REF: 'STORAGE.12',
    }),
  ).not.toThrow();
});
it.each([
  { NODE_ENV: 'production', EVIDENCE_RETENTION_MODE: 'shadow' },
  { EVIDENCE_RETENTION_MODE: 'shadow', STORAGE_DRIVER: 's3' },
  { EVIDENCE_RETENTION_MODE: 'shadow', RESTRICTED_STORAGE_DIR: '../public' },
  { EVIDENCE_RETENTION_BATCH: '100000' },
  { EVIDENCE_RETENTION_MODE: 'true' },
  { S3_ACCESS_KEY_ID: 'placeholder', EVIDENCE_RETENTION_MODE: 'shadow' },
])('refuses unsafe configuration without echoing values %#', (patch) => {
  expect(() => retentionWorkerConfig({ ...base, ...patch })).toThrow(/retention-worker/);
});

it.each(['production', 'staging'])('requires TLS for custom S3 endpoints in %s', (NODE_ENV) => {
  const env = {
    ...base,
    NODE_ENV,
    EVIDENCE_RETENTION_MODE: 'shadow',
    STORAGE_DRIVER: 's3',
    S3_RESTRICTED_BUCKET: 'restricted-test-only',
    METRICS_TOKEN: 'synthetic'.repeat(5),
  };
  expect(() =>
    retentionWorkerConfig({ ...env, S3_ENDPOINT: 'http://storage.example.test' }),
  ).toThrow('retention-worker-storage-tls-required');
  expect(() =>
    retentionWorkerConfig({ ...env, S3_ENDPOINT: 'https://storage.example.test' }),
  ).not.toThrow();
  expect(() => retentionWorkerConfig(env)).not.toThrow();
});

describe('independent retention worker S3 configuration', () => {
  const s3 = {
    ...base,
    NODE_ENV: 'test',
    EVIDENCE_RETENTION_MODE: 'shadow',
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

  it.each([undefined, 'aws', 'minio'])(
    'constructs the real restricted adapter with the strict worker config for %s',
    async (mode) => {
      const parsed = retentionWorkerConfig({ ...s3, S3_PORTFOLIO_PRIVACY_MODE: mode });
      const values: Record<string, unknown> = {
        ...parsed,
        S3_FORCE_PATH_STYLE: parsed.S3_FORCE_PATH_STYLE === 'true',
      };
      const requested: string[] = [];
      // Match the independent bootstrap's narrow getter. Missing adapter keys
      // must throw here; a permissive mock previously hid the startup failure.
      const config = {
        get: (key: string) => {
          requested.push(key);
          if (!(key in values)) throw new Error('retention-worker-unexpected-config-key');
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
      retentionWorkerConfig({ ...s3, S3_PORTFOLIO_PRIVACY_MODE: 'unsupported' }),
    ).toThrow('retention-worker-invalid-configuration');
  });

  it.each([undefined, 'aws'])(
    'constructs native AWS storage with an omitted endpoint for %s',
    async (mode) => {
      const env: NodeJS.ProcessEnv = { ...s3, S3_PORTFOLIO_PRIVACY_MODE: mode };
      delete env.S3_ENDPOINT;
      expect(Object.hasOwn(env, 'S3_ENDPOINT')).toBe(false);
      const parsed = retentionWorkerConfig(env);
      const values: Record<string, unknown> = {
        ...parsed,
        S3_FORCE_PATH_STYLE: parsed.S3_FORCE_PATH_STYLE === 'true',
      };
      const config = {
        get: (key: string) => {
          if (!(key in values)) throw new Error('retention-worker-unexpected-config-key');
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
      retentionWorkerConfig({ ...s3, S3_PORTFOLIO_PRIVACY_MODE: 'minio', S3_ENDPOINT: endpoint }),
    ).toThrow('retention-worker-minio-endpoint-required');
  });

  it('allows the explicit disposable HTTP MinIO endpoint in tests', () => {
    expect(() =>
      retentionWorkerConfig({
        ...s3,
        S3_PORTFOLIO_PRIVACY_MODE: 'minio',
        S3_ENDPOINT: 'http://127.0.0.1:19000',
      }),
    ).not.toThrow();
  });

  it.each(['production', 'staging'])('still requires TLS for MinIO in %s', (NODE_ENV) => {
    expect(() =>
      retentionWorkerConfig({
        ...s3,
        NODE_ENV,
        METRICS_TOKEN: 'synthetic'.repeat(5),
        S3_PORTFOLIO_PRIVACY_MODE: 'minio',
        S3_ENDPOINT: 'http://storage.fixture.invalid',
      }),
    ).toThrow('retention-worker-storage-tls-required');
  });
});
