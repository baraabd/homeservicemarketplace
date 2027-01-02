import { saveMailLocale, type MailLocale } from '../../../../infrastructure/mail/mail-locale';
import { verifiedRegistration, stitch } from '../../../tracking/tracking.identity';
import { fromHeader } from '../../../tracking/tracking.repository';
import { enqueueMarketplaceEvent } from '../../../notifications/marketplace/events';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { lockAuthAccount } from '../../../../infrastructure/persistence/iam/auth-account-lock';
import {
  retryPublicCodeCollision,
  type PrismaTx,
  type User,
} from '@homeservicemarketplace/database';

import { AuthChannelService } from '../../../../infrastructure/auth-channel/auth-channel.service';
import { OtpDeliveryService } from '../../../../infrastructure/auth-channel/otp-delivery.service';
import {
  contactIdentity,
  hasVerifiedContact,
  maskContact,
  ownsContact,
  type ContactIdentityInput,
} from '../helpers/contact-identity';
import { AppConfigService } from '../../../../config/app-config.service';
import { type MailTicket } from '../../../../infrastructure/mail/mail.port';
import { RoleRepository } from '../../../../infrastructure/persistence/iam/role.repository';
import { UserRepository } from '../../../../infrastructure/persistence/iam/user.repository';
import { TransactionRunner } from '../../../../infrastructure/prisma/transaction.runner';
import { AppError } from '../../../../shared/errors/app-error';
import { SecurityEventsBus } from '../../../../shared/security-events/security-events.bus';
import {
  acceptStaffInvitation,
  staffLoginEligible,
} from '../../../staff-management/staff-invitation';
import { requireStaff } from '../../../staff-management/require-staff';
import { hasStaffRole, LEGAL_LOCALES } from '@homeservicemarketplace/contracts';

import { AuditService } from '../../audit/audit.service';
import { isDedicatedTechnicalAccount } from '../../authorization/technical-role';
import { LegalAcceptanceService } from '../../legal/legal-acceptance.service';
import { isInGoodStanding } from '../helpers/account-standing';
import { isWhatsAppLoginChallenge, WHATSAPP_LOGIN_CHALLENGE_PREFIX } from '../helpers/otp-codec';
import { LoginAttemptService } from './login-attempt.service';
import {
  OTP_CODE_LENGTH,
  OTP_TTL_MINUTES,
  OtpService,
  type OtpDeliveryBinding,
  type ConsumedOtp,
} from './otp.service';
import {
  SessionService,
  type BrowserLogoutCookies,
  type DeviceMetadata,
  type IssuedSession,
} from './session.service';

// Store only the input attached to this particular verification challenge.
// A second sign-in must never inherit someone else's name or consent.
const signupSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  legalAcceptance: z.object({
    termsVersion: z.string().min(1).max(64),
    privacyVersion: z.string().min(1).max(64),
    locale: z.enum(LEGAL_LOCALES),
  }),
});
type Signup = z.infer<typeof signupSchema>;
export type RegistrationInput = Signup & ContactIdentityInput;
export type LoginInput = ContactIdentityInput;

export interface ClientContext {
  tracking?: string;
  locale?: MailLocale;
  device: DeviceMetadata;
  requestId: string | null;
}

export interface LoginResult {
  user: User;
  roles: string[];
  issued: IssuedSession;
}

// Shape returned by register()/login() when OTP gating is in effect and the
// endpoint produced a challenge to the client. The caller (controller) then
// serialises this to the OtpChallengeResponse DTO.
export interface OtpChallengeIssuance {
  challengeId: string;
  expiresInSeconds: number;
  codeLength: number;
  channel?: 'email' | 'whatsapp';
  maskedDestination?: string;
}

@Injectable()
export class AuthenticationService {
  private readonly logger = new Logger(AuthenticationService.name);

  constructor(
    private readonly users: UserRepository,
    private readonly roles: RoleRepository,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly attempts: LoginAttemptService,
    private readonly tx: TransactionRunner,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    // D-2/D-4: post-commit notification so already-connected sockets are torn
    // down when a session dies. Publishing through a bus rather than injecting
    // the gateway keeps IAM free of a dependency on the realtime transport.
    private readonly securityEvents: SecurityEventsBus,
    private readonly legal: LegalAcceptanceService,
    private readonly channels: AuthChannelService,
    private readonly delivery: OtpDeliveryService,
  ) {}

