import type {
  DeferredOnboardingData,
  DeferredOnboardingTask,
  ProviderOnboardingDeferral,
  ProviderOnboardingIssue,
} from '@homeservicemarketplace/contracts';
import { DEFERABLE_ONBOARDING_TASKS, TITLE_MAX_LENGTH } from '@homeservicemarketplace/contracts';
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
  const result: DeferredOnboardingData = {};
  for (const key of keys as Array<'headline' | 'bio' | 'additionalInformation'>) {
    const value = data[key];
    const minimum = key === 'headline' ? MIN_HEADLINE_LENGTH : key === 'bio' ? MIN_BIO_LENGTH : 0;
    const maximum = key === 'headline' ? TITLE_MAX_LENGTH : 2000;
    if (typeof value !== 'string' || value.trim().length < minimum || value.length > maximum)
      throw invalid();
    result[key] = value.trim();
  }
  return result;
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
  for (const key of Object.keys(pending) as Array<'headline' | 'bio' | 'additionalInformation'>) {
    let applied = false;
    // ValidationPipe class instances define absent DTO fields as undefined.
    // Presence of the key alone is not evidence that the caller wrote it.
    if (written[key] !== undefined) {
      try {
        validateDeferredData('PUBLIC_PROFILE', { [key]: persisted[key] ?? '' });
        applied = true;
      } catch {
        /* An incomplete field stays available as its last valid retained value. */
      }
    }
    if (!applied) remaining[key] = pending[key];
  }
  return Object.keys(remaining).length ? remaining : null;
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
