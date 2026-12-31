import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EmailDelivery, PrismaTx } from '@homeservicemarketplace/database';

import { WhatsAppAuthAdapter, WhatsAppDeliveryError } from '../auth-channel/whatsapp-auth.adapter';
import {
  whatsAppFailureLogFields,
  type WhatsAppProviderAcceptance,
} from '../auth-channel/whatsapp-auth.transport';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../prisma/prisma.service';
import { nextAttemptAt, type RetryPolicy } from '../outbox/outbox.retry';
import { EmailDeliveryRepository } from './email-delivery.repository';
import { MailEnvelopeCipher, recipientHash } from './mail-envelope.cipher';
import { classifyMailFailure } from './mail-errors';
import { mailLocale } from './mail-locale';
import { MailMetrics } from './mail.metrics';
import {
  MAIL_TRANSPORT,
  MailPort,
  type MailIntent,
  type MailMessage,
  type MailSendResult,
  type MailTicket,
} from './mail.port';
import { MAIL_ENVELOPE_CIPHER } from './mail.tokens';
import { mayDeliverMarketplace } from './marketplace-recipient';
import type { MailRenderContext, RenderedMail } from './templates/mail-templates';
import {
  isMailTemplateId,
  renderMail,
  templateCategory,
  validateTemplateVars,
} from './templates/mail-templates';

/** Per recipient, per template, per window — for the templates an ANONYMOUS
 *  caller can trigger for someone else's address. A second line of defence
 *  behind the route throttles, which are per client: this one is per
 *  ADDRESS, so rotating IPs cannot turn the platform into a mail cannon
 *  aimed at one inbox. Over the limit nothing is recorded or sent, and the
 *  caller's public response is unchanged (no enumeration signal).
 *
 *  Email login codes still require a password. WhatsApp login is passwordless,
 *  so its initial codes and resends also consume this recipient budget. Pending
 *  phone registration shares the same budget, including the original signup,
 *  so moving between signup and login cannot reset the recipient ceiling. The
 *  issuing transaction holds the account lock so count + insert is serialized.
 *  Email signup, restarts and resends all use the registration template. */
export const AUTH_THROTTLE = { limit: 6, windowMs: 15 * 60_000 } as const;
const WHATSAPP_SIGN_IN_TEMPLATES = ['auth.login_otp', 'auth.registration_otp'] as const;
const THROTTLED_TEMPLATES: ReadonlySet<string> = new Set([
  'auth.password_reset',
  'auth.password_reset_otp',
  'auth.email_verification',
  'auth.registration_otp',
  'auth.email_contact_otp',
]);

const MAX_ATTEMPTS = { AUTH: 6, NOTIFICATION: 8 } as const;

const RETRY_POLICY: RetryPolicy = { baseMs: 5_000, capMs: 300_000, jitter: 0.2 };

/**
 * R21 — durable outbound mail.
 *
 *   enqueue()  inside the producer's transaction: validate, throttle, seal the
 *              envelope, insert EmailDelivery. Rolled back with the producer.
 *   dispatch() after commit: one immediate attempt (ADR 0004 keeps OTP and
 *              reset mail synchronous because the user is waiting). Never
 *              throws; a failure leaves the row QUEUED for the dispatcher.
 *   process()  one attempt on a claimed row, shared with MailDispatcher.
 *
 * Provider ACCEPTANCE (status ACCEPTED) is the most this class can know.
 * DELIVERED / BOUNCED / COMPLAINED come only from verified feedback.
 */