  async register(input: RegistrationInput, ctx: ClientContext): Promise<OtpChallengeIssuance> {
    const signup = validatedSignup(input);
    this.legal.assertAcceptable(signup.legalAcceptance);
    return this.begin(contactIdentity(input), ctx, signup);
  }

  async login(input: LoginInput, ctx: ClientContext): Promise<OtpChallengeIssuance> {
    return this.begin(contactIdentity(input), ctx);
  }

  // Both entry points perform the same KDF, send only after commit and return
  // the same shape. No role, consent or verified contact is granted here.
  private async begin(
    contact: OtpDeliveryBinding,
    ctx: ClientContext,
    signup?: Signup,
  ): Promise<OtpChallengeIssuance> {
    const startedAt = Date.now();
    const neutral = fakeOtpEnvelope(
      contact,
      contact.channel === 'whatsapp' ? WHATSAPP_LOGIN_CHALLENGE_PREFIX : '',
    );
    try {
      const prepared = await this.otp.prepare('LOGIN_OTP', contact);
      const result = await retryPublicCodeCollision(
        () =>
          this.tx.run(async (trx) => {
            await this.channels.assertAllowed(contact.channel, trx);
            if (contact.channel === 'whatsapp') this.channels.assertWhatsAppReady();
            let user = await this.findByContact(contact, trx);
            if (user) {
              const accountId = user.id;
              await lockAuthAccount(trx, accountId);
              user = await this.findByContact(contact, trx);
              // Never follow contact reassignment to a different account.
              if (!user || user.id !== accountId) return null;
            } else {
              user = await this.users.create(
                {
                  email: contact.channel === 'email' ? contact.destination : null,
                  phoneNumber: contact.channel === 'whatsapp' ? contact.destination : null,
                  firstName: '',
                  lastName: '',
                },
                trx,
              );
            }

            const purpose = await this.signInPurpose(user, contact, trx);
            if (!purpose) return null;
            const challenge = await this.otp.issue(
              user.id,
              purpose,
              trx,
              contact,
              prepared,
              purpose === 'REGISTRATION_OTP' && signup ? { signupData: signup } : {},
            );
            const ticket = await this.delivery.enqueue(
              {
                locale: ctx.locale,
                ...contact,
                userId: user.id,
                rawCode: challenge.rawCode,
                purpose,
                expiresAt: challenge.expiresAt,
              },
              trx,
            );
            assertOtpTicket(ticket);
            return { challenge, ticket };
          }),
        'User',
      );

      if (!result) return neutral;
      this.dispatchAfterCommit(result.ticket);
      return {
        ...neutral,
        challengeId: result.challenge.challengeId,
        expiresInSeconds: result.challenge.expiresInSeconds,
      };
    } catch (error) {
      // Do not convert an unrelated constraint violation or infrastructure
      // failure into an apparently successful delivery.
      if (isDuplicateIdentity(error) || error instanceof OtpDeliverySuppressedError) return neutral;
      throw error;
    } finally {
      await this.padAntiEnum(startedAt);
    }
  }

  /** Re-evaluate the exact contact and account under the same lock on issue,
   * resend and verification. Only an empty, unprivileged pending signup may
   * become a customer. Team accounts must prove their assigned email via OTP. */
  private async signInPurpose(user: User, contact: OtpDeliveryBinding, trx: PrismaTx) {
    if (
      !ownsContact(user, contact) ||
      !user.isActive ||
      user.deletedAt ||
      this.attempts.isLocked(user) ||
      user.mfaEnabled
    )
      return null;
    if (user.status === 'PENDING_VERIFICATION') {
      if (
        user.firstName ||
        user.lastName ||
        user.emailVerifiedAt ||
        user.phoneVerifiedAt ||
        (contact.channel === 'email' ? user.phoneNumber !== null : user.email !== null) ||
        (await this.users.listRoles(user.id, trx)).length !== 0
      )
        return null;
      return 'REGISTRATION_OTP' as const;
    }
    if (!isInGoodStanding(user)) return null;
    const staffEligible = await staffLoginEligible(trx, user.id, Boolean(user.emailVerifiedAt));
    if (staffEligible !== null) {
      return staffEligible && contact.channel === 'email' && !user.phoneNumber
        ? ('LOGIN_OTP' as const)
        : null;
    }
    if (hasVerifiedContact(user, contact)) return 'LOGIN_OTP' as const;
    if (contact.channel === 'email' && !user.phoneNumber) {
      const memberships = await this.users.listRoles(user.id, trx);
      if (isDedicatedTechnicalAccount(memberships.map(({ role }) => role.name)))
        return 'LOGIN_OTP' as const;
    }
    return null;
  }

