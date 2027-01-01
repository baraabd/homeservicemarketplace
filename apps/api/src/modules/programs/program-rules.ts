import {
  SYRIAN_GOVERNORATES,
  normalizeEntityCode,
  isValidEntityCode,
  type ProgramBenefit,
  type ProgramSettings,
} from '@homeservicemarketplace/contracts';
import type {
  Prisma,
  PrismaTx,
  ProgramReward,
  ProgramSettings as SettingsRow,
} from '@homeservicemarketplace/database';
import { z } from 'zod';
import { AppError } from '../../shared/errors/app-error';
import { liveGrantWhere } from '../../infrastructure/persistence/provider/provider-capability.query';

export const WEEK = 7 * 86400000;
export const unavailable = () =>
  new AppError('CONFLICT', 'Program or action unavailable. Refresh and retry.', 409);
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError('VALIDATION_ERROR', 'Invalid program input.', 400);
  return result.data;
}

const safeText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const reason = safeText(5, 240);
export const review = z.strictObject({ reason });
export const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\w-]+$/u);
export const region = z.strictObject({
  governorate: z.enum(SYRIAN_GOVERNORATES),
  area: safeText(2, 80),
});
export const appointment = region.extend({ reason, providerProfileId: idSchema });
export const ambassadorEdit = region.extend({
  reason,
  status: z.enum(['ACTIVE', 'SUSPENDED', 'REJECTED']),
});
export const decision = review.extend({ status: z.enum(['GRANTED', 'REVOKED']) });
export const claimCode = z.strictObject({
  code: z
    .string()
    .max(40)
    .transform(normalizeEntityCode)
    .refine((value) => isValidEntityCode(value, 'programCode') || /^[0-9A-F]{12}$/.test(value)),
});
export const plan = z.enum(['pro', 'pro_plus', 'business']);
export const settingsEdit = z.strictObject({
  version: z.int().positive(),
  reason,
  planCode: plan,
  foundersEnabled: z.boolean(),
  referralsEnabled: z.boolean(),
  ambassadorsEnabled: z.boolean(),
  founderLimit: z.int().min(1).max(100000),
  founderMonths: z.int().min(1).max(12),
  referralDays: z.int().min(1).max(365),
  milestoneDays: z.int().min(0).max(365),
  milestoneCount: z.int().min(1).max(100),
  ambassadorDays: z.int().min(0).max(365),
  weeklyGoal: z.int().min(1).max(100),
});
export const reportQuery = z.strictObject({
  tab: z.enum(['ambassadors', 'founders', 'referrals', 'rewards']).default('ambassadors'),
  page: z
    .string()
    .regex(/^[1-9]\d{0,4}$/)
    .default('1')
    .transform(Number),
  q: z.string().trim().max(80).optional(),
  status: z
    .enum(['', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'PENDING', 'GRANTED', 'REVOKED', 'QUALIFIED'])
    .optional(),
});

// Promotional eligibility never confers work access. Require an actual current
// identity grant, even when a deployment still admits legacy workers.
export function eligible(now: Date): Prisma.ProviderProfileWhereInput {
  return {
    deletedAt: null,
    status: 'ACTIVE',
    serviceAreaCountryCode: 'SY',
    verificationState: 'VERIFIED',
    standingState: 'GOOD',
    workAccessGrants: { some: liveGrantWhere(now) },
    user: {
      isActive: true,
      status: 'ACTIVE',
      deletedAt: null,
      providerRoleRevokedAt: null,
      userRoles: { some: { role: { name: 'provider', deletedAt: null } } },
      OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
    },
  };
}

export function asSettings(row: SettingsRow): ProgramSettings {
  const { id, ...fields } = row;
  if (id !== 1) throw unavailable();
  return { ...fields, planCode: plan.parse(fields.planCode) };
}

export function benefit(row: ProgramReward): ProgramBenefit {
  return {
    id: row.id,
    kind: z.enum(['FOUNDER', 'REFERRAL', 'AMBASSADOR', 'MILESTONE']).parse(row.kind),
    status: z.enum(['PENDING', 'GRANTED', 'REVOKED']).parse(row.status),
    days: row.days,
    planCode: plan.parse(row.planCode),
    createdAt: row.createdAt.toISOString(),
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
  };
}

export async function lockedSettings(tx: PrismaTx) {
  await tx.$queryRaw`SELECT id FROM "ProgramSettings" WHERE id=1 FOR UPDATE`;
  return asSettings(await tx.programSettings.findUniqueOrThrow({ where: { id: 1 } }));
}

export async function audit(
  tx: PrismaTx,
  userId: string | null,
  action: string,
  details: Prisma.InputJsonObject,
) {
  await tx.auditEvent.create({
    data: {
      userId,
      type: 'ADMIN_SETTING_UPDATED',
      metadata: { scope: 'provider_programs', action, ...details },
    },
  });
}

export function completedBooking(exclude: string[]): Prisma.BookingWhereInput {
  return {
    status: 'COMPLETED',
    deletedAt: null,
    seekerUserId: { notIn: exclude },
    seeker: { isActive: true, status: 'ACTIVE', deletedAt: null },
    disputes: { none: { deletedAt: null, status: { notIn: ['CANCELLED', 'RESOLVED_DENIED'] } } },
  };
}

type Phone = { phoneNumber: string | null };
export function sharedContact(
  owner: Phone & { user: Phone | null },
  invitee: Phone & { providerProfile: Phone | null },
) {
  const canonical = (phone?: string | null) =>
    phone?.replace(/[^0-9]/g, '').replace(/^(?:00963|963|0)/, '');
  const from = [canonical(owner.phoneNumber), canonical(owner.user?.phoneNumber)].filter(Boolean);
  return [canonical(invitee.phoneNumber), canonical(invitee.providerProfile?.phoneNumber)].some(
    (value) => Boolean(value) && from.includes(value),
  );
}
