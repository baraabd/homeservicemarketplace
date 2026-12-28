import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { DeleteAccountRequest } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';

import { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import { lockAuthAccount } from '../../infrastructure/persistence/iam/auth-account-lock';
import { SessionRepository } from '../../infrastructure/persistence/iam/session.repository';
import { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import { SecurityEventsBus } from '../../shared/security-events/security-events.bus';
import { AuditService } from '../iam/audit/audit.service';
import { isActiveSession } from '../iam/authentication/helpers/session-policy';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';

const RECENT_LOGIN_MS = 10 * 60_000;

@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly transactions: TransactionRunner,
    private readonly sessions: SessionRepository,
    private readonly providers: ProviderProfileRepository,
    private readonly audit: AuditService,
    private readonly events: SecurityEventsBus,
  ) {}

  async remove(actor: AuthenticatedUser, input: DeleteAccountRequest): Promise<void> {
    const userId = actor.id;
    if (input.expectedUserId !== userId) throw new ConflictException({ code: 'ACCOUNT_CHANGED' });

    await this.transactions.run(
      async (tx) => {
        await lockAuthAccount(tx, userId);
        const providerId = await this.authorize(tx, actor);
        if (providerId) await this.providers.lockByUserId(userId, tx);
        await assertSettled(tx, userId, providerId);

        const now = new Date();
        await tx.verificationToken.deleteMany({ where: { userId } });
        await this.sessions.revokeAllForUser(userId, tx);
        await tx.pushDevice.deleteMany({ where: { userId } });
        await tx.oauthAccount.deleteMany({ where: { userId } });
        await tx.mfaBackupCode.deleteMany({ where: { userId } });
        await tx.userRole.deleteMany({ where: { userId } });
        await tx.userProfile.deleteMany({ where: { userId } });
        // A replayed outbox event must encounter the original deduplication key.
        await tx.notification.updateMany({
          where: { userId },
          data: { deletedAt: now, title: '', body: '', deepLink: null, metadata: {} },
        });
        const applications = await tx.adminAccessRequest.updateManyAndReturn({
          where: { userId, status: 'PENDING' },
          data: { status: 'CANCELLED', decidedAt: now, justification: null },
          select: { id: true },
        });
        for (const { id } of applications) {
          await this.audit.record(
            {
              type: 'ADMIN_ACCESS_CANCELLED',
              userId,
              metadata: { adminAccessRequestId: id },
            },
            tx,
          );
        }
        await tx.address.deleteMany({ where: { userId } });
        await tx.requestIntakeDraft.deleteMany({ where: { userId, snapshot: null } });
        if (providerId) await retireProvider(tx, providerId, now);

        // Reuse the public-media sweep. Never claim external erasure until the
        // worker has confirmed it, or retire private evidence and receipts here.
        await tx.mediaAsset.updateMany({
          where: { ownerUserId: userId, visibility: 'PUBLIC', purpose: null, deletedAt: null },
          data: { retainUntil: now },
        });
        // Keep immutable bookings, consent, evidence and financial history linked
        // to a non-login identity. User_contact_identity_check requires a contact.
        await tx.user.update({
          where: { id: userId },
          data: {
            status: 'DELETED',
            deletedAt: now,
            isActive: false,
            email: `deleted-${randomUUID()}@deleted.invalid`,
            emailVerifiedAt: null,
            phoneNumber: null,
            phoneVerifiedAt: null,
            firstName: 'Deleted',
            lastName: '',
            passwordHash: null,
            passwordUpdatedAt: null,
            mfaEnabled: false,
            mfaEnrolledAt: null,
            mfaSecret: null,
          },
          select: { id: true },
        });
        await this.audit.record(
          {
            type: 'LOGOUT_ALL',
            userId,
            metadata: { reason: 'account-deleted', newStatus: 'DELETED' },
          },
          tx,
        );
      },
      { isolationLevel: 'ReadCommitted' },
    );

    this.events.emitAllSessionsRevoked({ userId, reason: 'logout-all' });
  }

  private async authorize(tx: PrismaTx, actor: AuthenticatedUser): Promise<string | undefined> {
    const { id: userId, sessionId, jti } = actor;
    const session = await tx.session.findUnique({
      where: { id: sessionId },
      select: {
        id: true,
        userId: true,
        currentJti: true,
        revokedAt: true,
        expiresAt: true,
        familyId: true,
        user: {
          select: {
            id: true,
            status: true,
            isActive: true,
            deletedAt: true,
            userRoles: { select: { role: { select: { name: true } } } },
            providerProfile: { select: { id: true } },
          },
        },
      },
    });
    if (!session || !isActiveSession(session, { userId, sessionId, jti }))
      throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });

    // Never use stale JWT roles to decide whether a staff account may be removed.
    if (
      session.user.userRoles.some(
        ({ role }) => !['provider', 'customer', 'seeker'].includes(role.name),
      )
    )
      throw new ForbiddenException({ code: 'ACCOUNT_STAFF' });

    // A rotating refresh token must never extend the confirmation window.
    const login = await tx.session.findFirst({
      where: {
        userId,
        familyId: session.familyId,
        parentJti: null,
        createdAt: { gte: new Date(Date.now() - RECENT_LOGIN_MS) },
      },
      select: { id: true },
    });
    if (!login) throw new ForbiddenException({ code: 'ACCOUNT_REAUTH_REQUIRED' });
    return session.user.providerProfile?.id;
  }
}