  /** Check the public namespace before token lookup so real and decoy IDs have
   * the same policy response. Both login and signup use LOGIN_OTP preparation.
   * The stored delivery binding must independently match this namespace. */
  private async requireChallengeChannel(
    challengeId: string,
    tx: PrismaTx,
  ): Promise<OtpDeliveryBinding['channel']> {
    const channel = isWhatsAppLoginChallenge(challengeId) ? 'whatsapp' : 'email';
    await this.channels.assertAllowed(channel, tx);
    return channel;
  }

  async verifyOtp(
    challengeId: string,
    rawCode: string,
    ctx: ClientContext,
    signup?: Signup,
  ): Promise<LoginResult> {
    // Successful consumption, activation, policy acceptance, session issuance
    // and audit share one commit. Wrong guesses commit as rejection verdicts.
    const result = await this.tx.run(async (trx) => {
      const channel = await this.requireChallengeChannel(challengeId, trx);
      const verdict = await this.otp.verifyForLogin(challengeId, rawCode, trx);
      if ('rejection' in verdict) return verdict;
      const { consumed } = verdict;
      const contact = boundContact(consumed, channel);
      let user = await this.users.findById(consumed.userId, trx);
      if (!user || (await this.signInPurpose(user, contact, trx)) !== consumed.purpose)
        throw invalidOtp();

      const registering = consumed.purpose === 'REGISTRATION_OTP';
      const firstProof = !hasVerifiedContact(user, contact);
      if (registering) {
        // Only a valid proof can reveal that signup is needed. A 409 rolls
        // back consumption, so completing signup needs the SAME live proof,
        // under its original expiry, attempts and single-use constraints.
        const details = consumed.signupData ?? signup;
        if (details == null) throw new ConflictException({ code: 'AUTH_SIGNUP_REQUIRED' });
        const profile = validatedSignup(details);
        this.legal.assertAcceptable(profile.legalAcceptance);
        const customer = await this.roles.findByName('customer', trx);
        if (!customer) throw new AppError('DEPENDENCY_UNAVAILABLE', 'Sign-up is unavailable.', 503);
        const activated = await trx.user.updateMany({
          where: { id: user.id, deletedAt: null, isActive: true, status: 'PENDING_VERIFICATION' },
          data: {
            firstName: profile.firstName,
            lastName: profile.lastName,
            ...verifiedContactData(contact),
            status: 'ACTIVE',
          },
        });
        if (activated.count !== 1) throw invalidOtp();
        await this.legal.recordSignupAcceptance(user.id, profile.legalAcceptance, trx);
        await this.users.assignRole(user.id, customer.id, trx);
        await this.audit.record(
          { type: 'USER_REGISTERED', userId: user.id, ...auditContext(ctx) },
          trx,
        );
      } else if (!hasVerifiedContact(user, contact)) {
        // signInPurpose admits only an administrator-provisioned team email.
        await trx.user.update({ where: { id: user.id }, data: verifiedContactData(contact) });
      }

      if (!hasVerifiedContact(user, contact)) {
        await this.audit.record(
          {
            type: contact.channel === 'whatsapp' ? 'PHONE_VERIFIED' : 'EMAIL_VERIFIED',
            metadata: { channel: contact.channel },
            userId: user.id,
            ...auditContext(ctx),
          },
          trx,
        );
        user = await this.users.findById(consumed.userId, trx);
      }
      if (!user || !hasVerifiedContact(user, contact) || !isInGoodStanding(user))
        throw invalidOtp();
      await this.attempts.recordSuccess(user.id, trx);
      const roles = (await this.users.listRoles(user.id, trx)).map((r) => r.role.name);
      if (hasStaffRole(roles)) {
        if (firstProof) await acceptStaffInvitation(trx, user.id);
        else await requireStaff(trx, user.id);
      }
      if (ctx.locale) await saveMailLocale(trx, user.id, ctx.locale);
      if (registering) await notifyCustomerActivation(trx, user.id, ctx.tracking);
      const issued = await this.sessions.createForLogin(
        { userId: user.id, roles, device: ctx.device, requestId: ctx.requestId },
        trx,
      );
      await this.audit.record(
        {
          type: 'LOGIN_SUCCESS',
          userId: user.id,
          ...auditContext(ctx),
          metadata: { channel: contact.channel },
        },
        trx,
      );
      if (ctx.tracking && !registering && !hasStaffRole(roles)) {
        const session = await fromHeader(trx, ctx.tracking);
        if (session) await stitch(trx, session, user.id);
      }
      return { value: { user, roles, issued } };
    });
    if ('rejection' in result) throw result.rejection;
    return result.value;
  }

