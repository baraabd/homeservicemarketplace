import { createHmac, timingSafeEqual } from 'node:crypto';
import type { EmailFeedbackKind } from '@homeservicemarketplace/database';
import { z } from 'zod';

import { recipientHash } from '../mail-envelope.cipher';
import { RESEND_DELIVERY_TAG } from '../resend-send';
import { feedbackFreshness, type SignatureVerdict } from './feedback-signature';

// https://docs.svix.com/receiving/verifying-payloads/how-manual
export function verifyResendSignature(
  secret: string,
  id: string,
  timestamp: string | undefined,
  signatures: string | undefined,
  raw: Buffer,
  now = Date.now(),
): SignatureVerdict {
  if (
    !/^whsec_[A-Za-z0-9+/]{32,128}={0,2}$/.test(secret) ||
    !/^[a-zA-Z0-9_-]{1,200}$/.test(id) ||
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    !signatures
  )
    return 'signature';
  const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(`${id}.${timestamp}.`)
    .update(raw)
    .digest('base64');
  const matched = signatures
    .split(' ')
    .some(
      (part) =>
        /^v1,[a-zA-Z0-9+/]{43}=$/.test(part) &&
        timingSafeEqual(Buffer.from(part.slice(3)), Buffer.from(expected)),
    );
  return matched ? feedbackFreshness(Number(timestamp), now) : 'signature';
}

const event = z
  .object({
    type: z.enum(['email.delivered', 'email.bounced', 'email.complained']),
    created_at: z.string().datetime({ offset: true }),
    data: z.object({
      to: z.tuple([z.string().max(320).email()]),
      tags: z
        .object({
          [RESEND_DELIVERY_TAG]: z
            .string()
            .regex(/^[a-z0-9]{20,40}$/)
            .optional(),
        })
        .nullish(),
      bounce: z.object({ type: z.string().min(1) }).optional(),
    }),
  })
  .refine((e) => e.type !== 'email.bounced' || e.data.bounce !== undefined);

// Drop all additional provider fields including subjects and diagnostic text.
// Only a positively identified permanent bounce can suppress a recipient.
export const resendFeedback = event.transform(({ type, created_at, data }) => {
  const kind: EmailFeedbackKind =
    type === 'email.delivered'
      ? 'DELIVERED'
      : type === 'email.complained'
        ? 'COMPLAINT'
        : data.bounce?.type === 'Permanent'
          ? 'BOUNCE_PERMANENT'
          : 'BOUNCE_TRANSIENT';
  return {
    kind,
    deliveryId: data.tags?.[RESEND_DELIVERY_TAG] ?? null,
    recipientHash: recipientHash(data.to[0]),
    occurredAt: new Date(created_at),
  };
});

export type ResendFeedback = z.infer<typeof resendFeedback>;
