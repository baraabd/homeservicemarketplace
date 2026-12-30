import {
  TRACKING_DESTINATIONS,
  TRACKING_ERRORS,
  TRACKING_FRICTION,
  TRACKING_PAGE_GROUPS,
  TRACKING_REASONS,
  type TrackingEventItem,
} from '@homeservicemarketplace/contracts';
import type { Prisma } from '@homeservicemarketplace/database';
import { REDACTED, scrubText } from '../../../infrastructure/logger/redaction';

export function cleanTrackingText(value: string) {
  return scrubText(value)
    .replace(/(?:\+?\p{N}[ ().-]?){4,18}/gu, REDACTED)
    .replace(/\b[A-Za-z0-9_-]{35,}\b/g, REDACTED);
}

// Only strictly typed, operational fields leave storage. New event payloads
// remain private until the inspector explicitly classifies each field.
const ENUM_FIELDS = new Map<string, readonly string[]>([
  ['target_url', TRACKING_DESTINATIONS],
  ['error_code', TRACKING_ERRORS],
  ['kind', TRACKING_FRICTION],
  ['page_group', TRACKING_PAGE_GROUPS],
  ['reason', TRACKING_REASONS],
  ['friction_reason', TRACKING_REASONS],
  ['registration_channel', ['web', 'ios_app', 'android_app']],
  ['app_role', ['customer_app', 'provider_app']],
  ['platform', ['web', 'android', 'ios', 'backend']],
]);
const NUMBER_FIELDS = new Set([
  'depth',
  'active_duration_ms',
  'http_status',
  'hesitation_ms',
  'time_to_complete_seconds',
  'unique_pages',
  'active_seconds',
  'deep_pages',
  'pages_viewed_count',
]);
const LABEL_FIELDS = new Set([
  'error_category',
  'field_name',
  'step_name',
  'network_type',
  'link_slug',
]);

export function publicProperties(properties: Prisma.JsonValue): TrackingEventItem['properties'] {
  const result: TrackingEventItem['properties'] = {};
  if (!properties || Array.isArray(properties) || typeof properties !== 'object') return result;
  for (const [key, value] of Object.entries(properties)) {
    if (typeof value === 'number' && NUMBER_FIELDS.has(key) && Number.isFinite(value)) {
      result[key] = value;
    }
    if (typeof value !== 'string') continue;
    if (ENUM_FIELDS.get(key)?.includes(value)) result[key] = value;
    if (LABEL_FIELDS.has(key) && /^[a-zA-Z0-9_-]{1,64}$/.test(value)) {
      result[key] = cleanTrackingText(value);
    }
  }
  return result;
}

function objectValue(value: Prisma.JsonValue | undefined): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** Show the useful attribution history without click IDs, raw URLs, or IPs. */
export function publicContext(context: Prisma.JsonValue): TrackingEventItem['properties'] {
  const values = objectValue(context);
  const result: TrackingEventItem['properties'] = {};
  for (const key of ['device_type', 'browser', 'os', 'locale', 'country_code', 'region_code']) {
    const value = values[key];
    if (typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(value))
      result[key] = cleanTrackingText(value);
  }
  for (const key of ['utm_first', 'utm_last']) {
    const tags = objectValue(values[key]);
    for (const field of ['source', 'medium', 'campaign', 'content', 'term']) {
      const value = tags[field];
      if (typeof value === 'string' && /^[\p{L}\p{N} _.-]{1,80}$/u.test(value)) {
        result[key + '_' + field] = cleanTrackingText(value);
      }
    }
  }
  return result;
}

const CSV_COLUMNS = [
  'occurredAt',
  'eventName',
  'eventCategory',
  'role',
  'platform',
  'stepName',
  'source',
  'campaign',
  'sessionId',
  'userId',
  'leadId',
  'linkId',
] as const;
const MASKED_IDS = new Set(['sessionId', 'userId', 'leadId']);

export const CSV_HEADER = '\uFEFF' + CSV_COLUMNS.join(',') + '\r\n';

export function eventCsvLine(event: TrackingEventItem) {
  return (
    CSV_COLUMNS.map((column) => {
      const raw = event[column] ?? '';
      const value =
        MASKED_IDS.has(column) && raw ? '***' + (raw.length > 8 ? raw.slice(-6) : '') : raw;
      const safe = /^[\s\p{Cf}]*[=+@-]/u.test(value) ? "'" + value : value;
      return '"' + safe.replace(/[\r\n\t]/g, ' ').replaceAll('"', '""') + '"';
    }).join(',') + '\r\n'
  );
}