  async resendOtp(challengeId: string, ctx: ClientContext): Promise<{ expiresInSeconds: number }> {
    const startedAt = Date.now();
    try {
      const result = await this.tx.run(async (trx) => {
        const channel = await this.requireChallengeChannel(challengeId, trx);
        const challenge = await this.otp.resend(challengeId, trx);
        const contact = boundContact(challenge, channel);
        const user = await this.users.findById(challenge.userId, trx);
        if (!user || (await this.signInPurpose(user, contact, trx)) !== challenge.purpose)
          throw invalidOtp();
        const ticket = await this.delivery.enqueue(
          {
            locale: ctx.locale,
            ...contact,
            userId: user.id,
            rawCode: challenge.rawCode,
            purpose: challenge.purpose,
            expiresAt: new Date(Date.now() + challenge.expiresInSeconds * 1000),
          },
          trx,
        );
        assertOtpTicket(ticket);
        await this.audit.record(
          {
            type: 'OTP_RESENT',
            userId: user.id,
            ...auditContext(ctx),
            metadata: { channel: contact.channel, purpose: challenge.purpose },
          },
          trx,
        );
        return { expiresInSeconds: challenge.expiresInSeconds, ticket };
      });
      this.dispatchAfterCommit(result.ticket);
      return { expiresInSeconds: result.expiresInSeconds };
    } finally {
      await this.padAntiEnum(startedAt);
    }
  }

  // --- Refresh ------------------------------------------------------------
  // Two-step: peek to discover userId (so we can resolve current roles),
  // then rotate atomically with those roles baked into the new access token.
  // Roles are re-resolved on every refresh — revokes propagate within one
  // refresh cycle regardless of access-token cache state.
  async refresh(params: {
    refreshTokenRaw: string;
    device: DeviceMetadata;
    requestId: string | null;
  }): Promise<{ issued: IssuedSession; roles: string[]; userId: string }> {
    const peek = await this.sessions.peekByRefreshRaw(params.refreshTokenRaw);
    if (!peek) throw new UnauthorizedException({ code: 'AUTH_REFRESH_INVALID' });

    // Sprint 01 hardening: load the current user and reject any account
    // that is no longer in good standing BEFORE minting a new access
    // token. Rotating roles alone let a still-live refresh token keep
    // issuing access tokens for a user who was since deleted,
    // deactivated, suspended, or locked. All bad states collapse to the
    // same AUTH_REFRESH_INVALID code so refresh never leaks the reason —
    // the client re-authenticates and login surfaces the precise state.
    const currentUser = await this.users.findById(peek.userId);
    if (!isInGoodStanding(currentUser)) {
      throw new UnauthorizedException({ code: 'AUTH_REFRESH_INVALID' });
    }

    const roleRows = await this.users.listRoles(peek.userId);
    const roles = roleRows.map((r) => r.role.name);

    const issued = await this.sessions.rotate({
      presentedRefreshRaw: params.refreshTokenRaw,
      roles,
      device: params.device,
      requestId: params.requestId,
    });
    return { issued, roles, userId: issued.session.userId };
  }

  async logoutMobile(raw: string, ctx: ClientContext): Promise<void> {
    const session = await this.sessions.peekByRefreshRaw(raw);
    if (session?.clientKind === 'MOBILE') await this.logout(session.userId, session.id, ctx);
  }

  async logoutBrowser(cookies: BrowserLogoutCookies, ctx: ClientContext): Promise<void> {
    const session = await this.sessions.findBrowserLogoutSession(cookies);
    if (session) await this.logout(session.userId, session.id, ctx);
  }

