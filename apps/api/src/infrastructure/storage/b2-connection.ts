import { GetBucketAclCommand, S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { b2Settings } from '../../config/backblaze.config';
import type { TelemetryService } from '../telemetry/telemetry.service';
import { B2AccessError } from './b2-access-error';
import { classifyStorageFault } from './storage-diagnostics';
import { instrumentStorage } from './storage-telemetry';

type Config = { get(key: keyof z.infer<typeof b2Settings>): unknown };
export interface B2Connection {
  client: S3Client;
  bucket: string;
  bucketId: string;
}

const accountSchema = z.object({
  apiInfo: z.object({
    storageApi: z.object({
      s3ApiUrl: z.string().regex(/^https:\/\/s3\.[a-z]{2}-[a-z]+-\d{3}\.backblazeb2\.com$/u),
      allowed: z.object({
        buckets: z
          .array(z.object({ id: z.string().min(1).max(128), name: z.string().nullable() }))
          .nullable(),
        namePrefix: z.string().nullish(),
        capabilities: z.array(z.string()),
      }),
    }),
  }),
});

const required = [
  ['readBuckets', 'B2_READ_BUCKETS'],
  ['listFiles', 'B2_LIST_FILES'],
  ['readFiles', 'B2_READ_FILES'],
  ['writeFiles', 'B2_WRITE_FILES'],
  ['deleteFiles', 'B2_DELETE_FILES'],
] as const;

async function authorize(accessKeyId: string, secretAccessKey: string) {
  const auth = Buffer.from(accessKeyId + ':' + secretAccessKey).toString('base64');
  const response = await fetch('https://api.backblazeb2.com/b2api/v4/b2_authorize_account', {
    headers: { Authorization: 'Basic ' + auth },
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  }).catch(() => {
    throw new B2AccessError('B2_AUTH_UNAVAILABLE', 'unavailable');
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = z.object({ code: z.string() }).safeParse(result).data?.code;
    if (response.status === 401)
      throw new B2AccessError(code === 'unsupported' ? 'B2_AUTH_UNSUPPORTED' : 'B2_AUTH_REJECTED');
    if (response.status === 403)
      throw new B2AccessError(
        code === 'transaction_cap_exceeded' ? 'B2_TRANSACTION_CAP' : 'B2_AUTH_FORBIDDEN',
      );
    throw new B2AccessError('B2_AUTH_UNAVAILABLE', 'unavailable');
  }

  // Strip the token and all fields unrelated to the S3 configuration.
  const parsed = accountSchema.safeParse(result);
  if (!parsed.success) throw new B2AccessError('B2_AUTH_RESPONSE', 'misconfigured');
  return parsed.data.apiInfo.storageApi;
}

export async function connectB2(
  config: Config,
  telemetry?: TelemetryService,
): Promise<B2Connection> {
  const values = b2Settings.safeParse({
    B2_BUCKET: config.get('B2_BUCKET'),
    B2_KEY_ID: config.get('B2_KEY_ID'),
    B2_APPLICATION_KEY: config.get('B2_APPLICATION_KEY'),
  });
  if (!values.success) throw new B2AccessError('B2_CONFIG', 'misconfigured');
  const {
    B2_BUCKET: bucket,
    B2_KEY_ID: accessKeyId,
    B2_APPLICATION_KEY: secretAccessKey,
  } = values.data;
  const { s3ApiUrl, allowed } = await authorize(accessKeyId, secretAccessKey);
  // v4 can report writeBuckets on a scoped standard key. Verify the actual
  // bucket scope and never invoke bucket-management APIs with that key.
  if (allowed.buckets?.length !== 1 || !allowed.buckets[0].name)
    throw new B2AccessError('B2_BUCKET_SCOPE');
  const target = allowed.buckets[0];
  if (target.name?.toLowerCase() !== bucket) throw new B2AccessError('B2_BUCKET_MISMATCH');
  if (allowed.namePrefix && !'hsm/'.startsWith(allowed.namePrefix))
    throw new B2AccessError('B2_PREFIX');
  const permissions = new Set(allowed.capabilities);
  if (['listKeys', 'writeKeys', 'deleteKeys', 'deleteBuckets'].some((p) => permissions.has(p)))
    throw new B2AccessError('B2_KEY_SCOPE');
  for (const [permission, reason] of required)
    if (!permissions.has(permission)) throw new B2AccessError(reason);

  const client = new S3Client({
    endpoint: s3ApiUrl,
    region: new URL(s3ApiUrl).hostname.split('.')[1],
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true, // HTTPS path addressing also supports dotted bucket names.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    // No implicit replay of an ambiguously completed PUT on a versioned store.
    maxAttempts: 1,
  });
  instrumentStorage(client, telemetry);
  return { client, bucket, bucketId: target.id };
}

/** B2 implements ACLs at bucket scope. Reject unexpected grants, unparseable
 * policies and authorization failures. Recheck before writing or reading. */
export async function assertB2Private({ client, bucket }: B2Connection, signal?: AbortSignal) {
  const { Owner, Grants } = await client
    .send(new GetBucketAclCommand({ Bucket: bucket }), {
      abortSignal: signal ?? AbortSignal.timeout(5_000),
    })
    .catch((error: unknown) => {
      if (
        error instanceof Error &&
        ['SignatureDoesNotMatch', 'RequestTimeTooSkewed'].includes(error.name)
      )
        throw new B2AccessError('B2_ACL_SIGNATURE');
      const outcome = classifyStorageFault(error);
      if (outcome === 'denied') throw new B2AccessError('B2_ACL_DENIED');
      throw new B2AccessError(
        'B2_ACL_UNAVAILABLE',
        outcome === 'missing' ? 'misconfigured' : outcome,
      );
    });
  if (Grants?.some((grant) => grant.Grantee?.URI?.endsWith('/AllUsers')))
    throw new B2AccessError('B2_BUCKET_PUBLIC');
  const grant = Grants?.[0];
  if (
    !Owner?.ID ||
    Grants?.length !== 1 ||
    grant?.Permission !== 'FULL_CONTROL' ||
    grant.Grantee?.ID !== Owner.ID ||
    grant.Grantee.URI ||
    (grant.Grantee.Type && grant.Grantee.Type !== 'CanonicalUser')
  ) {
    throw new B2AccessError('B2_ACL_UNVERIFIED');
  }
}
