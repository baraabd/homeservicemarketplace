import { StorageFaultError } from './storage-diagnostics';

// Only these application-owned codes and instructions may reach the local
// operator. An SDK exception or account response can contain private details.
const actions = {
  B2_CONFIG: 'Use a standard application key and the private bucket name.',
  B2_AUTH_REJECTED:
    'Check the keyID and applicationKey from the same active standard key. Verify local shell overrides.',
  B2_AUTH_UNSUPPORTED: 'This key cannot use B2 authorization v4. Check the standard key type.',
  B2_AUTH_FORBIDDEN:
    'Backblaze refused account authorization. Check the account and Caps & Alerts.',
  B2_TRANSACTION_CAP: 'The transaction cap was reached. Check Caps & Alerts before retrying.',
  B2_AUTH_UNAVAILABLE: 'Account authorization failed. Check connectivity to Backblaze and retry.',
  B2_AUTH_RESPONSE: 'Unexpected B2 account metadata or S3 endpoint.',
  B2_BUCKET_SCOPE: 'Restrict a standard application key to exactly one existing bucket.',
  B2_BUCKET_MISMATCH:
    'Set B2_BUCKET to the name of the bucket assigned to the key, not its ID or endpoint.',
  B2_KEY_SCOPE: 'Use a bucket-scoped key without key management or bucket deletion rights.',
  B2_PREFIX: 'Use the exact file name prefix hsm/ or leave the prefix empty.',
  B2_READ_BUCKETS: 'The key needs readBuckets to verify private access using GetBucketAcl.',
  B2_LIST_FILES: 'The key needs listFiles for version cleanup.',
  B2_READ_FILES: 'The key needs readFiles for downloads.',
  B2_WRITE_FILES: 'The key needs writeFiles for uploads.',
  B2_DELETE_FILES: 'The key needs deleteFiles for version cleanup.',
  B2_ACL_DENIED: 'S3 refused GetBucketAcl. Check readBuckets and the selected bucket.',
  B2_ACL_SIGNATURE: 'S3 rejected the signature. Verify the system clock and the key pair.',
  B2_ACL_UNAVAILABLE: 'Could not read the S3 bucket policy. Check the regional endpoint and retry.',
  B2_BUCKET_PUBLIC: 'The bucket permits public access. Keep the bucket private.',
  B2_ACL_UNVERIFIED: 'The bucket policy could not be verified as owner-only. Check bucket privacy.',
};

export class B2AccessError extends StorageFaultError {
  constructor(
    readonly code: keyof typeof actions,
    outcome: StorageFaultError['outcome'] = 'denied',
  ) {
    super(outcome);
  }
}

export function b2AccessDiagnostic(error: unknown): string | undefined {
  if (error instanceof B2AccessError && Object.hasOwn(actions, error.code))
    return error.code + '. ' + actions[error.code];
  return undefined;
}