  // Logout ends only this device's refresh lineage, not other devices. The
  // lineage lock closes a concurrent refresh/logout race. Revocation + audit
  // commit together; every affected socket is notified only after commit.
  async logout(userId: string, sessionId: string, ctx: ClientContext): Promise<void> {
    const revokedIds = await this.tx.run(async (trx) => {
      const revoked = await this.sessions.revokeById(sessionId, trx);
      if (!revoked.length) return revoked;
      await this.audit.record(
        {
          type: 'LOGOUT',
          userId,
          ipAddress: ctx.device.ipAddress,
          userAgent: ctx.device.userAgent,
          requestId: ctx.requestId,
          metadata: { sessionId },
        },
        trx,
      );
      return revoked;
    });
    for (const revokedId of revokedIds)
      this.securityEvents.emitSessionRevoked({ userId, sessionId: revokedId });
  }

  // D-2 — logout-all kills EVERY session for the user, so every access token
  // and every refresh token the account holds is dead on the next request.
  async logoutAll(userId: string, ctx: ClientContext): Promise<number> {
    const count = await this.tx.run(async (trx) => {
      await lockAuthAccount(trx, userId);
      const revoked = await this.sessions.revokeAllForUser(userId, trx);
      await this.audit.record(
        {
          type: 'LOGOUT_ALL',
          userId,
          ipAddress: ctx.device.ipAddress,
          userAgent: ctx.device.userAgent,
          requestId: ctx.requestId,
          metadata: { revokedSessionCount: revoked },
        },
        trx,
      );
      return revoked;
    });
    this.securityEvents.emitAllSessionsRevoked({ userId, reason: 'logout-all' });
    return count;
  }

  requestPhoneEnrollment(
    userId: string,
    phoneNumber: string,
    sessionId: string,
    ctx: ClientContext,
  ): Promise<OtpChallengeIssuance> {
    return this.requestContactEnrollment(userId, contactIdentity({ phoneNumber }), sessionId, ctx);
  }

  requestEmailEnrollment(
    userId: string,
    email: string,
    sessionId: string,
    ctx: ClientContext,
  ): Promise<OtpChallengeIssuance> {
    return this.requestContactEnrollment(userId, contactIdentity({ email }), sessionId, ctx);
  }

  /** A pending contact is stored only on the challenge, never trusted as a login identifier. */
  private async requestContactEnrollment(
    userId: string,
    contact: OtpDeliveryBinding,
    sessionId: string,
    ctx: ClientContext,
  ): Promise<OtpChallengeIssuance> {
    const startedAt = Date.now();
    const purpose = contact.channel === 'whatsapp' ? 'PHONE_VERIFICATION_OTP' : 'EMAIL_CONTACT_OTP';
    if (contact.channel === 'whatsapp') this.channels.assertWhatsAppReady();
    try {
      const prepared = await this.otp.prepare(purpose, contact);
      const result = await this.tx.run(async (trx) => {
        await lockAuthAccount(trx, userId);
        const user = await this.users.findById(userId, trx);
        if (!user || !isInGoodStanding(user) || this.attempts.isLocked(user))
          throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
        await requireActiveSession(trx, userId, sessionId);
        const owner = await this.findByContact(contact, trx);
        if (
          owner &&
          owner.id !== user.id &&
          (await this.signInPurpose(owner, contact, trx)) !== 'REGISTRATION_OTP'
        ) {
          await this.otp.invalidateEnrollment(user.id, purpose, trx);
          return null;
        }
        const challenge = await this.otp.issue(user.id, purpose, trx, contact, prepared, {
          sessionId,
        });
        const ticket = await this.delivery.enqueue(
          {
            locale: ctx.locale,
            ...contact,
            userId: user.id,
            rawCode: challenge.rawCode,
            purpose,
            expiresAt: challenge.expiresAt,
          },
          trx,
        );
        assertOtpTicket(ticket);
        await this.audit.record(
          {
            type:
              contact.channel === 'whatsapp'
                ? 'PHONE_VERIFICATION_REQUESTED'
                : 'EMAIL_VERIFICATION_RESENT',
            userId: user.id,
            ipAddress: ctx.device.ipAddress,
            userAgent: ctx.device.userAgent,
            requestId: ctx.requestId,
            metadata: { channel: contact.channel, purpose, reason: 'contact-link-requested' },
          },
          trx,
        );
        return { challenge, ticket };
      });
      if (!result) return fakeOtpEnvelope(contact);
      this.dispatchAfterCommit(result.ticket);
      return {
        ...fakeOtpEnvelope(contact),
        challengeId: result.challenge.challengeId,
        expiresInSeconds: result.challenge.expiresInSeconds,
      };
    } catch (error) {
      if (error instanceof OtpDeliverySuppressedError) return fakeOtpEnvelope(contact);
      throw error;
    } finally {
      await this.padAntiEnum(startedAt);
    }
  }

