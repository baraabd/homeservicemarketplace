import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { TrackingOutbox, TrackingSession } from '@homeservicemarketplace/database';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { leadState } from './tracking.leads';
import { openContact, recoveryKey, signature } from './tracking.privacy';
import { recoveryAllowed } from './tracking-recovery';
import { record } from './tracking.repository';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const LOOKBACK = 7 * DAY;
const MAX_ATTEMPTS = 6;
const CLAIM_MS = 30_000;
const PAGE = 100;

@Injectable()
export class TrackingWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrackingWorker.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  private nextSweep = 0;
  constructor(
    private readonly db: PrismaService,
    private readonly config: AppConfigService,
  ) {}
  onModuleInit() {
    if (!this.config.isTest && this.config.get('TRACKING_WORKER_ENABLED')) {
      this.timer = setInterval(() => void this.tick(), 15_000);
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      if (Date.now() >= this.nextSweep) {
        await this.sweep();
        this.nextSweep = Date.now() + MINUTE;
      }
      await this.dispatch();
    } catch {
      this.logger.error({ code: 'TRACKING_WORKER_FAILED' });
    } finally {
      this.busy = false;
    }
  }

  async sweep(now = new Date()) {
    const db = this.db.client;
    const rules = await db.trackingConfiguration.findUniqueOrThrow({ where: { id: 'default' } });
    const cutoff = new Date(now.valueOf() - rules.abandonedThresholdMinutes * MINUTE);
    const inactive = await db.registrationLead.findMany({
      where: { status: 'in_progress', lastActivityAt: { lt: cutoff } },
      take: PAGE,
      orderBy: { lastActivityAt: 'asc' },
      select: { id: true, updatedAt: true },
    });
    for (const candidate of inactive) await this.expire(candidate, cutoff);
    const expiry = new Date(now.valueOf() - this.config.get('TRACKING_RETENTION_DAYS') * DAY);
    // Bounded deletes keep maintenance off the hot write path. Session child
    // rows are FK cascaded, including encrypted recovery material and jobs.
    await db.$executeRaw`DELETE FROM tracking_sessions WHERE id IN
    (SELECT id FROM tracking_sessions WHERE last_seen_at < timezone('UTC', ${expiry}::timestamptz) ORDER BY last_seen_at LIMIT ${PAGE})`;
    await db.$executeRaw`DELETE FROM admin_audit_logs WHERE id IN
    (SELECT id FROM admin_audit_logs WHERE created_at < timezone('UTC', ${expiry}::timestamptz) ORDER BY created_at LIMIT ${PAGE})`;
  }

  async expire(candidate: { id: string; updatedAt: Date }, cutoff: Date) {
    await this.db.client.$transaction(async (tx) => {
      const won = await tx.registrationLead.updateMany({
        where: { ...candidate, status: 'in_progress', lastActivityAt: { lt: cutoff } },
        data: { status: leadState('in_progress', 'timeout') },
      });
      if (!won.count) return;
      const lead = await tx.registrationLead.findUniqueOrThrow({
        where: { id: candidate.id },
        include: { session: true },
      });
      const id = await record(tx, lead.session, {
        key: 'abandoned:' + recoveryKey(lead),
        name: 'registration_abandoned',
        category: 'registration',
        role: lead.role,
        leadId: lead.id,
        step: lead.currentStep ?? undefined,
        platform: 'backend',
      });
      if (id && recoveryAllowed(lead, this.config))
        await tx.trackingOutbox.createMany({
          skipDuplicates: true,
          data: {
            kind: 'recovery',
            sessionId: lead.sessionId,
            eventId: id,
            leadId: lead.id,
            idempotencyKey: recoveryKey(lead),
          },
        });
    });
  }

  async dispatch() {
    const db = this.db.client;
    const jobs = await db.trackingOutbox.findMany({
      where: { deliveredAt: null, deadAt: null, nextAttemptAt: { lte: new Date() } },
      orderBy: { nextAttemptAt: 'asc' },
      take: PAGE,
    });
    for (const job of jobs) await this.runJob(job);
  }

  async runJob(job: TrackingOutbox) {
    const db = this.db.client;
    const attempt = job.attempts + 1;
    const lease = await db.trackingOutbox.updateMany({
      where: {
        id: job.id,
        attempts: job.attempts,
        deliveredAt: null,
        deadAt: null,
        nextAttemptAt: { lte: new Date() },
      },
      data: { attempts: attempt, nextAttemptAt: new Date(Date.now() + CLAIM_MS) },
    });
    if (!lease.count) return;
    const where = { id: job.id, attempts: attempt };
    try {
      const session = await db.trackingSession.findUnique({ where: { id: job.sessionId } });
      if (session?.consentGranted) {
        if (job.kind === 'identity') await this.backfill(session);
        else await this.deliver(job, session);
      }
      await db.trackingOutbox.updateMany({ where, data: { deliveredAt: new Date() } });
    } catch {
      const dead = attempt >= MAX_ATTEMPTS;
      this.logger.warn({
        code: dead ? 'TRACKING_DEAD_LETTER' : 'TRACKING_RETRY',
        jobId: job.id,
        attempt,
      });
      await db.trackingOutbox.updateMany({
        where,
        data: dead
          ? { deadAt: new Date() }
          : { nextAttemptAt: new Date(Date.now() + 2 ** attempt * MINUTE) },
      });
    }
  }

  private async backfill(s: TrackingSession) {
    if (!s.userId) return;
    // Only consented sessions for which the authenticated user proved ownership
    // are eligible, never other devices based on a client-supplied anonymous ID.
    await this.db.client.trackingEvent.updateMany({
      where: {
        sessionId: s.id,
        userId: null,
        occurredAt: { gte: new Date(Date.now() - LOOKBACK) },
      },
      data: { userId: s.userId },
    });
  }

  private async deliver(job: TrackingOutbox, session: TrackingSession) {
    const secret = this.config.get('TRACKING_WEBHOOK_SECRET');
    const recovery = job.kind === 'recovery';
    const url = this.config.get(recovery ? 'TRACKING_RECOVERY_URL' : 'TRACKING_CONVERSION_URL');
    if (!secret || !url) throw new Error('TRACKING_DESTINATION_UNAVAILABLE');
    let payload: object;
    if (recovery) {
      const lead =
        job.leadId &&
        (await this.db.client.registrationLead.findUnique({ where: { id: job.leadId } }));
      const key = this.config.get('TRACKING_RECOVERY_KEY');
      if (
        !key ||
        !lead ||
        !lead.recoveryEnvelope ||
        lead.sessionId !== session.id ||
        !recoveryAllowed({ ...lead, session }, this.config) ||
        job.idempotencyKey !== recoveryKey(lead)
      )
        return;
      payload = {
        event_name: 'registration_recovery',
        lead_id: lead.id,
        role: lead.role,
        step_name: lead.currentStep,
        contact: openContact(lead.recoveryEnvelope, session.id, key),
      };
    } else {
      if (!session.marketingConsent || !job.eventId) return;
      const event = await this.db.client.trackingEvent.findFirst({
        where: { id: job.eventId, sessionId: session.id, eventName: 'sign_up_completed' },
      });
      if (!event) return;
      payload = {
        event_id: event.id,
        event_name: event.eventName,
        role: event.role,
        occurred_at: event.occurredAt,
        properties: event.properties,
      };
    }
    const time = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify(payload);
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      body,
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': job.idempotencyKey,
        'X-Tracking-Timestamp': time,
        'X-Tracking-Signature': signature(secret, time, body),
      },
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('TRACKING_DELIVERY_FAILED');
  }
}
