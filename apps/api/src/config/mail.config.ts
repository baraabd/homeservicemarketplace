import { z } from 'zod';

const singleMailbox = z.string().email().max(254);
const sender = z
  .string()
  .trim()
  .max(360)
  .refine((value) => {
    // Support the existing "Name <address>" form. Reject lists and new header lines.
    const named = /^[^<>@,;\r\n]{1,100}<([^<>]+)>$/u.exec(value);
    return singleMailbox.safeParse(named?.[1] ?? value).success;
  }, 'Use one sender address, optionally preceded by its display name.');

export const mailIdentityFields = {
  SMTP_FROM: sender.default('noreply@homeservicemarketplace.local'),
  SMTP_REPLY_TO: z.preprocess(
    (input) => (typeof input === 'string' ? input.trim() || undefined : input),
    singleMailbox.optional(),
  ),
  RESEND_WEBHOOK_SECRET: z.preprocess(
    (input) => (typeof input === 'string' ? input.trim() || undefined : input),
    z
      .string()
      .regex(/^whsec_[A-Za-z0-9+/]{32,128}={0,2}$/u)
      .optional(),
  ),
};

export function brandedSender(from: string): string {
  return from.includes('<') ? from : `بأمرك | BAmrak <${from}>`;
}

export function isResendRelay(host: string | undefined) {
  return host?.toLowerCase() === 'smtp.resend.com';
}
