import { z } from 'zod';

// B2 credentials are deliberately not aliases for AWS credentials. An old
// S3_ENDPOINT or SDK default provider chain must never receive this key.
export const b2Fields = {
  B2_BUCKET: z.string().optional(),
  B2_KEY_ID: z.string().optional(),
  B2_APPLICATION_KEY: z.string().optional(),
  B2_RECOVER_LOCAL_PENDING: z.enum(['true', 'false', '']).optional(),
};

export const b2Settings = z.object({
  // The B2 console accepts mixed case for the same name. Address it through
  // S3 in lower case while keeping the immutable B2 bucket ID for all pins.
  B2_BUCKET: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9.-]{4,61}[A-Za-z0-9]$/u)
    .toLowerCase()
    .refine(
      (name) =>
        !name.includes('..') &&
        !/^(?:b2-|xn--|sthree-|amzn-s3-demo-)/u.test(name) &&
        !/(?:-s3alias|--ol-s3|\.mrap|--x-s3|--table-s3)$/u.test(name) &&
        !/^\d+\.\d+\.\d+\.\d+$/u.test(name),
    ),
  // Standard app key IDs are longer than the 12-character account/master ID.
  B2_KEY_ID: z.string().regex(/^[A-Za-z0-9]{16,128}$/u),
  B2_APPLICATION_KEY: z.string().regex(/^[^\s:]{16,256}$/u),
});

export function validateB2(values: Record<string, unknown>, ctx: z.RefinementCtx): void {
  if (values.STORAGE_DRIVER !== 'b2') return;
  const issue = (name: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [name], message });
  const result = b2Settings.safeParse(values);
  if (!result.success) {
    for (const error of result.error.issues)
      issue(
        String(error.path[0]),
        'Configure a private B2 bucket and a scoped standard application key.',
      );
  }
  if (
    ['production', 'staging'].includes(String(values.NODE_ENV)) ||
    ['prod', 'staging'].includes(String(values.APP_ENV))
  ) {
    issue('STORAGE_DRIVER', 'The single private B2 bucket profile is for local development.');
  }
  if (
    values.EVIDENCE_SCANNER_DRIVER === 'clamav' &&
    (!values.CLAMAV_HOST || !values.CLAMAV_TLS_DIR)
  )
    issue('CLAMAV_TLS_DIR', 'B2 requires a remote ClamAV host with mutual TLS.');
  if (
    [
      'dev-only-insecure-not-a-real-secret-000000',
      'replace_me_with_a_48_byte_random_value_min_32_chars',
    ].includes(String(values.JWT_ACCESS_SECRET))
  )
    issue('JWT_ACCESS_SECRET', 'Use a private signing secret for B2.');
  if (values.MEDIA_SIGNING_SECRET && String(values.MEDIA_SIGNING_SECRET).length < 32)
    issue('MEDIA_SIGNING_SECRET', 'Use at least 32 characters for B2 upload signing.');
  if (values.EVIDENCE_SCANNER_DRIVER === 'test')
    issue('EVIDENCE_SCANNER_DRIVER', 'A test scanner cannot clear cloud documents.');
}
