import { Injectable } from '@nestjs/common';
import {
  TRACKING_CUSTOMER_STEPS,
  TRACKING_KPIS,
  TRACKING_PROVIDER_STEPS,
  type TrackingFunnelStep,
  type TrackingFunnels,
  type TrackingKpi,
  type TrackingLinkItem,
  type TrackingList,
  type TrackingOverview,
} from '@homeservicemarketplace/contracts';
import { Prisma } from '@homeservicemarketplace/database';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import {
  cursorFor,
  cursorPosition,
  MAX_REPORT_DAYS,
  type AdminQuery,
} from './tracking-admin.validation';
import { facets, stalledLead, utcTimestamp } from './tracking-filters';

type Counts = Record<TrackingKpi, number> & {
  day: number | null;
  current: boolean;
  uniqueVisitors: number;
  customerInstalls: number;
  providerInstalls: number;
  customerAbandoned: number;
  providerAbandoned: number;
};

type FunnelRow = Omit<TrackingFunnelStep, 'conversionPercent' | 'dropOffPercent'> & {
  role: keyof TrackingFunnels;
  advanced: number;
};

// Size the immutable template from the server limit. A slice cannot grow beyond it.
const EMPTY_DAILY_SERIES = Object.freeze(Array<number>(MAX_REPORT_DAYS).fill(0));
const percent = (part: number, total: number) =>
  total ? Math.round((part * 10_000) / total) / 100 : null;

function assembleFunnel(rows: FunnelRow[], role: keyof TrackingFunnels): TrackingFunnelStep[] {
  const steps = role === 'customer' ? TRACKING_CUSTOMER_STEPS : TRACKING_PROVIDER_STEPS;
  return steps.map((step, index) => {
    const row = rows.find((item) => item.role === role && item.step === step);
    const count = row?.count ?? 0;
    const conversion = index === steps.length - 1 ? null : percent(row?.advanced ?? 0, count);
    return {
      step,
      count,
      conversionPercent: conversion,
      dropOffPercent: conversion === null ? null : Math.round((100 - conversion) * 100) / 100,
      medianSeconds: row?.medianSeconds ?? null,
      averageSeconds: row?.averageSeconds ?? null,
    };
  });
}