async function assertSettled(tx: PrismaTx, userId: string, providerId?: string) {
  // A request stays BID_ACCEPTED after cash closure. Only the booking
  // carries the current obligation once a quote has been accepted.
  const request = await tx.serviceRequest.findFirst({
    where: { seekerUserId: userId, deletedAt: null, status: 'OPEN_FOR_BIDS' },
    select: { id: true },
  });
  if (request) throw new ConflictException({ code: 'ACCOUNT_OPEN_REQUEST' });

  const booking = await tx.booking.findFirst({
    where: {
      deletedAt: null,
      OR: [{ seekerUserId: userId }, ...(providerId ? [{ providerId }] : [])],
      AND: [
        {
          OR: [
            { status: { in: ['SCHEDULED', 'IN_PROGRESS'] } },
            { disputes: { some: { deletedAt: null, status: { in: ['OPEN', 'IN_REVIEW'] } } } },
          ],
        },
      ],
    },
    select: { id: true },
  });
  if (booking) throw new ConflictException({ code: 'ACCOUNT_ACTIVE_BOOKING' });
  if (!providerId) return;

  const bid = await tx.bid.findFirst({
    where: {
      providerId,
      deletedAt: null,
      status: 'PENDING',
      request: { deletedAt: null, status: 'OPEN_FOR_BIDS' },
    },
    select: { id: true },
  });
  if (bid) throw new ConflictException({ code: 'ACCOUNT_OPEN_BID' });

  const payment = await tx.moneyPaymentIntent.findFirst({
    where: {
      providerProfileId: providerId,
      OR: [
        { status: 'PROCESSING' },
        { status: 'AWAITING_PAYMENT', manualReview: { currentReceiptId: { not: null } } },
      ],
    },
    select: { id: true },
  });
  const refund = await tx.moneyRefundRequest.findFirst({
    where: {
      providerProfileId: providerId,
      OR: [
        { status: 'PENDING_POLICY' },
        { refund: { status: { in: ['RESERVED', 'DISPATCHED'] } } },
      ],
    },
    select: { id: true },
  });
  if (payment || refund) throw new ConflictException({ code: 'ACCOUNT_PAYMENT_PENDING' });
}

async function retireProvider(tx: PrismaTx, providerProfileId: string, deletedAt: Date) {
  await tx.providerProfile.update({
    where: { id: providerProfileId },
    data: {
      deletedAt,
      availability: 'OFFLINE',
      verified: false,
      topPro: false,
      displayName: 'Deleted',
      initials: '–',
      avatarUrl: null,
      profileImageUrl: null,
      bio: null,
      headline: null,
      phoneNumber: null,
      phoneVerifiedAt: null,
      legalBusinessName: null,
      additionalInformation: null,
      workshopAddressLine: null,
      workshopLat: null,
      workshopLng: null,
      serviceAreaCity: null,
      serviceAreaCityId: null,
      serviceAreaCountry: null,
      serviceAreaCountryCode: null,
      serviceAreaLat: null,
      serviceAreaLng: null,
      serviceAreaRadiusKm: null,
      serviceAreaCityKey: null,
    },
    select: { id: true },
  });
  // Drop the link to the external subscriber. The store controls cancellation.
  await tx.storeMembership.deleteMany({ where: { providerProfileId } });
  await tx.providerOnboardingDraft.deleteMany({ where: { providerProfileId } });
  await tx.providerServiceArea.deleteMany({ where: { providerProfileId } });
  await tx.providerPortfolioItem.updateMany({
    where: { providerProfileId },
    data: { deletedAt, title: null, description: null },
  });
}
