import { createHash } from 'node:crypto';
import {
  PROVIDER_PROFILE_CORRECTION_FIELDS,
  type AdminProviderReviewTaskId,
  type ProviderProfileCorrectionField,
  type ProviderProfileCorrectionValues,
} from '@homeservicemarketplace/contracts';
import { Prisma, type PrismaTx } from '@homeservicemarketplace/database';
import { z } from 'zod';
import { AppError } from '../../../shared/errors/app-error';

export const ACTIVE_PROFILE_CORRECTION_STATES = ['REQUESTED', 'SUBMITTED'] as const;
export const PROFILE_CORRECTION_NOTIFICATION_EVENT = 'provider.profile-correction.notification';

/** Use the dossier's stable tab IDs so a response opens its actionable review section. */
export function profileCorrectionReviewTab(
  fields: readonly ProviderProfileCorrectionField[],
): AdminProviderReviewTaskId {
  if (fields.includes('displayName')) return 'BASICS_IDENTITY';
  if (fields.includes('yearsOfExperience') || fields.includes('professionSince'))
    return 'SERVICES_EXPERIENCE';
  return 'PORTFOLIO';
}

/** Hash only canonical JSON: property insertion order must not create another request. */
export function correctionHash(value: unknown): string {
  const canonical = (item: unknown): unknown => {
    if (item instanceof Date) return item.toISOString();
    if (Array.isArray(item)) return item.map(canonical);
    if (item !== null && typeof item === 'object')
      return Object.fromEntries(
        Object.entries(item)
          .filter(([, entry]) => entry !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, entry]) => [key, canonical(entry)]),
      );
    return item;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

export function correctionConflict(reason: string): AppError {
  return new AppError('CONFLICT', 'The profile correction changed. Refresh and try again.', 409, {
    reason,
  });
}

/** Prisma wraps errors from raw row locks differently from delegate writes. */
export function isProfileCorrectionConcurrencyConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (['P2034', 'P2002'].includes(error.code)) return true;
  return error.code === 'P2010' && (error.meta?.code === '40001' || error.meta?.code === '40P01');
}

export function validateCorrectionFields(
  fields: readonly string[],
): ProviderProfileCorrectionField[] {
  if (
    !fields.length ||
    new Set(fields).size !== fields.length ||
    fields.some(
      (field) =>
        !PROVIDER_PROFILE_CORRECTION_FIELDS.includes(field as ProviderProfileCorrectionField),
    ) ||
    fields.includes('yearsOfExperience') !== fields.includes('professionSince')
  )
    throw new AppError(
      'VALIDATION_ERROR',
      'Select supported correction fields. Experience fields must be paired.',
      400,
      {
        reason: 'INVALID_CORRECTION_FIELDS',
      },
    );
  return PROVIDER_PROFILE_CORRECTION_FIELDS.filter((field) => fields.includes(field));
}

const valuesSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    headline: z.string().trim().max(120).nullable().optional(),
    bio: z.string().trim().max(500).nullable().optional(),
    yearsOfExperience: z.number().int().min(0).max(80).nullable().optional(),
    professionSince: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
  })
  .strict();

export function validateCorrectionValues(
  fields: ProviderProfileCorrectionField[],
  input: unknown,
  now = new Date(),
): Partial<ProviderProfileCorrectionValues> {
  const parsed = valuesSchema.safeParse(input);
  if (!parsed.success)
    throw new AppError('VALIDATION_ERROR', 'Provide exactly the requested profile fields.', 400, {
      reason: 'INVALID_CORRECTION_VALUES',
    });
  // DTO class fields may exist as undefined even when omitted from JSON.
  const values = Object.fromEntries(
    Object.entries(parsed.data).filter(([, value]) => value !== undefined),
  ) as Partial<ProviderProfileCorrectionValues>;
  if (correctionHash(Object.keys(values).sort()) !== correctionHash([...fields].sort()))
    throw new AppError('VALIDATION_ERROR', 'Provide exactly the requested profile fields.', 400, {
      reason: 'INVALID_CORRECTION_VALUES',
    });
  if (values.headline === '') values.headline = null;
  if (values.bio === '') values.bio = null;
  if (fields.includes('yearsOfExperience')) {
    const years = values.yearsOfExperience;
    const start = values.professionSince;
    if (years == null && start == null)
      throw new AppError('VALIDATION_ERROR', 'Provide your experience or career start date.', 400, {
        reason: 'EXPERIENCE_REQUIRED',
      });
    if (start != null) {
      const date = new Date(`${start}T00:00:00.000Z`);
      if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== start ||
        start > now.toISOString().slice(0, 10)
      )
        throw new AppError(
          'VALIDATION_ERROR',
          'The career start date must be a valid past or current date.',
          400,
          {
            reason: 'INVALID_EXPERIENCE_DATE',
          },
        );
      const anniversaryPassed =
        now.getUTCMonth() > date.getUTCMonth() ||
        (now.getUTCMonth() === date.getUTCMonth() && now.getUTCDate() >= date.getUTCDate());
      const elapsedYears =
        now.getUTCFullYear() - date.getUTCFullYear() - (anniversaryPassed ? 0 : 1);
      // Career breaks are valid; reported experience cannot exceed the career's length.
      if (elapsedYears > 80 || (years != null && years > elapsedYears))
        throw new AppError(
          'VALIDATION_ERROR',
          'The experience and career start date are inconsistent.',
          400,
          {
            reason: 'INCONSISTENT_EXPERIENCE',
          },
        );
    }
  }
  return values;
}

/** Caller holds the ProviderProfile row lock, shared with every correction transition. */
export async function assertProfileCorrectionWriteAllowed(
  db: Pick<PrismaTx, 'providerProfileCorrection'>,
  providerProfileId: string,
  input: Partial<Record<ProviderProfileCorrectionField, unknown>>,
  current: Partial<Record<ProviderProfileCorrectionField, unknown>>,
): Promise<void> {
  const normalize = (field: ProviderProfileCorrectionField, value: unknown) => {
    if (field !== 'professionSince') return value;
    // The wizard persists new Date(input), including an ISO timezone offset.
    // Compare that exact UTC instant; a matching textual date prefix can still
    // move the stored date (or time) and must not bypass an active field review.
    const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : value;
  };
  const changedFields = PROVIDER_PROFILE_CORRECTION_FIELDS.filter(
    (field) =>
      input[field] !== undefined &&
      normalize(field, input[field]) !== normalize(field, current[field]),
  );
  if (!changedFields.length) return;
  const active = await db.providerProfileCorrection.findFirst({
    where: {
      providerProfileId,
      status: { in: [...ACTIVE_PROFILE_CORRECTION_STATES] },
      fields: { hasSome: changedFields },
    },
    select: { id: true },
  });
  if (active)
    throw new AppError(
      'CONFLICT',
      'Respond to the profile correction request before changing these fields.',
      409,
      {
        reason: 'PROFILE_CORRECTION_REQUIRES_APPROVAL',
        correctionId: active.id,
      },
    );
}
