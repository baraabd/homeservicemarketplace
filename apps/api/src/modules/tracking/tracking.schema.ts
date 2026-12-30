import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import {
  TRACKING_BATCH_LIMIT,
  TRACKING_CUSTOMER_STEPS,
  TRACKING_PROVIDER_STEPS,
  TRACKING_ERRORS,
  TRACKING_REASONS,
  TRACKING_FRICTION,
  TRACKING_PAGE_GROUPS,
  TRACKING_SCROLL,
} from '@homeservicemarketplace/contracts';

export const uuid = z.union([z.uuidv4(), z.uuidv7()]);
const path = z
  .string()
  .max(120)
  .regex(/^\/(?:[A-Za-z_-]+(?:\/[A-Za-z_-]+)*)?$/);
export const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/);
const label = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z_0-9-]{0,39}$/)
  .refine((v) => !/[0-9]{4}/.test(v));
const param = z
  .string()
  .regex(/^[\p{L}\p{N} _.-]{1,80}$/u)
  .refine((v) => !/(?:\p{N}[ .-]?){7}/u.test(v))
  .optional();
const click = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,128}$/)
  .optional();
export const attribution = z.strictObject({
  source: param,
  medium: param,
  campaign: param,
  term: param,
  content: param,
  gclid: click,
  fbclid: click,
  ttclid: click,
});
const context = z.strictObject({
  path,
  referrer: z
    .string()
    .regex(/^[a-z0-9.-]{1,120}$/)
    .optional(),
  utm_first: attribution,
  utm_last: attribution,
  link_slug: slug.optional(),
  device_type: z.enum(['desktop', 'mobile', 'tablet', 'other']).optional(),
  os: label.optional(),
  browser: label.optional(),
  locale: z
    .string()
    .regex(/^[a-z]{2}(?:-[A-Z]{2})?$/)
    .optional(),
});
export const credentials = z.strictObject({ session_id: uuid, session_token: uuid });
const role = z.enum(['customer', 'provider']);
export const sessionSchema = credentials.extend({
  anonymous_id: uuid,
  install_id: uuid.optional(),
  platform: z.enum(['ios', 'android', 'web']),
  consent_granted: z.literal(true),
  marketing_consent: z.boolean(),
  recovery_consent: z.boolean(),
  role: z.enum(['customer', 'provider', 'visitor']),
  context,
});
const step = z.enum([...TRACKING_CUSTOMER_STEPS, ...TRACKING_PROVIDER_STEPS]);
const page = { page_view_id: uuid, path };
const signal = z.discriminatedUnion('event_name', [
  z.strictObject({
    event_name: z.literal('page_view'),
    event_category: z.literal('visit'),
    properties: z.strictObject({
      ...page,
      page_group: z.enum(TRACKING_PAGE_GROUPS),
      title: z
        .string()
        .regex(/^[a-zA-Z ]{1,40}$/)
        .optional(),
      active_duration_ms: z.number().int().min(0).max(86_400_000).optional(),
    }),
  }),
  z.strictObject({
    event_name: z.literal('scroll_depth'),
    event_category: z.literal('engagement'),
    properties: z.strictObject({ ...page, depth: z.literal(TRACKING_SCROLL) }),
  }),
  z.strictObject({
    event_name: z.literal('engagement_heartbeat'),
    event_category: z.literal('engagement'),
    properties: z.strictObject({
      ...page,
      active_duration_ms: z.number().int().min(1).max(60_000),
    }),
  }),
  z.strictObject({
    event_name: z.literal('link_opened'),
    event_category: z.literal('link'),
    properties: z.strictObject({ link_slug: slug }),
  }),
  z.strictObject({
    event_name: z.literal('registration_error'),
    event_category: z.literal('error'),
    properties: z.strictObject({
      step_name: step,
      error_code: z.enum(TRACKING_ERRORS),
      error_category: label.optional(),
      field_name: label.optional(),
      http_status: z.number().int().min(100).max(599).optional(),
      network_type: label.or(z.enum(['2g', '3g', '4g', '5g'])).optional(),
      trace_id: uuid.optional(),
    }),
  }),
  z.strictObject({
    event_name: z.literal('ux_friction_detected'),
    event_category: z.literal('friction'),
    properties: z.strictObject({
      step_name: step,
      kind: z.enum(TRACKING_FRICTION),
      hesitation_ms: z.number().int().min(0).max(86_400_000).optional(),
    }),
  }),
]);
const CLOCK_WINDOW_MS = 5 * 60_000;
const envelope = {
  event_id: uuid,
  idempotency_key: uuid,
  schema_version: z.literal('1.0.0'),
  occurred_at: z.iso
    .datetime()
    .refine((value) => Math.abs(Date.parse(value) - Date.now()) <= CLOCK_WINDOW_MS),
};
const event = z.discriminatedUnion(
  'event_name',
  signal.options.map((item) => item.extend(envelope)),
);
export const batchSchema = sessionSchema.extend({
  events: z.array(event).min(1).max(TRACKING_BATCH_LIMIT),
});
const lead = sessionSchema.extend({ role, step_name: step, idempotency_key: uuid });
const contact = z.union([z.email().max(254), z.string().regex(/^\+[1-9]\d{6,14}$/)]);
function validStep(input: z.infer<typeof lead>) {
  const steps: readonly string[] =
    input.role === 'customer' ? TRACKING_CUSTOMER_STEPS : TRACKING_PROVIDER_STEPS;
  return input.step_name !== 'signup_completed' && steps.includes(input.step_name);
}
export const progressSchema = lead
  .extend({ contact: contact.optional() })
  .refine(validStep)
  .refine((input) => (input.step_name === 'contact_entered') === (input.contact !== undefined));
export const feedbackSchema = lead
  .extend({ reason: z.enum(TRACKING_REASONS).optional() })
  .refine(validStep);
export const mmpSchema = z
  .strictObject({
    event_id: uuid,
    idempotency_key: uuid,
    schema_version: z.literal('1.0.0'),
    event_name: z.enum(['app_installed', 'app_first_open', 'deferred_deep_link_matched']),
    install_id: uuid,
    platform: z.enum(['ios', 'android']),
    app_role: z.enum(['customer_app', 'provider_app']),
    consent_granted: z.literal(true),
    marketing_consent: z.boolean(),
    attributed_link_id: uuid.optional(),
    session_id: uuid.optional(),
    utm: attribution.default({}),
    occurred_at: z.iso
      .datetime()
      .refine(
        (v) =>
          Date.parse(v) <= Date.now() + CLOCK_WINDOW_MS &&
          Date.parse(v) > Date.now() - 30 * 86_400_000,
      ),
    installed_at: z.iso.datetime().optional(),
  })
  .refine(
    (input) =>
      !input.installed_at ||
      Date.parse(input.installed_at) <= Date.parse(input.occurred_at) + CLOCK_WINDOW_MS,
  );
export type Progress = z.infer<typeof progressSchema>;
export type Feedback = z.infer<typeof feedbackSchema>;
export type MobileEvent = z.infer<typeof mmpSchema>;
export function parseInput<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException({ code: 'TRACKING_INVALID_INPUT' });
  return result.data;
}