  verifyPhoneEnrollment(
    userId: string,
    challengeId: string,
    rawCode: string,
    sessionId: string,
    ctx: ClientContext,
  ): Promise<void> {
    return this.verifyContactEnrollment(userId, challengeId, rawCode, sessionId, 'whatsapp', ctx);
  }

  verifyEmailEnrollment(
    userId: string,
    challengeId: string,
    rawCode: string,
    sessionId: string,
    ctx: ClientContext,
  ): Promise<void> {
    return this.verifyContactEnrollment(userId, challengeId, rawCode, sessionId, 'email', ctx);
  }

  private async verifyContactEnrollment(
    userId: string,
    challengeId: string,
    rawCode: string,
    sessionId: string,
    channel: OtpDeliveryBinding['channel'],
    ctx: ClientContext,
  ): Promise<void> {
    try {
      const result = await this.tx.run(async (trx) => {
        const verdict =
          channel === 'whatsapp'
            ? await this.otp.verifyForPhoneEnrollment(challengeId, rawCode, trx, {
                userId,
                sessionId,
              })
            : await this.otp.verifyForEmailEnrollment(challengeId, rawCode, trx, {
                userId,
                sessionId,
              });
        if ('rejection' in verdict) return verdict;
        const { consumed } = verdict;
        if (consumed.userId !== userId || consumed.channel !== channel || !consumed.destination)
          throw new BadRequestException({ code: 'AUTH_OTP_INVALID' });
        const user = await this.users.findById(userId, trx);
        if (!user || !isInGoodStanding(user) || this.attempts.isLocked(user))
          throw new BadRequestException({ code: 'AUTH_OTP_INVALID' });
        await requireActiveSession(trx, userId, sessionId);
        const contact = { channel, destination: consumed.destination };
        // A role-less signup initiated by someone else must not reserve a
        // contact indefinitely. Release only this exact, still-empty pending
        // reservation after the signed-in user has proved possession.
        const owner = await this.findByContact(contact, trx);
        if (owner && owner.id !== userId) {
          await lockAuthAccount(trx, owner.id);
          const current = await this.findByContact(contact, trx);
          if (
            !current ||
            owner.id !== current.id ||
            (await this.signInPurpose(current, contact, trx)) !== 'REGISTRATION_OTP'
          )
            throw invalidOtp();
          await this.otp.invalidateForUser(current.id, trx);
          await trx.user.update({
            where: { id: current.id },
            data: {
              email: `released-${randomUUID()}@deleted.invalid`,
              phoneNumber: null,
              isActive: false,
              deletedAt: new Date(),
              status: 'DELETED',
            },
          });
        }
        await trx.user.update({
          where: { id: userId },
          data: {
            ...(channel === 'whatsapp'
              ? { phoneNumber: consumed.destination }
              : { email: consumed.destination }),
            ...verifiedContactData(contact),
          },
        });
        await this.otp.invalidateForUser(userId, trx);
        await this.audit.record(
          {
            type: channel === 'whatsapp' ? 'PHONE_VERIFIED' : 'EMAIL_VERIFIED',
            userId,
            ipAddress: ctx.device.ipAddress,
            userAgent: ctx.device.userAgent,
            requestId: ctx.requestId,
            metadata: { channel, reason: 'contact-linked' },
          },
          trx,
        );
        return { success: true as const };
      });
      if ('rejection' in result) throw result.rejection;
    } catch (error) {
      if (isDuplicateIdentity(error)) throw new BadRequestException({ code: 'AUTH_OTP_INVALID' });
      throw error;
    }
  }

