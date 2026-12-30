import {
  TRACKING_CUSTOMER_STEPS,
  TRACKING_PROVIDER_STEPS,
  type TrackingClientEvent,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx, TrackingSession } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../config/app-config.service';
import { completedSteps } from './tracking.identity';
import { protectContact, sealContact } from './tracking.privacy';
import { record } from './tracking.repository';
import type { Feedback, Progress } from './tracking.schema';

export function leadState(status: string, action: 'progress' | 'feedback' | 'timeout') {
  if (status === 'completed') return status;
  if (action === 'feedback' || status === 'needs_help') return 'needs_help';
  return action === 'timeout' ? 'abandoned' : 'in_progress';
}
export async function progress(
  tx: PrismaTx,
  s: TrackingSession,
  input: Progress,
  config: AppConfigService,
) {
  const { step_name: step, role } = input;
  const scope = { sessionId: s.id, role };
  const old = await tx.registrationLead.findUnique({ where: { sessionId_role: scope } });
  if (old?.status === 'completed') return;
  const written = await record(tx, s, {
    key: 'progress:' + input.idempotency_key,
    name: step,
    category: 'registration',
    role,
    step,
    leadId: old?.id,
    path: input.context.path,
  });
  if (!written) return;
  const steps: readonly string[] =
    role === 'customer' ? TRACKING_CUSTOMER_STEPS : TRACKING_PROVIDER_STEPS;
  const currentStep = steps[steps.indexOf(step) + 1] ?? step;
  const contact = input.contact
    ? {
        ...protectContact(input.contact, config.get('TRACKING_CONTACT_PEPPER')),
        recoveryConsent: s.recoveryConsent,
        recoveryEnvelope: s.recoveryConsent
          ? sealContact(input.contact, s.id, config.get('TRACKING_RECOVERY_KEY'))
          : null,
      }
    : undefined;
  if (!old && contact) {
    const earlier = await tx.trackingEvent.findMany({
      where: { ...scope, eventCategory: { in: ['registration', 'friction', 'error'] } },
      select: { eventName: true, properties: true, occurredAt: true },
      orderBy: { occurredAt: 'asc' },
    });
    const helpRequested = earlier.some((e) => e.eventName === 'help_requested');
    const reason = earlier
      .slice()
      .reverse()
      .find((e) => e.eventName === 'friction_feedback')?.properties;
    const frictionReason =
      reason &&
      typeof reason === 'object' &&
      !Array.isArray(reason) &&
      typeof reason.reason === 'string'
        ? reason.reason
        : null;
    const errors = earlier.filter((e) => e.eventName === 'registration_error');
    const lead = await tx.registrationLead.create({
      data: {
        ...scope,
        ...contact,
        userId: s.userId,
        startedAt: earlier[0]?.occurredAt,
        helpRequested,
        frictionReason,
        status: helpRequested || frictionReason ? 'needs_help' : 'in_progress',
        errorCount: errors.length,
        hasTechnicalError: errors.length > 0,
        lastCompletedStep: step,
        currentStep,
        stepsCompleted: [
          ...new Set(earlier.map((e) => e.eventName).filter((name) => steps.includes(name))),
        ],
      },
    });
    await tx.trackingEvent.updateMany({
      where: { ...scope, leadId: null },
      data: { leadId: lead.id },
    });
    if (s.userId)
      await tx.identityLink.createMany({
        skipDuplicates: true,
        data: { sourceType: 'lead', sourceValue: lead.id, userId: s.userId, sessionId: s.id },
      });
  } else if (old) {
    const advances = steps.indexOf(step) >= steps.indexOf(old.lastCompletedStep ?? '');
    await tx.registrationLead.update({
      where: { id: old.id },
      data: {
        ...contact,
        lastActivityAt: new Date(),
        status: leadState(old.status, 'progress'),
        ...(advances ? { lastCompletedStep: step, currentStep } : {}),
        stepsCompleted: completedSteps(old.stepsCompleted, step),
      },
    });
  }
}

export async function feedback(tx: PrismaTx, s: TrackingSession, input: Feedback) {
  const { role, step_name: step, reason } = input;
  const lead = await tx.registrationLead.findUnique({
    where: { sessionId_role: { sessionId: s.id, role } },
  });
  if (lead?.status === 'completed') return;
  const id = await record(tx, s, {
    key: 'feedback:' + input.idempotency_key,
    name: reason ? 'friction_feedback' : 'help_requested',
    category: 'friction',
    step,
    role,
    leadId: lead?.id,
    properties: reason ? { reason } : {},
  });
  if (id && lead)
    await tx.registrationLead.update({
      where: { id: lead.id },
      data: {
        status: leadState(lead.status, 'feedback'),
        currentStep: step,
        lastActivityAt: new Date(),
        ...(reason ? { frictionReason: reason } : { helpRequested: true }),
      },
    });
}
type Failure = Extract<TrackingClientEvent, { event_name: 'registration_error' }>['properties'];
export async function noteError(
  tx: PrismaTx,
  s: TrackingSession,
  id: string,
  at: Date,
  fields: Failure,
  server = false,
  idempotencyKey = id,
) {
  const lead = await tx.registrationLead.findUnique({
    where: { sessionId_role: { sessionId: s.id, role: s.role } },
  });
  const written = await record(tx, s, {
    key: server ? 'error:' + id : 'client:' + idempotencyKey,
    id,
    name: 'registration_error',
    category: 'error',
    at,
    step: fields.step_name,
    properties: fields,
    leadId: lead?.id,
    platform: server ? 'backend' : s.platform,
  });
  if (written && lead && lead.status !== 'completed') {
    await tx.registrationLead.update({
      where: { id: lead.id },
      data: {
        errorCount: { increment: 1 },
        hasTechnicalError: true,
        lastErrorSummary: fields.error_code,
        currentStep: fields.step_name,
        lastActivityAt: new Date(),
      },
    });
  }
  return written;
}