@Injectable()
export class DurableMailService extends MailPort {
  private readonly log = new Logger(DurableMailService.name);
  private readonly instanceId = `${process.pid}-${randomUUID().slice(0, 8)}`;

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailPort,
    @Inject(MAIL_ENVELOPE_CIPHER) private readonly cipher: MailEnvelopeCipher,
    private readonly repo: EmailDeliveryRepository,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly metrics: MailMetrics,
    @Optional() private readonly whatsapp?: WhatsAppAuthAdapter,
  ) {
    super();
  }

  /** Raw transport passthrough for any caller that renders its own message. */
  send(message: MailMessage): Promise<MailSendResult | void> {
    return this.transport.send(message);
  }

  protected override renderContext(): MailRenderContext {
    return { frontendUrl: this.config.get('FRONTEND_URL') ?? null };
  }

  override async enqueue(intent: MailIntent, tx?: PrismaTx): Promise<MailTicket> {
    const vars = validateTemplateVars(intent.template, intent.vars);
    if (
      intent.channel === 'whatsapp' &&
      intent.template !== 'marketplace.activity' &&
      !isOtpTemplate(intent.template)
    )
      throw new WhatsAppDeliveryError('EENVELOPE');
    const category = templateCategory(intent.template);
    const hash = recipientHash(intent.channel === 'whatsapp' ? `whatsapp:${intent.to}` : intent.to);
    const db = tx ?? (this.prisma.client as unknown as PrismaTx);

    const phoneSignIn =
      intent.channel === 'whatsapp' &&
      WHATSAPP_SIGN_IN_TEMPLATES.some((template) => template === intent.template);
    if (THROTTLED_TEMPLATES.has(intent.template) || phoneSignIn) {
      const since = new Date(Date.now() - AUTH_THROTTLE.windowMs);
      const recent = await this.repo.countRecent(
        hash,
        phoneSignIn ? WHATSAPP_SIGN_IN_TEMPLATES : intent.template,
        since,
        db,
      );
      if (recent >= AUTH_THROTTLE.limit) {
        this.metrics.attemptsTotal.inc({ category, outcome: 'throttled' });
        this.log.warn({ msg: 'mail.delivery.throttled', template: intent.template });
        return { deliveryId: null, intent: null };
      }
    }

    const messageKey = intent.messageKey ?? `${intent.template}:${randomUUID()}`;
    const row = await this.repo.insertIfAbsent(
      {
        messageKey,
        category,
        template: intent.template,
        userId: intent.userId ?? null,
        recipientHash: hash,
        envelope: this.cipher.seal(messageKey, {
          to: intent.to.trim(),
          vars,
          channel: intent.channel ?? 'email',
          ...(intent.channel !== 'whatsapp' && intent.locale ? { locale: intent.locale } : {}),
        }),
        expiresAt: intent.expiresAt,
        maxAttempts: MAX_ATTEMPTS[category],
      },
      db,
    );
    return { deliveryId: row.id, intent: null };
  }

  override async dispatch(ticket: MailTicket): Promise<void> {
    if (!ticket.deliveryId) return;
    try {
      const row = await this.repo.claimOne(
        ticket.deliveryId,
        this.instanceId,
        this.config.get('MAIL_DISPATCH_LEASE_MS'),
      );
      // Already claimed by the dispatcher, already sent, or not yet due.
      if (!row) return;
      await this.process(row, this.instanceId);
    } catch (err) {
      // The row is durable; the dispatcher will pick it up when the lease
      // lapses. Never surface a mail failure to an auth response.
      this.log.error({
        msg: 'mail.delivery.dispatch_failed',
        deliveryId: ticket.deliveryId,
        errClass: classifyMailFailure(err).failureClass,
      });
    }
  }

  /** One attempt on a row this worker has claimed (status SENDING, leasedBy
   *  = workerId). Every exit writes a fenced transition. */
  async process(row: EmailDelivery, workerId: string): Promise<void> {
    const category = row.category;
    const close = async (
      status: 'FAILED' | 'EXPIRED' | 'SUPPRESSED',
      cls: string,
      attempts: number,
      smtp: number | null = null,
      details: ReturnType<typeof whatsAppFailureLogFields> & {
        channel?: 'email' | 'whatsapp';
      } = {},
    ) => {
      await this.repo.markClosed(row.id, workerId, status, attempts, cls, smtp);
      this.metrics.attemptsTotal.inc({ category, outcome: closedOutcome(status, cls) });
      const level = status === 'FAILED' ? 'error' : 'warn';
      this.log[level]({
        msg: 'mail.delivery.closed',
        deliveryId: row.id,
        template: row.template,
        status,
        errClass: cls,
        smtpCode: smtp,
        ...details,
      });
    };

    if (row.expiresAt.getTime() <= Date.now()) return close('EXPIRED', 'expired', row.attempts);
    if (!isMailTemplateId(row.template)) return close('FAILED', 'unknown_template', row.attempts);

    const envelope = row.envelope ? this.cipher.open(row.messageKey, row.envelope) : null;
    if (!envelope) return close('FAILED', 'undecryptable', row.attempts);

    // Only NOTIFICATION mail honours suppression. AUTH mail was requested by
    // the recipient seconds ago and is their only way back into the account;
    // feedback must never silently revoke access (see RISKS.md, policy P-2).
    if (category === 'NOTIFICATION' && (await this.repo.isSuppressed(row.recipientHash))) {
      return close('SUPPRESSED', 'suppressed', row.attempts);
    }

    let rendered: RenderedMail;
    try {
      rendered = renderMail(row.template, envelope.vars as never, {
        ...this.renderContext(),
        locale: envelope.channel === 'whatsapp' ? undefined : mailLocale(envelope.locale),
      });
    } catch {
      return close('FAILED', 'invalid_vars', row.attempts);
    }

    const attempts = row.attempts + 1;
    try {
      let result: MailSendResult | void = undefined;
      let whatsappAcceptance: WhatsAppProviderAcceptance | undefined;
      if (row.template === 'marketplace.activity') {
        const vars = validateTemplateVars(row.template, envelope.vars);
        const eligible =
          row.userId &&
          category === 'NOTIFICATION' &&
          (await mayDeliverMarketplace(
            this.prisma.client,
            row.userId,
            vars,
            envelope.channel ?? 'email',
            envelope.to,
          ));
        if (!eligible) return close('SUPPRESSED', 'no_longer_eligible', row.attempts);
      }
      if (envelope.channel === 'whatsapp') {
        if (!this.whatsapp)
          throw new WhatsAppDeliveryError('EAUTH', {
            operation: 'configuration',
            reason: 'not_configured',
          });
        if (row.template === 'marketplace.activity' && rendered.notice) {
          whatsappAcceptance = await this.whatsapp.sendNotice(envelope.to, rendered.notice);
        } else {
          if (!isOtpTemplate(row.template)) throw new WhatsAppDeliveryError('EENVELOPE');
          const vars = validateTemplateVars(row.template, envelope.vars);
          if (!('code' in vars)) throw new WhatsAppDeliveryError('EENVELOPE');
          whatsappAcceptance = await this.whatsapp.sendCode(envelope.to, vars.code);
        }
      } else {
        const { subject, text, html } = rendered;
        result = await this.transport.send({
          to: envelope.to,
          subject,
          text,
          html,
          messageId: this.messageIdFor(row.id),
        });
      }
      const smtpCode = (result && result.smtpCode) ?? null;
      await this.repo.markAccepted(row.id, workerId, attempts, smtpCode);
      this.metrics.attemptsTotal.inc({ category, outcome: 'accepted' });
      this.log.log({
        msg: 'mail.delivery.accepted',
        deliveryId: row.id,
        template: row.template,
        attempts,
        channel: envelope.channel ?? 'email',
        ...(whatsappAcceptance && {
          provider: whatsappAcceptance.provider,
          providerMessageId: whatsappAcceptance.messageId,
          deliveryConfirmed: false,
        }),
      });
    } catch (err) {
      const { failureClass, smtpCode } = classifyMailFailure(err);
      const details = {
        channel: envelope.channel ?? 'email',
        ...whatsAppFailureLogFields(err),
      };
      if (failureClass === 'permanent')
        return close('FAILED', 'permanent', attempts, smtpCode, details);
      const when = nextAttemptAt(attempts, row.maxAttempts, new Date(), RETRY_POLICY);
      if (when === null)
        return close(
          'FAILED',
          failureClass === 'config' ? 'config' : 'transient',
          attempts,
          smtpCode,
          details,
        );
      if (when.getTime() >= row.expiresAt.getTime())
        return close('EXPIRED', 'expired', attempts, smtpCode, details);
      await this.repo.markRetry(row.id, workerId, attempts, when, failureClass, smtpCode);
      this.metrics.attemptsTotal.inc({ category, outcome: failureClass });
      const level = failureClass === 'config' ? 'error' : 'warn';
      this.log[level]({
        msg: 'mail.delivery.retry_scheduled',
        deliveryId: row.id,
        template: row.template,
        attempts,
        errClass: failureClass,
        smtpCode,
        nextAttemptAt: when.toISOString(),
        ...details,
      });
    }
  }

  /** `<deliveryId@sender-domain>` — stable for every retry of one intent and
   *  the correlation key provider feedback carries back. */
  messageIdFor(deliveryId: string): string {
    return `<${deliveryId}@${senderDomain(this.config.get('SMTP_FROM'))}>`;
  }
}

function closedOutcome(status: 'FAILED' | 'EXPIRED' | 'SUPPRESSED', cls: string): string {
  if (status === 'EXPIRED') return 'expired';
  if (status === 'SUPPRESSED') return 'suppressed';
  if (cls === 'undecryptable' || cls === 'config') return cls;
  return cls === 'transient' ? 'exhausted' : 'permanent';
}

export function senderDomain(from: string): string {
  const match = /@([A-Za-z0-9.-]+)>?\s*$/.exec(from.trim());
  return match?.[1]?.toLowerCase() ?? 'localhost';
}

/** Inverse of messageIdFor; null for anything we did not mint. */
export function deliveryIdFromMessageId(messageId: string): string | null {
  const match = /^<?([a-z0-9]{20,40})@[A-Za-z0-9.-]+>?$/.exec(messageId.trim());
  return match?.[1] ?? null;
}

function isOtpTemplate(template: string): boolean {
  return [
    'auth.registration_otp',
    'auth.login_otp',
    'auth.password_reset_otp',
    'auth.phone_verification_otp',
  ].includes(template);
}