  private dispatchAfterCommit(ticket: MailTicket): void {
    // Suppress provider latency and errors; the committed outbox owns retries.
    void this.delivery.dispatch(ticket).catch(() => {
      this.logger.error({ msg: 'otp.delivery.failed' });
    });
  }

  private findByContact(contact: OtpDeliveryBinding, trx?: PrismaTx) {
    return contact.channel === 'whatsapp'
      ? this.users.findByPhoneNumber(contact.destination, trx)
      : this.users.findByEmail(contact.destination, trx);
  }

  // --- Helpers ------------------------------------------------------------
  // Sleep until the elapsed time since `startedAt` reaches the configured
  // floor. Closes the timing side-channel between the existing-user and
  // unknown-user paths in challenge issuance and resend.
  private async padAntiEnum(startedAt: number): Promise<void> {
    const floor = this.config.get('AUTH_ANTI_ENUM_DELAY_MS');
    if (!floor || floor <= 0) return;
    const remaining = floor - (Date.now() - startedAt);
    if (remaining > 0) await new Promise((r) => setTimeout(r, remaining));
  }
}

function validatedSignup(input: unknown): Signup {
  const signup = signupSchema.safeParse(input);
  if (!signup.success) throw new BadRequestException({ code: 'VALIDATION_ERROR' });
  return signup.data;
}

function invalidOtp() {
  return new BadRequestException({ code: 'AUTH_OTP_INVALID' });
}

function auditContext(ctx: ClientContext) {
  return {
    ipAddress: ctx.device.ipAddress,
    userAgent: ctx.device.userAgent,
    requestId: ctx.requestId,
  };
}

async function requireActiveSession(trx: PrismaTx, userId: string, sessionId: string) {
  const matching = await trx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM "Session"
    WHERE "id" = ${sessionId} AND "userId" = ${userId} AND "revokedAt" IS NULL
    AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC') FOR UPDATE`;
  if (!matching.length) throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
}

async function notifyCustomerActivation(tx: PrismaTx, userId: string, tracking?: string) {
  await verifiedRegistration(tx, tracking, userId, 'customer');
  await enqueueMarketplaceEvent(tx, { event: 'registered', userId, registeredAs: 'customer' });
}

function verifiedContactData(contact: OtpDeliveryBinding) {
  return contact.channel === 'whatsapp'
    ? { phoneVerifiedAt: new Date() }
    : { emailVerifiedAt: new Date() };
}

function boundContact(
  challenge: Pick<ConsumedOtp, 'channel' | 'destination'>,
  expected: OtpDeliveryBinding['channel'],
): OtpDeliveryBinding {
  if (challenge.channel !== expected || !challenge.destination) throw invalidOtp();
  return { channel: challenge.channel, destination: challenge.destination };
}

function fakeOtpEnvelope(contact?: OtpDeliveryBinding, prefix = ''): OtpChallengeIssuance {
  return {
    challengeId: prefix + randomBytes(24).toString('base64url'),
    expiresInSeconds: OTP_TTL_MINUTES * 60,
    codeLength: OTP_CODE_LENGTH,
    ...(contact ? { channel: contact.channel, maskedDestination: maskContact(contact) } : {}),
  };
}

function isDuplicateIdentity(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const constraints = ['User_email_key', 'user_email_lower_uniq', 'User_phoneNumber_key'];
  if (error.code === '23505' && 'constraint' in error)
    return typeof error.constraint === 'string' && constraints.includes(error.constraint);
  if (
    error.code !== 'P2002' ||
    !('meta' in error) ||
    !error.meta ||
    typeof error.meta !== 'object' ||
    !('target' in error.meta)
  )
    return false;
  const target = error.meta.target;
  return typeof target === 'string'
    ? constraints.includes(target)
    : Array.isArray(target) && target.length === 1 && ['email', 'phoneNumber'].includes(target[0]);
}

class OtpDeliverySuppressedError extends AppError {
  constructor() {
    super('RATE_LIMITED', 'Too many verification requests. Please try again later.', 429);
  }
}

function assertOtpTicket(ticket: MailTicket): void {
  // No delivery means no new guesses and no invalidation of the last delivered code.
  // Throw inside the owning transaction so token rotation and attempt counters roll back.
  if (ticket.deliveryId === null && ticket.intent === null) throw new OtpDeliverySuppressedError();
}
