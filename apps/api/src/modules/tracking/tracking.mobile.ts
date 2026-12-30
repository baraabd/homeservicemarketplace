import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { randomUUID } from 'node:crypto';
import { allowedUtm, authenticMmp, digest } from './tracking.privacy';
import { record } from './tracking.repository';
import { mmpSchema, parseInput, type MobileEvent } from './tracking.schema';

export function signedPostback(
  secret: string | undefined,
  time: string | undefined,
  sig: string | undefined,
  body: unknown,
) {
  if (!Buffer.isBuffer(body) || !authenticMmp(secret, time, sig, body)) {
    throw new UnauthorizedException({ code: 'TRACKING_INVALID_SIGNATURE' });
  }
  let value: unknown;
  try {
    value = JSON.parse(body.toString('utf8'));
  } catch {
    throw new BadRequestException({ code: 'TRACKING_INVALID_INPUT' });
  }
  return parseInput(mmpSchema, value);
}

// Partner callbacks can arrive out of order. An open is not an install, and a
// delayed match may supply the link only after the install was first observed.
export async function attributeInstall(tx: PrismaTx, e: MobileEvent) {
  const installId = e.install_id;
  const role = e.app_role === 'provider_app' ? 'provider' : 'customer';
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${installId}, 1))`;
  const old = await tx.appInstallAttribution.findUnique({ where: { installId } });
  if (old && (old.platform !== e.platform || old.appType !== role))
    throw new BadRequestException({ code: 'TRACKING_INSTALL_CONFLICT' });
  const duplicate = await tx.trackingEvent.findFirst({
    where: {
      OR: [
        { id: e.event_id },
        { idempotencyKey: 'mmp:' + e.idempotency_key },
        { installId, eventName: e.event_name },
      ],
    },
    select: { id: true },
  });
  if (duplicate) return;
  const existing = await tx.trackingSession.findFirst({
    where: e.session_id
      ? { id: e.session_id }
      : old?.matchedSessionId
        ? { id: old.matchedSessionId }
        : { installId, consentGranted: true },
    orderBy: { lastSeenAt: 'desc' },
  });
  if (
    (e.session_id && !existing) ||
    (existing &&
      (!existing.consentGranted ||
        (old?.userId && existing.userId && old.userId !== existing.userId) ||
        (existing.installId && existing.installId !== installId)))
  )
    throw new BadRequestException({ code: 'TRACKING_INSTALL_CONFLICT' });
  const link = e.attributed_link_id
    ? await tx.trackingLink.findFirst({ where: { id: e.attributed_link_id, isActive: true } })
    : null;
  const linkId = old?.linkId ?? link?.id ?? existing?.attributedLinkId ?? null;
  const marketing = e.marketing_consent && (existing?.marketingConsent ?? true);
  const utm = allowedUtm(e.utm, marketing);
  const s =
    existing ??
    (await tx.trackingSession.create({
      data: {
        id: randomUUID(),
        sessionToken: digest(randomUUID()),
        anonymousId: randomUUID(),
        installId,
        platform: e.platform,
        role,
        landingPage: '/open',
        firstTouchUtm: utm,
        lastTouchUtm: utm,
        attributedLinkId: linkId,
        consentGranted: true,
        marketingConsent: marketing,
      },
    }));
  const occurred = new Date(e.occurred_at);
  const id = await record(
    tx,
    { ...s, installId },
    {
      key: 'mmp:' + e.idempotency_key,
      id: e.event_id,
      name: e.event_name,
      category: 'app_install',
      platform: e.platform,
      role,
      at: occurred,
      linkId: linkId ?? undefined,
      properties: { app_role: e.app_role, platform: e.platform, utm },
    },
  );
  if (!id) return;
  const installedAt =
    old?.installedAt ??
    (e.event_name === 'app_installed' ? new Date(e.installed_at ?? e.occurred_at) : null);
  const firstOpenedAt = old?.firstOpenedAt ?? (e.event_name === 'app_first_open' ? occurred : null);
  const common = {
    linkId,
    installedAt,
    firstOpenedAt,
    matchedSessionId: s.id,
    userId: old?.userId ?? s.userId,
  };
  await tx.appInstallAttribution.upsert({
    where: { installId },
    create: { ...common, installId, platform: e.platform, appType: role, utmData: utm },
    update: { ...common, ...(Object.keys(utm).length ? { utmData: utm } : {}) },
  });
  if (!s.installId || (!s.attributedLinkId && linkId)) {
    await tx.trackingSession.update({
      where: { id: s.id },
      data: {
        ...(s.platform !== 'web' ? { installId } : {}),
        attributedLinkId: s.attributedLinkId ?? linkId,
      },
    });
  }
  if (linkId && installedAt && !(old?.installedAt && old.linkId)) {
    await tx.trackingLink.update({
      where: { id: linkId },
      data: { appInstallsCount: { increment: 1 } },
    });
    await tx.trackingEvent.updateMany({
      where: { installId, eventCategory: 'app_install', linkId: null },
      data: { linkId },
    });
  }
}
