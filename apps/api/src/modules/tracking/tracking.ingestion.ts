import type { TrackingSessionInput, TrackingClientEvent } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { activeLink, record, sessionFor, type EdgeRegion } from './tracking.repository';
import { updateEngagement } from './tracking.engagement';
import { noteError } from './tracking.leads';

export async function ingest(
  tx: PrismaTx,
  input: TrackingSessionInput & { events: TrackingClientEvent[] },
  geo: EdgeRegion,
) {
  const s = await sessionFor(tx, input, geo);
  const lead = await tx.registrationLead.findUnique({
    where: { sessionId_role: { sessionId: s.id, role: s.role } },
  });
  let views = 0,
    depth = 0,
    ms = 0,
    accepted = 0;
  for (const e of input.events) {
    const at = new Date(e.occurred_at);
    if (e.event_name === 'registration_error') {
      if (await noteError(tx, s, e.event_id, at, e.properties, false, e.idempotency_key))
        accepted++;
      continue;
    }
    const link =
      e.event_name === 'link_opened' ? await activeLink(tx, e.properties.link_slug) : null;
    if (e.event_name === 'link_opened' && !link) continue;
    const props = e.properties;
    const id = await record(tx, s, {
      id: e.event_id,
      key: 'client:' + e.idempotency_key,
      name: e.event_name,
      category: e.event_category,
      leadId: lead?.id,
      step: 'step_name' in props ? props.step_name : undefined,
      linkId: link?.id,
      at,
      path: 'path' in props ? props.path : input.context.path,
      locale: input.context.locale,
      properties: link
        ? { link_slug: link.slug, campaign_name: link.campaign, target_url: link.destinationUrl }
        : props,
    });
    if (!id) continue;
    accepted++;
    if (e.event_name === 'page_view') views++;
    if (e.event_name === 'scroll_depth') depth = Math.max(depth, e.properties.depth);
    if (e.event_name === 'engagement_heartbeat') ms += e.properties.active_duration_ms;
    if (link)
      await tx.trackingLink.update({
        where: { id: link.id },
        data: { clicksCount: { increment: 1 } },
      });
    if (e.event_name === 'ux_friction_detected' && lead && lead.status !== 'completed') {
      await tx.registrationLead.update({
        where: { id: lead.id },
        data: {
          currentStep: e.properties.step_name,
          ...(e.properties.kind === 'hesitation' ? { status: 'needs_help' } : {}),
        },
      });
    }
  }
  await updateEngagement(tx, s, views, depth, ms);
  return { accepted };
}
