import type { PrismaTx, TrackingSession } from '@homeservicemarketplace/database';
import { fromHeader, record } from './tracking.repository';

export async function stitch(tx: PrismaTx, s: TrackingSession, userId: string) {
  const leads = await tx.registrationLead.findMany({
    where: { sessionId: s.id },
    select: { id: true },
  });
  const matches = await tx.appInstallAttribution.findMany({
    where: {
      OR: [{ matchedSessionId: s.id }, ...(s.installId ? [{ installId: s.installId }] : [])],
    },
    select: { installId: true, userId: true },
  });
  const installs = new Set(matches.map((row) => row.installId));
  if (s.installId) installs.add(s.installId);
  const sources = [
    { sourceType: 'session', sourceValue: s.id },
    { sourceType: 'anonymous', sourceValue: s.anonymousId },
    ...leads.map((lead) => ({ sourceType: 'lead', sourceValue: lead.id })),
    ...[...installs].map((sourceValue) => ({ sourceType: 'install', sourceValue })),
  ];
  // Concurrent sessions on a shared device must not reassign the same source.
  // Acquire keys in stable order, then inspect the winner of any insertion race.
  sources.sort((a, b) => a.sourceValue.localeCompare(b.sourceValue));
  await tx.identityLink.createMany({
    data: sources.map((source) => ({ ...source, userId, sessionId: s.id })),
    skipDuplicates: true,
  });
  const conflict = await tx.identityLink.findFirst({
    where: { OR: sources, userId: { not: userId } },
  });
  if (
    conflict ||
    matches.some((m) => m.userId && m.userId !== userId) ||
    (s.userId && s.userId !== userId)
  ) {
    await tx.trackingAdminAudit.create({
      data: { actorId: userId, action: 'identity.conflict', targetId: s.id },
    });
    await tx.identityLink.deleteMany({ where: { sessionId: s.id, userId } });
    return null;
  }
  const current = await tx.trackingSession.update({ where: { id: s.id }, data: { userId } });
  await tx.registrationLead.updateMany({
    where: { sessionId: s.id, userId: null },
    data: { userId },
  });
  if (installs.size)
    await tx.appInstallAttribution.updateMany({
      where: { installId: { in: [...installs] }, userId: null },
      data: { userId },
    });
  await tx.trackingOutbox.createMany({
    skipDuplicates: true,
    data: { kind: 'identity', sessionId: s.id, idempotencyKey: 'identity:' + s.id },
  });
  return current;
}

export function completedSteps(value: unknown, step: string) {
  const previous = Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : [];
  return [...new Set([...previous, step])];
}

// Called exclusively by the successful activation/submission transactions.
// The capability refers to an already consented journey, never a body user ID.
export async function verifiedRegistration(
  tx: PrismaTx,
  header: string | undefined,
  userId: string,
  role: 'customer' | 'provider',
) {
  if (!header) return;
  const existing = await fromHeader(tx, header);
  if (!existing) return;
  const s = await stitch(tx, existing, userId);
  if (!s) return;
  // Everyone gets a customer role on first activation. A professional's
  // onboarding is complete only after submitting their application.
  if (role === 'customer' && s.role === 'provider') return;
  const lead = await tx.registrationLead.findUnique({
    where: { sessionId_role: { sessionId: s.id, role } },
  });
  const start = await tx.trackingEvent.findFirst({
    where: { sessionId: s.id, role, eventName: 'signup_started' },
    orderBy: { occurredAt: 'asc' },
  });
  const now = new Date();
  if (role === 'customer' && lead) {
    await record(tx, s, {
      key: 'verified:' + s.id + ':' + role,
      name: 'otp_verified',
      category: 'registration',
      role,
      leadId: lead.id,
      step: 'otp_verified',
      platform: 'backend',
    });
  }
  const key = 'signup:' + role + ':' + userId;
  const id = await record(tx, s, {
    key,
    name: 'sign_up_completed',
    category: 'registration',
    role,
    leadId: lead?.id,
    step: 'signup_completed',
    platform: 'backend',
    properties: {
      registration_channel: s.platform === 'web' ? 'web' : s.platform + '_app',
      first_touch_utm: s.firstTouchUtm,
      last_touch_utm: s.lastTouchUtm,
      attributed_link_id: s.attributedLinkId,
      time_to_complete_seconds: Math.max(
        0,
        Math.floor(
          (now.getTime() - (start?.occurredAt ?? lead?.startedAt ?? s.startedAt).getTime()) / 1000,
        ),
      ),
    },
  });
  if (lead && lead.status !== 'completed') {
    await tx.registrationLead.update({
      where: { id: lead.id },
      data: {
        status: 'completed',
        currentStep: 'signup_completed',
        lastCompletedStep: 'signup_completed',
        stepsCompleted: completedSteps(
          role === 'customer'
            ? completedSteps(lead.stepsCompleted, 'otp_verified')
            : lead.stepsCompleted,
          'signup_completed',
        ),
        completedAt: now,
        lastActivityAt: now,
        recoveryEnvelope: null,
        recoveryConsent: false,
      },
    });
  }
  // The provider may resume in a fresh authenticated session. Close only
  // records already bound to this verified account, never contact-hash matches.
  await tx.registrationLead.updateMany({
    where: { userId, role, status: { not: 'completed' }, session: { consentGranted: true } },
    data: {
      status: 'completed',
      currentStep: 'signup_completed',
      lastCompletedStep: 'signup_completed',
      completedAt: now,
      recoveryEnvelope: null,
      recoveryConsent: false,
    },
  });
  if (!id) return;
  if (s.attributedLinkId)
    await tx.trackingLink.update({
      where: { id: s.attributedLinkId },
      data: { signupsCount: { increment: 1 } },
    });
  if (s.marketingConsent)
    await tx.trackingOutbox.create({
      data: {
        kind: 'conversion',
        sessionId: s.id,
        eventId: id,
        idempotencyKey: 'conversion:' + id,
      },
    });
}
