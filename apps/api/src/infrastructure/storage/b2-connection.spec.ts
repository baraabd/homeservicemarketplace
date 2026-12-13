import { makeTestSecret } from '../../../test/support/test-secrets';
import { envSchema } from '../../config/env.schema';
import type { AppConfigService } from '../../config/app-config.service';
import { connectB2 } from './b2-connection';
import { selectPublicStorage, selectRestrictedStorage } from './storage.module';
import { B2StorageAdapter, B2RestrictedStorageAdapter } from './b2-storage.adapter';

// Exercise the factories with explicit settings, independent of user env files.
jest.mock('../../config/config.module', () => ({ ConfigModule: class {} }));

const values = {
  STORAGE_DRIVER: 'b2',
  PUBLIC_API_URL: 'http://localhost:4000',
  B2_BUCKET: 'TestBucket',
  B2_KEY_ID: '0'.repeat(25),
  B2_APPLICATION_KEY: makeTestSecret('scoped-b2'),
  DATABASE_URL: 'postgresql://localhost/hsm',
  JWT_ACCESS_SECRET: makeTestSecret('b2-signing'),
};
const config = { get: (k: keyof typeof values) => values[k] } as unknown as AppConfigService;
const allowed = {
  buckets: [{ name: values.B2_BUCKET, id: 'fixture' }],
  namePrefix: null,
  capabilities: ['readBuckets', 'listFiles', 'readFiles', 'writeFiles', 'deleteFiles'],
};
const s3ApiUrl = 'https://s3.us-east-005.backblazeb2.com';
function account(overrides: Record<string, unknown> = {}) {
  return Response.json({ apiInfo: { storageApi: { allowed, s3ApiUrl, ...overrides } } });
}

describe('Backblaze credential boundary', () => {
  afterEach(() => jest.restoreAllMocks());
  it('uses the cloud driver on both ports, without authenticating at local app startup', async () => {
    const fetcher = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected network'));
    expect(envSchema.safeParse(values).success).toBe(true);
    const db = { client: {} } as never;
    expect(await selectPublicStorage(config, {} as never, undefined, db)).toBeInstanceOf(
      B2StorageAdapter,
    );
    expect(await selectRestrictedStorage(config, {} as never, undefined, db)).toBeInstanceOf(
      B2RestrictedStorageAdapter,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { B2_KEY_ID: 'a'.repeat(12) },
    { B2_APPLICATION_KEY: '' },
    { B2_BUCKET: '' },
    { B2_BUCKET: '-bucket' },
    { B2_BUCKET: 'invalid..bucket' },
    { B2_BUCKET: 'B2-reserved' },
    { B2_BUCKET: 'alias-s3alias' },
    { B2_BUCKET: '127.0.0.1' },
    { APP_ENV: 'prod' },
    { NODE_ENV: 'production' },
    { EVIDENCE_SCANNER_DRIVER: 'test' },
    { PUBLIC_API_URL: 'invalid' },
  ])('refuses unsafe settings %#', (change) => {
    const result = envSchema.safeParse({ ...values, ...change });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.message).not.toContain(values.B2_APPLICATION_KEY);
  });
  it('discovers the regional endpoint only from the fixed HTTPS account service', async () => {
    const auth = jest.spyOn(global, 'fetch').mockResolvedValue(account());
    const session = await connectB2(config);
    try {
      expect(auth).toHaveBeenCalledWith(
        'https://api.backblazeb2.com/b2api/v4/b2_authorize_account',
        expect.objectContaining({ redirect: 'error' }),
      );
      expect(await session.client.config.region()).toBe('us-east-005');
      expect(session.bucketId).toBe('fixture');
      expect(session.bucket).toBe('testbucket');
      expect(session.client.config.forcePathStyle).toBe(true);
    } finally {
      session.client.destroy();
    }
  });
  it.each([
    { allowed: { ...allowed, buckets: null } },
    { allowed: { ...allowed, buckets: [...allowed.buckets, ...allowed.buckets] } },
    { allowed: { ...allowed, buckets: [{ name: 'AnotherBucket', id: 'other' }] } },
    { allowed: { ...allowed, capabilities: ['readFiles'] } },
    { allowed: { ...allowed, capabilities: [...allowed.capabilities, 'writeKeys'] } },
    { allowed: { ...allowed, namePrefix: 'hsm/another/' } },
    { s3ApiUrl: 'https://example.test' },
    { s3ApiUrl: s3ApiUrl + '.invalid' },
  ])('rejects untrusted or unsuitable account metadata %#', async (change) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(account(change));
    await expect(connectB2(config)).rejects.toMatchObject({ name: 'StorageFaultError' });
  });
});