@Injectable()
export class TrackingReportsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async overview(q: AdminQuery, canManage: boolean): Promise<TrackingOverview> {
    // One session contributes one visit even across many pages. A synthetic
    // session created for a store postback alone is never a site visit.
    const rows = await this.prisma.client.$queryRaw<Counts[]>(Prisma.sql`
      WITH facts AS (
        SELECT s.started_at AS moment, 'visit' AS kind, s.role, s.anonymous_id, s.is_full_site_browsed AS browsed
        FROM tracking_sessions s
        WHERE s.started_at >= ${utcTimestamp(q.since)} AND s.started_at < ${utcTimestamp(q.until)}
          AND s.pages_viewed_count > 0 AND ${facets(q, 'session')}
        UNION ALL
        SELECT e.occurred_at, e.event_name, e.role, NULL, false
        FROM tracking_events e JOIN tracking_sessions s ON s.id = e.session_id
        WHERE e.occurred_at >= ${utcTimestamp(q.since)} AND e.occurred_at < ${utcTimestamp(q.until)}
          AND e.event_name IN ('link_opened','app_installed','sign_up_completed')
          AND ${facets(q, 'event')}
        UNION ALL
        SELECT l.last_activity_at, l.status, l.role, NULL, false
        FROM registration_leads l JOIN tracking_sessions s ON s.id = l.session_id
        WHERE l.last_activity_at >= ${utcTimestamp(q.since)} AND l.last_activity_at < ${utcTimestamp(q.until)}
          AND ${stalledLead} AND ${facets(q, 'lead')}
      ), buckets AS (
        SELECT *, moment >= ${utcTimestamp(q.from)} AS is_current, moment::date - ${utcTimestamp(q.from)}::date AS bucket
        FROM facts
      )
      SELECT is_current AS current, bucket AS day,
        count(*) FILTER (WHERE kind = 'visit')::int AS visits,
        count(DISTINCT anonymous_id)::int AS "uniqueVisitors",
        count(*) FILTER (WHERE browsed)::int AS "fullSiteBrowsers",
        count(*) FILTER (WHERE kind = 'link_opened')::int AS "linkOpens",
        count(*) FILTER (WHERE kind = 'app_installed')::int AS installs,
        count(*) FILTER (WHERE kind = 'app_installed' AND role = 'customer')::int AS "customerInstalls",
        count(*) FILTER (WHERE kind = 'app_installed' AND role = 'provider')::int AS "providerInstalls",
        count(*) FILTER (WHERE kind = 'sign_up_completed' AND role = 'customer')::int AS "customerSignups",
        count(*) FILTER (WHERE kind = 'sign_up_completed' AND role = 'provider')::int AS "providerSignups",
        count(*) FILTER (WHERE kind = 'abandoned')::int AS abandoned,
        count(*) FILTER (WHERE kind = 'abandoned' AND role = 'customer')::int AS "customerAbandoned",
        count(*) FILTER (WHERE kind = 'abandoned' AND role = 'provider')::int AS "providerAbandoned",
        count(*) FILTER (WHERE kind IN ('abandoned','needs_help','in_progress') AND role='provider')::int AS "stalledProviders"
      FROM buckets GROUP BY GROUPING SETS ((is_current,bucket),(is_current))
    `);
    const current = rows.find((row) => row.current && row.day === null);
    const prior = rows.find((row) => !row.current && row.day === null);
    const metrics = {} as TrackingOverview['metrics'];
    for (const key of TRACKING_KPIS) {
      const value = current?.[key] ?? 0;
      const previous = q.compare === 'false' ? null : (prior?.[key] ?? 0);
      const series = EMPTY_DAILY_SERIES.slice(0, q.days);
      for (const row of rows) {
        if (row.current && row.day !== null && row.day >= 0 && row.day < series.length) {
          series[row.day] = row[key];
        }
      }
      metrics[key] = {
        value,
        previous,
        series,
        deltaPercent: previous ? percent(value - previous, previous) : null,
      };
    }
    return {
      canManage,
      metrics,
      uniqueVisitors: current?.uniqueVisitors ?? 0,
      fullSitePercent: percent(metrics.fullSiteBrowsers.value, metrics.visits.value) ?? 0,
      customerInstalls: current?.customerInstalls ?? 0,
      providerInstalls: current?.providerInstalls ?? 0,
      customerAbandoned: current?.customerAbandoned ?? 0,
      providerAbandoned: current?.providerAbandoned ?? 0,
    };
  }

  async funnels(q: AdminQuery): Promise<TrackingFunnels> {
    // Fold retries into one observation per verified user or unlinked session.
    // Checkout may save preferences before OTP. Professionals can finish
    // documents, categories and service areas in parallel. Credit actual
    // milestones, but exclude reversed intervals from timing statistics.
    const transitions = Prisma.join(
      (['customer', 'provider'] as const).flatMap((role) => {
        const steps = role === 'customer' ? TRACKING_CUSTOMER_STEPS : TRACKING_PROVIDER_STEPS;
        return steps.map(
          (step, index) =>
            Prisma.sql`(${role}::text, ${step}::text, ${steps[index + 1] ?? null}::text)`,
        );
      }),
    );
    const rows = await this.prisma.client.$queryRaw<FunnelRow[]>(Prisma.sql`
      WITH transitions(role, step, successor) AS (VALUES ${transitions}),
      first_steps AS (
        SELECT e.role, coalesce(s.user_id, e.session_id) AS actor,
          CASE WHEN e.event_name='sign_up_completed' THEN 'signup_completed' ELSE e.event_name END AS step,
          min(e.occurred_at) AS moment
        FROM tracking_events e JOIN tracking_sessions s ON s.id=e.session_id
        WHERE e.occurred_at >= ${utcTimestamp(q.from)} AND e.occurred_at < ${utcTimestamp(q.until)}
          AND e.event_category='registration' AND ${facets(q, 'event')}
        GROUP BY 1,2,3
      ), progression AS (
        SELECT a.role,a.step,a.moment,coalesce(b.moment,completed.moment) AS reached
        FROM first_steps a JOIN transitions t ON a.role=t.role AND a.step=t.step
        LEFT JOIN first_steps b ON a.actor=b.actor AND a.role=b.role AND b.step=t.successor
          AND (b.moment>=a.moment OR t.successor IN ('preferences_set','documents_uploaded','service_area_set'))
        LEFT JOIN first_steps completed ON t.successor='preferences_set' AND completed.step='signup_completed'
          AND a.actor=completed.actor AND a.role=completed.role AND completed.moment>=a.moment
      ), intervals AS (
        SELECT role,step,reached,
          CASE WHEN reached>=moment THEN extract(epoch FROM reached-moment)::float8 END AS duration
        FROM progression
      )
      SELECT role, step, count(*)::int AS count, count(reached)::int AS advanced,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY duration) AS "medianSeconds",
        avg(duration) AS "averageSeconds"
      FROM intervals GROUP BY role,step
    `);
    return {
      customer: assembleFunnel(rows, 'customer'),
      provider: assembleFunnel(rows, 'provider'),
    };
  }

  async links(q: AdminQuery): Promise<TrackingList<TrackingLinkItem>> {
    const after = q.cursor ? cursorPosition(q.cursor) : undefined;
    type Row = Omit<TrackingLinkItem, 'conversionPercent'> & { createdAt: Date };
    const rows = await this.prisma.client.$queryRaw<Row[]>(Prisma.sql`
      WITH selected AS (
        SELECT * FROM tracking_links
        WHERE true
        ${after ? Prisma.sql`AND (created_at,id) < (${utcTimestamp(after.at)}, ${after.id})` : Prisma.empty}
        ${q.linkId ? Prisma.sql`AND id = ${q.linkId}` : Prisma.empty}
        ${q.campaign ? Prisma.sql`AND lower(campaign) = lower(${q.campaign})` : Prisma.empty}
        ${q.source ? Prisma.sql`AND lower(channel) = lower(${q.source})` : Prisma.empty}
        ORDER BY created_at DESC, id DESC LIMIT ${q.limit + 1}
      ), visits AS (
        SELECT s.attributed_link_id AS id, count(*)::int AS visits,
          count(*) FILTER (WHERE s.is_full_site_browsed)::int AS browsed
        FROM tracking_sessions s JOIN selected k ON k.id=s.attributed_link_id
        WHERE s.started_at >= ${utcTimestamp(q.from)} AND s.started_at < ${utcTimestamp(q.until)}
          AND s.pages_viewed_count > 0 AND ${facets(q, 'session')} GROUP BY 1
      ), outcomes AS (
        SELECT e.link_id AS id, count(*) FILTER (WHERE e.event_name='link_opened')::int AS clicks,
          count(*) FILTER (WHERE e.event_name='app_installed')::int AS installs,
          count(*) FILTER (WHERE e.event_name='sign_up_completed')::int AS signups
        FROM tracking_events e JOIN selected k ON k.id=e.link_id JOIN tracking_sessions s ON s.id=e.session_id
        WHERE e.occurred_at >= ${utcTimestamp(q.from)} AND e.occurred_at < ${utcTimestamp(q.until)}
          AND e.event_name IN ('link_opened','app_installed','sign_up_completed')
          AND ${facets(q, 'event')} GROUP BY 1
      )
      SELECT k.id, k.slug, k.name, k.channel, k.campaign, k.destination_url AS "destinationUrl",
        k.app_deep_link AS "appDeepLink", k.is_active AS "isActive", k.created_at AS "createdAt",
        coalesce(v.visits,0) AS visits, coalesce(v.browsed,0) AS "fullSiteBrowsers",
        coalesce(o.clicks,0) AS clicks, coalesce(o.installs,0) AS installs, coalesce(o.signups,0) AS signups
      FROM selected k LEFT JOIN visits v ON k.id=v.id LEFT JOIN outcomes o ON k.id=o.id
      ORDER BY k.created_at DESC, k.id DESC
    `);
    const last = rows[q.limit - 1];
    return {
      items: rows.slice(0, q.limit).map(({ createdAt: _createdAt, ...item }) => ({
        ...item,
        conversionPercent: percent(item.signups, item.clicks),
      })),
      nextCursor: rows.length > q.limit ? cursorFor(last.createdAt, last.id) : null,
    };
  }
}
