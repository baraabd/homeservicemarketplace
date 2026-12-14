import type {
  DeferredOnboardingData,
  DeferredOnboardingTask,
  ProviderOnboardingDeferral,
  ProviderOnboardingIssue,
} from '@homeservicemarketplace/contracts';
import {
  DEFERABLE_ONBOARDING_TASKS,
  PROVIDER_BIO_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from '@homeservicemarketplace/contracts';
import { AppError } from '../../../shared/errors/app-error';
import {
  isValidTimezone,
  validateAvailability,
  MAX_INTERVALS_PER_PROVIDER,
} from './availability-intervals';
import {
  MIN_BIO_LENGTH,
  MIN_HEADLINE_LENGTH,
  providerActionIssues,
} from './provider-onboarding.policy';

type DeferralRow = {
  id: string;
  taskId: string;
  incidentId: string;
  createdAt: Date;
  resolvedAt?: Date | null;
  pendingData?: unknown;
};

export function deferredStepViews(rows: readonly DeferralRow[] = []): ProviderOnboardingDeferral[] {
  return rows
    .filter(
      (row) =>
        row.resolvedAt == null &&
        (DEFERABLE_ONBOARDING_TASKS as readonly string[]).includes(row.taskId),
    )
    .map((row) => ({
      id: row.id,
      taskId: row.taskId as DeferredOnboardingTask,
      incidentId: row.incidentId,
      createdAt: row.createdAt.toISOString(),
      pendingData:
        row.pendingData == null
          ? null
          : validateDeferredData(row.taskId as DeferredOnboardingTask, row.pendingData),
    }));
}

/** A technical deferral changes admission only. Completeness, identity,
 * validation, verification and operational eligibility remain unchanged. */
export function submissionActionIssues(
  issues: readonly ProviderOnboardingIssue[],
  deferrals: readonly Pick<ProviderOnboardingDeferral, 'taskId' | 'pendingData'>[] = [],
): ProviderOnboardingIssue[] {
  return providerActionIssues(issues).filter(
    (issue) =>
      !deferrals.some((deferred) => {
        if (
          deferred.taskId === 'WORKING_HOURS' &&
          issue.field === 'availability' &&
          issue.code === 'REQUIRED'
        )
          return (deferred.pendingData?.availability?.length ?? 0) > 0;
        if (
          deferred.taskId === 'PUBLIC_PROFILE' &&
          (issue.field === 'headline' || issue.field === 'bio') &&
          (issue.code === 'REQUIRED' || issue.code === 'TOO_SHORT')
        )
          return typeof deferred.pendingData?.[issue.field] === 'string';
        return false;
      }),
  );
}

export function validateDeferredData(
  taskId: DeferredOnboardingTask,
  value: unknown,
): DeferredOnboardingData | null {
  if (value === undefined || value === null) {
    if (taskId === 'PORTFOLIO') return null;
    throw invalid();
  }
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const data = value as Record<string, unknown>;
  const keys = Object.keys(data);
  if (JSON.stringify(value).length > 16000) throw invalid();
  if (taskId === 'PORTFOLIO') {
    if (keys.length > 0) throw invalid();
    return null;
  }
  if (taskId === 'WORKING_HOURS') {
    if (keys.some((key) => !['availability', 'timezone'].includes(key))) throw invalid();
    const rows = data.availability;
    if (
      !Array.isArray(rows) ||
      rows.length < 1 ||
      rows.length > MAX_INTERVALS_PER_PROVIDER ||
      typeof data.timezone !== 'string' ||
      !isValidTimezone(data.timezone)
    )
      throw invalid();
    const availability = rows.map((row: unknown) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid();
      const entry = row as Record<string, unknown>;
      if (
        Object.keys(entry).some(
          (key) => !['dayOfWeek', 'startMinute', 'endMinute'].includes(key),
        ) ||
        typeof entry.dayOfWeek !== 'number' ||
        typeof entry.startMinute !== 'number' ||
        typeof entry.endMinute !== 'number'
      )
        throw invalid();
      return {
        dayOfWeek: entry.dayOfWeek,
        startMinute: entry.startMinute,
        endMinute: entry.endMinute,
      };
    });
    if (validateAvailability(availability).length) throw invalid();
    return { availability, timezone: data.timezone };
  }
  if (
    !keys.length ||
    keys.some((key) => !['headline', 'bio', 'additionalInformation'].includes(key))
  )
    throw invalid();
  // Keep the output shape independent of remote property names, even after
  // validating the keys. A caller can supply values, never an assignment key.
  return {
    ...(Object.hasOwn(data, 'headline')
      ? { headline: validPublicText(data.headline, MIN_HEADLINE_LENGTH, TITLE_MAX_LENGTH) }
      : {}),
    ...(Object.hasOwn(data, 'bio')
      ? { bio: validPublicText(data.bio, MIN_BIO_LENGTH, PROVIDER_BIO_MAX_LENGTH) }
      : {}),
    ...(Object.hasOwn(data, 'additionalInformation')
      ? { additionalInformation: validPublicText(data.additionalInformation, 0, 2000) }
      : {}),
  };
}

