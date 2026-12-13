import { GetBucketAclCommand, S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { b2Settings } from '../../config/backblaze.config';
import type { TelemetryService } from '../telemetry/telemetry.service';
import { StorageFaultError } from './storage-diagnostics';
import { instrumentStorage } from './storage-telemetry';

type Config = { get(key: keyof z.infer<typeof b2Settings>): unknown };
export interface B2Connection {
  client: S3Client;
  bucket: string;
  bucketId: string;
}

// Accept a single bucket-scoped key only. Never copy the account token out
// of this function. Object operations use signed requests through S3.
const accountSchema = z.object({
  apiInfo: z.object({
    storageApi: z.object({
      s3ApiUrl: z.string().regex(/^https:\/\/s3\.[a-z]{2}-[a-z]+-\d{3}\.backblazeb2\.com$/u),
      allowed: z.object({
        buckets: z.array(z.object({ id: z.string().min(1).max(128), name: z.string() })).length(1),
        namePrefix: z.string().nullish(),
        capabilities: z.array(z.string()),
      }),
    }),
  }),
});

export async function connectB2(
  config: Config,
  telemetry?: TelemetryService,
): Promise<B2Connection> {
  const values = b2Settings.safeParse({
    B2_BUCKET: config.get('B2_BUCKET'),
    B2_KEY_ID: config.get('B2_KEY_ID'),
    B2_APPLICATION_KEY: config.get('B2_APPLICATION_KEY'),
  });
  if (!values.success) throw new StorageFaultError('misconfigured');
  const {
    B2_BUCKET: bucket,
    B2_KEY_ID: accessKeyId,
    B2_APPLICATION_KEY: secretAccessKey,
  } = values.data;
  const auth = Buffer.from(accessKeyId + ':' + secretAccessKey).toString('base64');
  const response = await fetch('https://api.backblazeb2.com/b2api/v4/b2_authorize_account', {
    headers: { Authorization: 'Basic ' + auth },
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new StorageFaultError([401, 403].includes(response.status) ? 'denied' : 'unavailable');
  }

  const parsed = accountSchema.safeParse(await response.json());
  if (!parsed.success) throw new StorageFaultError('misconfigured');
  const { s3ApiUrl, allowed } = parsed.data.apiInfo.storageApi;
  const permissions = new Set(allowed.capabilities);
  if (
    allowed.buckets[0].name.toLowerCase() !== bucket ||
    (allowed.namePrefix && !'hsm/'.startsWith(allowed.namePrefix)) ||
    !['readBuckets', 'listFiles', 'readFiles', 'writeFiles', 'deleteFiles'].every((p) =>
      permissions.has(p),
    ) ||
    ['writeKeys', 'deleteKeys', 'writeBuckets', 'deleteBuckets'].some((p) => permissions.has(p))
  ) {
    throw new StorageFaultError('denied');
  }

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
  return { client, bucket, bucketId: allowed.buckets[0].id };
}

/** B2 implements ACLs at bucket scope. Reject unexpected grants, unparseable
 * policies and authorization failures. Recheck before writing or reading. */
export async function assertB2Private({ client, bucket }: B2Connection, signal?: AbortSignal) {
  const { Owner, Grants } = await client.send(new GetBucketAclCommand({ Bucket: bucket }), {
    abortSignal: signal ?? AbortSignal.timeout(5_000),
  });
  const grant = Grants?.[0];
  if (
    !Owner?.ID ||
    Grants?.length !== 1 ||
    grant?.Permission !== 'FULL_CONTROL' ||
    grant.Grantee?.ID !== Owner.ID ||
    grant.Grantee.URI ||
    (grant.Grantee.Type && grant.Grantee.Type !== 'CanonicalUser')
  ) {
    throw new StorageFaultError('denied');
  }
}
