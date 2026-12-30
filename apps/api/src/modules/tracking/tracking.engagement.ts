import type { PrismaTx, TrackingSession } from '@homeservicemarketplace/database';
import type { TrackingRules } from '@homeservicemarketplace/contracts';
import { record } from './tracking.repository';

export interface PageEvidence {
  path: string;
  group: string;
  depth: number;
}
export function evaluateBrowsing(pages: PageEvidence[], seconds: number, rules: TrackingRules) {
  const unique = new Set(pages.map((page) => page.path));
  const deep = new Set(
    pages.filter((page) => page.depth >= rules.fullSiteMinScrollPercent).map((page) => page.path),
  );
  const groups = new Set(pages.map((page) => page.group));
  return (
    unique.size >= rules.fullSiteMinPages &&
    deep.size >= rules.fullSiteMinScrollPages &&
    seconds >= rules.fullSiteMinSeconds &&
    rules.requiredPageGroups.every((group) => groups.has(group))
  );
}
export async function updateEngagement(
  tx: PrismaTx,
  s: TrackingSession,
  views: number,
  depth: number,
  ms: number,
) {
  if (!views && !depth && !ms) return;
  const activeDurationMs = Math.min(2_147_483_647, s.activeDurationMs + ms);
  const updated = await tx.trackingSession.update({
    where: { id: s.id },
    data: {
      maxScrollDepth: Math.max(s.maxScrollDepth, depth),
      pagesViewedCount: { increment: views },
      activeDurationMs,
      activeDurationSeconds: Math.floor(activeDurationMs / 1000),
    },
  });
  if (updated.isFullSiteBrowsed) return;
  const rules = await tx.trackingConfiguration.findUniqueOrThrow({ where: { id: 'default' } });
  if (
    updated.activeDurationSeconds < rules.fullSiteMinSeconds ||
    updated.pagesViewedCount < rules.fullSiteMinPages ||
    updated.maxScrollDepth < rules.fullSiteMinScrollPercent
  )
    return;
  const pages = await tx.$queryRaw<PageEvidence[]>`
   SELECT v.page_path AS path, v.properties->>'page_group' AS "group",
      COALESCE(max((d.properties->>'depth')::integer),0) AS depth
   FROM tracking_events v LEFT JOIN tracking_events d ON v.session_id=d.session_id
    AND d.event_name='scroll_depth' AND v.page_path=d.page_path
    AND v.properties->>'page_view_id'=d.properties->>'page_view_id'
   WHERE v.session_id=${s.id} AND v.event_name='page_view'
   GROUP BY 1,2`;
  if (!evaluateBrowsing(pages, updated.activeDurationSeconds, rules)) return;
  await tx.trackingSession.update({ where: { id: s.id }, data: { isFullSiteBrowsed: true } });
  await record(tx, s, {
    key: 'browsed:' + s.id,
    name: 'full_site_browsed',
    category: 'engagement',
    properties: {
      unique_pages: new Set(pages.map((p) => p.path)).size,
      active_seconds: updated.activeDurationSeconds,
    },
  });
}
