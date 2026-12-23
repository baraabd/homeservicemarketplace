import { AppError } from '../../../shared/errors/app-error';

const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 365;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function toIsoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * MS_PER_DAY);
}

export function resolveRange(rawFrom?: string, rawTo?: string): { from: Date; to: Date } {
  const todayUtcMidnight = todayMidnightUtc();
  let to: Date;
  if (rawTo) {
    const parsed = parseIsoDay(rawTo, 'to');
    // `to` is INCLUSIVE on the wire; convert to half-open by adding a day.
    to = addDays(parsed, 1);
  } else {
    to = addDays(todayUtcMidnight, 1);
  }
  let from: Date;
  if (rawFrom) {
    from = parseIsoDay(rawFrom, 'from');
  } else {
    from = addDays(to, -DEFAULT_RANGE_DAYS);
  }
  if (from.getTime() >= to.getTime()) {
    throw new AppError('VALIDATION_ERROR', '`from` must be earlier than `to`.', 400);
  }
  const days = Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
  if (days > MAX_RANGE_DAYS) {
    throw new AppError('VALIDATION_ERROR', `Date range exceeds ${MAX_RANGE_DAYS} days.`, 400);
  }
  return { from, to };
}

function parseIsoDay(raw: string, field: 'from' | 'to'): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new AppError('VALIDATION_ERROR', `\`${field}\` must be ISO YYYY-MM-DD.`, 400);
  }
  const ms = Date.parse(`${raw}T00:00:00Z`);
  // Date.parse accepts 2026-02-31 as March 3rd; refuse a day that does not exist.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== raw) {
    throw new AppError('VALIDATION_ERROR', `\`${field}\` is not a valid date.`, 400);
  }
  return new Date(ms);
}

export function todayMidnightUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
