import { makeTestSecret } from '../../../test/support/test-secrets';
import { envSchema } from '../../config/env.schema';
import type { AppConfigService } from '../../config/app-config.service';
import { assertB2Private, connectB2, type B2Connection } from './b2-connection';
import { b2AccessDiagnostic } from './b2-access-error';
import { GetBucketAclCommand } from '@aws-sdk/client-s3';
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
  it('accepts writeBuckets on a scoped standard key but only reads the bucket ACL', async () => {
    const capabilities = [
      ...allowed.capabilities,
      'listBuckets',
      'writeBuckets',
      'shareFiles',
      'readBucketEncryption',
      'writeBucketEncryption',
      'writeBucketLogging',
    ];
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(account({ allowed: { ...allowed, capabilities, namePrefix: 'hsm/' } }));
    const connection = await connectB2(config);
    try {
      const owner = { ID: 'owner' };
      const send = jest
        .fn()
        .mockResolvedValueOnce({
          Owner: owner,
          Grants: [{ Permission: 'FULL_CONTROL', Grantee: { ...owner, Type: 'CanonicalUser' } }],
        })
        .mockResolvedValueOnce({
          Owner: owner,
          Grants: [
            {
              Permission: 'READ',
              Grantee: { URI: 'http://acs.amazonaws.com/groups/global/AllUsers' },
            },
          ],
        });
      jest.spyOn(connection.client, 'send').mockImplementation(send);
      await assertB2Private(connection);
      await expect(assertB2Private(connection)).rejects.toMatchObject({ code: 'B2_BUCKET_PUBLIC' });
      expect(send).toHaveBeenCalledTimes(2);
      for (const [command] of send.mock.calls) {
        expect(command).toBeInstanceOf(GetBucketAclCommand);
        expect(command.input).toEqual({ Bucket: 'testbucket' });
      }
    } finally {
      connection.client.destroy();
    }
  });
  it.each([
    [401, 'unauthorized', 'B2_AUTH_REJECTED'],
    [401, 'unsupported', 'B2_AUTH_UNSUPPORTED'],
    [403, 'transaction_cap_exceeded', 'B2_TRANSACTION_CAP'],
    [403, 'denied', 'B2_AUTH_FORBIDDEN'],
    [503, 'unavailable', 'B2_AUTH_UNAVAILABLE'],
  ] as const)(
    'reports only a bounded reason for authorization failure %#',
    async (status, code, reason) => {
      jest
        .spyOn(global, 'fetch')
        .mockResolvedValue(Response.json({ code, message: values.B2_APPLICATION_KEY }, { status }));
      const failure = await connectB2(config).catch((err: unknown) => err);
      expect(failure).toMatchObject({ code: reason });
      expect(b2AccessDiagnostic(failure)).toContain(reason);
      expect(b2AccessDiagnostic(failure)).not.toContain(values.B2_APPLICATION_KEY);
      expect(
        b2AccessDiagnostic({ code: reason, message: values.B2_APPLICATION_KEY }),
      ).toBeUndefined();
    },
  );
  it.each([
    ['readBuckets', 'B2_READ_BUCKETS'],
    ['listFiles', 'B2_LIST_FILES'],
    ['readFiles', 'B2_READ_FILES'],
    ['writeFiles', 'B2_WRITE_FILES'],
    ['deleteFiles', 'B2_DELETE_FILES'],
  ])('refuses missing %s even with writeBuckets', async (missing, code) => {
    const capabilities = [...allowed.capabilities.filter((c) => c !== missing), 'writeBuckets'];
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(account({ allowed: { ...allowed, capabilities } }));
    await expect(connectB2(config)).rejects.toMatchObject({ code });
  });
  it.each([
    [{ buckets: null }, 'B2_BUCKET_SCOPE'],
    [{ buckets: [{ name: null, id: 'deleted' }] }, 'B2_BUCKET_SCOPE'],
    [{ buckets: [...allowed.buckets, ...allowed.buckets] }, 'B2_BUCKET_SCOPE'],
    [{ buckets: [{ name: 'other-bucket', id: 'other' }] }, 'B2_BUCKET_MISMATCH'],
    [{ namePrefix: 'hsm/avatars/' }, 'B2_PREFIX'],
    ...['listKeys', 'writeKeys', 'deleteKeys', 'deleteBuckets'].map(
      (cap) =>
        [{ capabilities: [...allowed.capabilities, 'writeBuckets', cap] }, 'B2_KEY_SCOPE'] as const,
    ),
  ] as const)('keeps scope checks with writeBuckets %#', async (scope, code) => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      account({
        allowed: {
          ...allowed,
          capabilities: [...allowed.capabilities, 'writeBuckets'],
          ...scope,
        },
      }),
    );
    await expect(connectB2(config)).rejects.toMatchObject({ code });
  });
  it.each([
    ['AccessDenied', 'B2_ACL_DENIED'],
    ['SignatureDoesNotMatch', 'B2_ACL_SIGNATURE'],
    ['TimeoutError', 'B2_ACL_UNAVAILABLE'],
  ])('separates S3 failure %s from account authorization', async (name, code) => {
    const send = jest
      .fn()
      .mockRejectedValue(Object.assign(new Error(values.B2_APPLICATION_KEY), { name }));
    const failure = await assertB2Private({
      client: { send },
      bucket: 'testbucket',
    } as unknown as B2Connection).catch((err: unknown) => err);
    expect(failure).toMatchObject({ code });
    expect(b2AccessDiagnostic(failure)).not.toContain(values.B2_APPLICATION_KEY);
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
