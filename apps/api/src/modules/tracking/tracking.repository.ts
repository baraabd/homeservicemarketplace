import { ForbiddenException } from '@nestjs/common';
import type { Prisma, PrismaTx, TrackingSession } from '@homeservicemarketplace/database';
import type {
  TRACKING_CATEGORIES,
  TrackingSessionInput,
  TrackingUtm,
} from '@homeservicemarketplace/contracts';
import { allowedUtm, digest } from './tracking.privacy';
import { uuid } from './tracking.schema';

export interface EdgeRegion {
  country?: string;
  region?: string;
}

export async function activeLink(tx: PrismaTx, slug?: string) {
  return slug ? tx.trackingLink.findFirst({ where: { slug, isActive: true } }) : null;
}

// The public session ID is searchable. Only a separate, unguessable capability
// can append to it. Serialize batches before reading or incrementing counters.
export async function lockSession(tx: PrismaTx, id: string, token: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM tracking_sessions WHERE id=${id}
   AND session_token=${digest(token)} AND consent_granted FOR UPDATE`;
  return rows.length ? tx.trackingSession.findUnique({ where: { id } }) : null;
}

export async function fromHeader(tx: PrismaTx, header?: string) {
  const [id, token, ...extra] = header?.split('.') ?? [];
  if (extra.length || !uuid.safeParse(id).success || !uuid.safeParse(token).success) return null;
  return lockSession(tx, id, token);
}

export async function sessionFor(tx: PrismaTx, input: TrackingSessionInput, geo: EdgeRegion = {}) {
  const { session_id: id, session_token: token, context: c, platform, role } = input;
  if (id === token || token === input.anonymous_id)
    throw new ForbiddenException({ code: 'TRACKING_INVALID_SESSION' });
  const link = await activeLink(tx, c.link_slug);
  const install =
    input.install_id && platform !== 'web'
      ? await tx.appInstallAttribution.findUnique({
          where: { installId: input.install_id },
          select: { linkId: true, utmData: true, platform: true },
        })
      : null;
  const matching = install?.platform === platform ? install : null;
  const referrer =
    matching?.utmData && typeof matching.utmData === 'object' && !Array.isArray(matching.utmData)
      ? (matching.utmData as TrackingUtm)
      : {};
  const lastTouchUtm = allowedUtm(
    Object.keys(c.utm_last).length ? c.utm_last : referrer,
    input.marketing_consent,
  );
  const common = {
    lastTouchUtm,
    attributedLinkId:
      link?.id ?? (Object.keys(c.utm_last).length ? null : (matching?.linkId ?? null)),
    marketingConsent: input.marketing_consent,
    recoveryConsent: input.recovery_consent,
  };
  await tx.trackingSession.createMany({
    skipDuplicates: true,
    data: {
      id,
      sessionToken: digest(token),
      anonymousId: input.anonymous_id,
      platform,
      role,
      ...geo,
      installId: input.install_id,
      deviceType: c.device_type,
      os: c.os,
      browser: c.browser,
      landingPage: c.path,
      referrer: c.referrer,
      firstTouchUtm: allowedUtm(
        Object.keys(c.utm_first).length ? c.utm_first : referrer,
        input.marketing_consent,
      ),
      consentGranted: true,
      ...common,
    },
  });
  const existing = await lockSession(tx, id, token);
  if (
    !existing ||
    existing.anonymousId !== input.anonymous_id ||
    existing.platform !== platform ||
    (existing.installId && existing.installId !== input.install_id)
  )
    throw new ForbiddenException({ code: 'TRACKING_INVALID_SESSION' });
  if (existing.recoveryConsent && !common.recoveryConsent) {
    await tx.registrationLead.updateMany({
      where: { sessionId: id },
      data: { recoveryConsent: false, recoveryEnvelope: null },
    });
  }
  return tx.trackingSession.update({
    where: { id },
    data: {
      ...common,
      ...(!Object.keys(lastTouchUtm).length && !link
        ? {
            lastTouchUtm: existing.lastTouchUtm ?? {},
            attributedLinkId: existing.attributedLinkId ?? common.attributedLinkId,
          }
        : {}),
      role: role === 'visitor' ? existing.role : role,
      installId: input.install_id,
      lastSeenAt: new Date(),
    },
  });
}

export type StoredEvent = {
  id?: string;
  key: string;
  name: string;
  category: (typeof TRACKING_CATEGORIES)[number];
  role?: string;
  leadId?: string;
  step?: string;
  path?: string;
  at?: Date;
  platform?: string;
  linkId?: string;
  properties?: Prisma.InputJsonObject;
  locale?: string;
};

// INSERT ON CONFLICT DO NOTHING keeps the entire transaction usable on replay.
// Every side effect depends on this insert actually winning.
export async function record(tx: PrismaTx, s: TrackingSession, e: StoredEvent) {
  const [written] = await tx.trackingEvent.createManyAndReturn({
    skipDuplicates: true,
    select: { id: true },
    data: {
      id: e.id,
      idempotencyKey: e.key,
      eventName: e.name,
      eventCategory: e.category,
      sessionId: s.id,
      anonymousId: s.anonymousId,
      role: e.role ?? s.role,
      platform: e.platform ?? s.platform,
      userId: s.userId,
      leadId: e.leadId,
      stepName: e.step,
      pagePath: e.path,
      installId: s.installId,
      linkId: e.linkId ?? s.attributedLinkId,
      occurredAt: e.at ?? new Date(),
      properties: e.properties ?? {},
      context: {
        path: e.path ?? s.landingPage,
        referrer: s.referrer,
        utm_first: s.firstTouchUtm,
        utm_last: s.lastTouchUtm,
        device_type: s.deviceType,
        browser: s.browser,
        os: s.os,
        locale: e.locale,
        country_code: s.country,
        region_code: s.region,
      },
    },
  });
  return written?.id;
}

export async function withdraw(tx: PrismaTx, id: string, token: string) {
  const s = await lockSession(tx, id, token);
  if (!s) return;
  // Cascades clear identifiers, contact envelopes, events and queued delivery.
  // A minimal revoked row prevents an in-flight batch recreating the session.
  await tx.trackingSession.delete({ where: { id } });
  await tx.trackingSession.create({
    data: {
      id,
      sessionToken: s.sessionToken,
      anonymousId: '',
      platform: 'web',
      landingPage: '/',
      firstTouchUtm: {},
      lastTouchUtm: {},
      consentGranted: false,
    },
  });
}
