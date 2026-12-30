import { Prisma } from '@homeservicemarketplace/database';
import type { AdminQuery } from './tracking-admin.validation';

// All three projections join the consent-bearing session as s. For events,
// prefer the last touch as it stood at event time (a session can change).
export const eventSource = Prisma.sql`coalesce(e.properties #>> '{utm,source}', e.context #>> '{utm_last,source}', s.last_touch_utm->>'source')`;
export const eventCampaign = Prisma.sql`coalesce(e.properties #>> '{utm,campaign}', e.context #>> '{utm_last,campaign}', s.last_touch_utm->>'campaign')`;
export const eventPlatform = Prisma.sql`coalesce(nullif(e.platform, 'backend'), s.platform)`;
export const stalledLead = Prisma.sql`l.status <> 'completed' AND (
  l.status IN ('abandoned','needs_help') OR l.has_technical_error OR l.friction_reason IS NOT NULL
)`;

const fields = {
  session: {
    role: Prisma.sql`s.role`,
    platform: Prisma.sql`s.platform`,
    source: Prisma.sql`s.last_touch_utm->>'source'`,
    campaign: Prisma.sql`s.last_touch_utm->>'campaign'`,
    link: Prisma.sql`s.attributed_link_id`,
  },
  event: {
    role: Prisma.sql`e.role`,
    platform: eventPlatform,
    source: eventSource,
    campaign: eventCampaign,
    link: Prisma.sql`e.link_id`,
  },
  lead: {
    role: Prisma.sql`l.role`,
    platform: Prisma.sql`s.platform`,
    source: Prisma.sql`s.last_touch_utm->>'source'`,
    campaign: Prisma.sql`s.last_touch_utm->>'campaign'`,
    link: Prisma.sql`s.attributed_link_id`,
  },
};

export function facets(query: AdminQuery, kind: keyof typeof fields) {
  const column = fields[kind];
  const clauses = [Prisma.sql`s.consent_granted`];
  if (query.role) clauses.push(Prisma.sql`${column.role} = ${query.role}`);
  if (query.platform) clauses.push(Prisma.sql`${column.platform} = ${query.platform}`);
  if (query.linkId) clauses.push(Prisma.sql`${column.link} = ${query.linkId}`);
  if (query.source) clauses.push(Prisma.sql`lower(${column.source}) = lower(${query.source})`);
  if (query.campaign)
    clauses.push(Prisma.sql`lower(${column.campaign}) = lower(${query.campaign})`);
  return Prisma.join(clauses, ' AND ');
}

// Prisma binds Date parameters as timestamptz, whereas its DateTime columns
// are UTC timestamp(3). Convert the parameter, preserving indexed columns and
// preventing local database time zones from shifting cursors or UTC boundaries.
export function utcTimestamp(value: Date) {
  return Prisma.sql`timezone('UTC',${value}::timestamptz)`;
}
