import { z } from 'zod';
import {
  STAFF_AREAS,
  ARTICLE_SLUG,
  ARTICLE_LIMITS,
  ARTICLE_CATEGORIES,
} from '@homeservicemarketplace/contracts';
import { settlementInput } from '../annual-plans/shamcash.policy';
import { linkInput } from '../tracking/admin/tracking-admin.validation';
export const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const workQuery = z.strictObject({
  area: z.enum(STAFF_AREAS).optional(),
  cursor: id.optional(),
});
const reason = z.string().trim().min(12).max(500);
const revision = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,8})$/)
  .transform(Number);
const empty = z.strictObject({}).optional();
const draft = { id: z.string().max(ARTICLE_LIMITS.slug).regex(ARTICLE_SLUG), version: revision };
export const workInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('availability'),
    data: z.strictObject({ available: z.boolean() }),
  }),
  z.strictObject({
    action: z.enum(['claim', 'release', 'escalate']),
    id,
    version: revision,
    data: empty,
  }),
  z.strictObject({
    action: z.literal('reply'),
    id,
    version: revision,
    data: z.strictObject({ message: z.string().trim().min(1).max(2000) }),
  }),
  z.strictObject({
    action: z.literal('ticket_context'),
    id,
    version: revision,
    data: z.strictObject({ reason }),
  }),
  z.strictObject({
    action: z.literal('save_draft'),
    ...draft,
    data: z.strictObject({
      title: z.string().trim().min(1).max(ARTICLE_LIMITS.title),
      summary: z.string().trim().min(1).max(ARTICLE_LIMITS.summary),
      body: z.string().trim().min(1).max(ARTICLE_LIMITS.body),
      category: z.enum(ARTICLE_CATEGORIES),
    }),
  }),
  z.strictObject({
    action: z.literal('close'),
    id,
    version: revision,
    data: z.strictObject({ reason }),
  }),
  z.strictObject({
    action: z.literal('flag_event'),
    id,
    version: z.iso.datetime(),
    data: z.strictObject({ reason: reason.refine((v) => !/@|https?:|www\.|\d{6,}/iu.test(v)) }),
  }),
  z.strictObject({ action: z.literal('submit_draft'), ...draft, data: empty }),
  z.strictObject({
    action: z.literal('request_correction'),
    id,
    version: z.iso.datetime(),
    data: z.strictObject({ reason }),
  }),
  z.strictObject({
    action: z.literal('settle'),
    id,
    version: z.literal('0'),
    data: z.strictObject({
      ...settlementInput.shape,
      paidAt: z.iso.datetime(),
      companyAccountVerified: z.literal(true),
      reason,
    }),
  }),
  z.strictObject({
    action: z.literal('approve'),
    id,
    version: z.literal('1'),
    data: z.strictObject({ reason }),
  }),
  z.strictObject({
    action: z.literal('create_link'),
    data: z.strictObject({
      name: linkInput.shape.name.min(3).max(80),
      source: linkInput.shape.channel,
      medium: linkInput.shape.campaign,
      path: linkInput.shape.destinationUrl,
    }),
  }),
]);
export type WorkInput = z.infer<typeof workInput>;