/** A successful edit to one public field must not discard other retained
 * fields. Only fields covered by this successful write leave the pending draft. */
export function remainingDeferredData(
  taskId: DeferredOnboardingTask,
  pending: DeferredOnboardingData,
  written: DeferredOnboardingData,
  persisted: { headline: string | null; bio: string | null; additionalInformation: string | null },
): DeferredOnboardingData | null {
  if (taskId === 'WORKING_HOURS') return written.availability?.length ? null : pending;
  if (taskId === 'PORTFOLIO') return pending;
  const remaining: DeferredOnboardingData = {};
  if (
    pending.headline !== undefined &&
    !publicTextApplied(written.headline, persisted.headline, MIN_HEADLINE_LENGTH, TITLE_MAX_LENGTH)
  )
    remaining.headline = pending.headline;
  if (
    pending.bio !== undefined &&
    !publicTextApplied(written.bio, persisted.bio, MIN_BIO_LENGTH, PROVIDER_BIO_MAX_LENGTH)
  )
    remaining.bio = pending.bio;
  if (
    pending.additionalInformation !== undefined &&
    !publicTextApplied(written.additionalInformation, persisted.additionalInformation, 0, 2000)
  )
    remaining.additionalInformation = pending.additionalInformation;
  return Object.keys(remaining).length ? remaining : null;
}

function validPublicText(value: unknown, minimum: number, maximum: number): string {
  if (typeof value !== 'string' || value.trim().length < minimum || value.length > maximum)
    throw invalid();
  return value.trim();
}

function publicTextApplied(
  written: string | null | undefined,
  persisted: string | null,
  minimum: number,
  maximum: number,
): boolean {
  // ValidationPipe class instances define absent DTO fields as undefined.
  // Presence of the key alone is not evidence that the caller wrote it.
  if (written === undefined) return false;
  try {
    validPublicText(persisted ?? '', minimum, maximum);
    return true;
  } catch {
    // An incomplete field stays available as its last valid retained value.
    return false;
  }
}

export function isRequiredOnboardingDeferral(row: {
  taskId: string;
  pendingData?: unknown;
}): boolean {
  if (row.taskId === 'WORKING_HOURS') return true;
  if (row.taskId !== 'PUBLIC_PROFILE') return false;
  if (!row.pendingData || typeof row.pendingData !== 'object' || Array.isArray(row.pendingData))
    return true;
  return Object.hasOwn(row.pendingData, 'headline') || Object.hasOwn(row.pendingData, 'bio');
}
function invalid() {
  return new AppError(
    'VALIDATION_ERROR',
    'Only valid pending values from this step can be retained.',
    422,
  );
}
