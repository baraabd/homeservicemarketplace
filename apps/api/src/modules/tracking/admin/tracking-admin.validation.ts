import { z } from 'zod';
import {
  ORGANIC_CHANNELS,
  ORGANIC_STAGES,
  ORGANIC_TARGETS,
  TRACKING_CATEGORIES,
  TRACKING_DESTINATIONS,
  TRACKING_SCROLL,
  TRACKING_CUSTOMER_STEPS,
  TRACKING_PAGE_GROUPS,
  TRACKING_PROVIDER_STEPS,
  TRACKING_REASONS,
} from '@homeservicemarketplace/contracts';
import { attribution, parseInput, slug } from '../tracking.schema';

export const DAY_MS = 86_400_000;
export const MAX_REPORT_DAYS = 366;
const DEFAULT_DAYS = 7;
const reportWindow = z.object({
  start: z.number().int().nonnegative(),
  days: z.number().int().min(1).max(MAX_REPORT_DAYS),
});

export const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const path = z.enum(TRACKING_DESTINATIONS);
const label = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{M}\p{N} ,:._-]+$/u);

export const linkInput = z.strictObject({
  name: label,
  campaign: attribution.shape.campaign.unwrap(),
  channel: attribution.shape.source.unwrap(),
  slug,
  destinationUrl: path,
  appDeepLink: path.optional(),
});
export const toggleInput = z.strictObject({ isActive: z.boolean() });
export const updateInput = z
  .strictObject({
    status: z.enum(['in_progress', 'abandoned', 'needs_help']).optional(),
    assignedAgentId: identifier.nullable().optional(),
    adminNotes: z
      .string()
      .trim()
      .max(1000)
      .refine((value) => !/\p{Cc}/u.test(value.replace(/[\t\r\n]/g, '')))
      .optional(),
    requestRecovery: z.literal(true).optional(),
  })
  .refine((data) => Object.keys(data).length > 0);

export const rulesInput = z
  .strictObject({
    fullSiteMinPages: z.int().min(1).max(100),
    fullSiteMinScrollPercent: z.literal(TRACKING_SCROLL),
    fullSiteMinScrollPages: z.int().min(1).max(100),
    fullSiteMinSeconds: z.int().min(1).max(86_400),
    requiredPageGroups: z.array(z.enum(TRACKING_PAGE_GROUPS)).max(TRACKING_PAGE_GROUPS.length),
    abandonedThresholdMinutes: z.int().min(1).max(10_080),
    providerHesitationSeconds: z.int().min(5).max(3600),
  })
  .refine(
    (data) =>
      data.fullSiteMinScrollPages <= data.fullSiteMinPages &&
      data.requiredPageGroups.length <= data.fullSiteMinPages &&
      new Set(data.requiredPageGroups).size === data.requiredPageGroups.length,
  );

const querySchema = z.strictObject({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  platform: z.enum(['web', 'ios', 'android']).optional(),
  role: z.enum(['customer', 'provider', 'visitor']).optional(),
  source: label.optional(),
  campaign: label.optional(),
  linkId: identifier.optional(),
  compare: z.enum(['true', 'false']).default('true'),
  search: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  eventName: z
    .string()
    .regex(/^[a-z_]{1,64}$/)
    .optional(),
  category: z.enum(TRACKING_CATEGORIES).optional(),
  status: z
    .enum([
      'stalled',
      'error',
      'help_requested',
      'in_progress',
      'abandoned',
      'completed',
      'needs_help',
    ])
    .optional(),
  step: z.enum([...TRACKING_CUSTOMER_STEPS, ...TRACKING_PROVIDER_STEPS]).optional(),
  reason: z.enum(TRACKING_REASONS).optional(),
  cursor: z
    .string()
    .regex(/^(?:h-)?\d{1,15}:[A-Za-z0-9_-]{1,128}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function adminQuery(input: unknown, now = new Date()) {
  const q = parseInput(querySchema, input);
  const end = Date.parse(q.to ?? now.toISOString().slice(0, 10)) + DAY_MS;
  const start = q.from ? Date.parse(q.from) : end - DEFAULT_DAYS * DAY_MS;
  const { days } = parseInput(reportWindow, { start, days: (end - start) / DAY_MS });
  return {
    ...q,
    from: new Date(start),
    until: new Date(end),
    since: new Date(q.compare === 'false' ? start : start - (end - start)),
    days,
  };
}

export type AdminQuery = ReturnType<typeof adminQuery>;

export function cursorPosition(cursor: string) {
  const [stamp, id] = cursor.replace(/^h-/, '').split(':');
  return { at: new Date(Number(stamp)), id };
}

export function cursorFor(at: Date, id: string) {
  return `${at.valueOf()}:${id}`;
}

export const organicPostInput = z.strictObject({
  week: z.number().int().min(1).max(13),
  channel: z.enum(ORGANIC_CHANNELS),
  stage: z.enum(ORGANIC_STAGES),
  plannedDay: z.iso.date(),
  destination: z.enum(ORGANIC_TARGETS),
  revision: z.number().int().min(0).max(2147483646),
  body: z
    .string()
    .trim()
    .min(4)
    .max(1800)
    .refine((value) => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value.replace(/[\r\n\t]/g, ''))),
});
