import { z } from 'zod';

import { deliveryIdFromMessageId } from './durable-mail.service';
import type { MailMessage, MailSendResult } from './mail.port';

export const RESEND_DELIVERY_TAG = 'bamrak_delivery_id';
const accepted = z.object({ id: z.string().uuid() });

function failure(code: 'EAUTH' | 'EMESSAGE' | 'ECONNECTION') {
  // Never propagate provider messages, which can include addresses or content.
  return Object.assign(new Error('Resend submission failed'), { code });
}

/** Resend preserves API tags across webhooks even when the relay replaces
 * Message-ID. Retries reuse one key and must never fall back to a second send. */
export async function sendResendMail(
  apiKey: string,
  message: MailMessage,
  from: string,
  replyTo?: string,
): Promise<MailSendResult> {
  const id = deliveryIdFromMessageId(message.messageId ?? '');
  if (!id) throw failure('EMESSAGE');
  if (!apiKey) throw failure('EAUTH');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `bamrak/${id}`,
    },
    body: JSON.stringify({
      from,
      to: [message.to],
      reply_to: replyTo,
      subject: message.subject,
      text: message.text,
      html: message.html,
      tags: [{ name: RESEND_DELIVERY_TAG, value: id }],
    }),
  }).catch(() => {
    throw failure('ECONNECTION');
  });
  const result: unknown = await response.json().catch(() => null);
  if (response.ok && accepted.safeParse(result).success) return {};
  if ([401, 403].includes(response.status)) throw failure('EAUTH');
  if (
    response.status === 409 &&
    z.object({ name: z.literal('invalid_idempotent_request') }).safeParse(result).success
  )
    throw failure('EMESSAGE');
  if (
    response.status >= 400 &&
    response.status < 500 &&
    ![408, 409, 425, 429].includes(response.status)
  )
    throw failure('EMESSAGE');
  throw failure('ECONNECTION');
}
