import { GUARDS_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import type { ProviderProfileRepository } from '../../infrastructure/persistence/bids/provider-profile.repository';
import type { SessionRepository } from '../../infrastructure/persistence/iam/session.repository';
import type { TransactionRunner } from '../../infrastructure/prisma/transaction.runner';
import type { SecurityEventsBus } from '../../shared/security-events/security-events.bus';
import type { AuditService } from '../iam/audit/audit.service';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';
import { DeleteAccountDto } from './dto/delete-account.dto';

const actor = { id: 'principal', sessionId: 'live', jti: 'current', roles: ['customer'] };
const command = { expectedUserId: actor.id, confirmation: 'DELETE' } as const;

function fixture(provider = true) {
  const role = { name: provider ? 'provider' : 'customer' };
  const remove = () => ({ deleteMany: jest.fn() });
  const check = () => ({ findFirst: jest.fn().mockResolvedValue(null) });
  const tx = {
    $queryRaw: jest.fn(),
    session: {
      findUnique: jest.fn().mockResolvedValue({
        id: actor.sessionId,
        userId: actor.id,
        currentJti: actor.jti,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        familyId: 'family',
        user: {
          id: actor.id,
          status: 'ACTIVE',
          isActive: true,
          deletedAt: null,
          userRoles: [{ role }],
          providerProfile: provider ? { id: 'pro' } : null,
        },
      }),
      findFirst: jest.fn().mockResolvedValue({ id: 'root' }),
    },
    bid: check(),
    booking: check(),
    serviceRequest: check(),
    moneyPaymentIntent: check(),
    moneyRefundRequest: check(),
    verificationToken: remove(),
    pushDevice: remove(),
    address: remove(),
    userProfile: remove(),
    requestIntakeDraft: remove(),
    notification: { updateMany: jest.fn() },
    adminAccessRequest: { updateManyAndReturn: jest.fn().mockResolvedValue([]) },
    userRole: remove(),
    mfaBackupCode: remove(),
    oauthAccount: remove(),
    providerServiceArea: remove(),
    storeMembership: remove(),
    providerOnboardingDraft: remove(),
    mediaAsset: { updateMany: jest.fn() },
    providerProfile: { update: jest.fn() },
    providerPortfolioItem: { updateMany: jest.fn() },
    user: { update: jest.fn() },
  };
  const sessions = { revokeAllForUser: jest.fn() };
  const providers = { lockByUserId: jest.fn() };
  const audit = { record: jest.fn() };
  const events = { emitAllSessionsRevoked: jest.fn() };
  const commit = jest.fn();
  const run = async (operation: (context: typeof tx) => Promise<void>) => {
    await operation(tx);
    commit();
  };
  const service = new AccountDeletionService(
    { run } as unknown as TransactionRunner,
    sessions as unknown as SessionRepository,
    providers as unknown as ProviderProfileRepository,
    audit as unknown as AuditService,
    events as unknown as SecurityEventsBus,
  );
  return { tx, sessions, events, commit, audit, role, service, providers };
}

describe('self-service account deletion', () => {
  it('requires cookie CSRF protection after authentication and explicit, typed confirmation', async () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AccountDeletionController.prototype.remove),
    ).toEqual([JwtAuthGuard, CsrfGuard]);
    const options = { whitelist: true, forbidNonWhitelisted: true };
    for (const confirmation of ['حذف', 'DELETE']) {
      expect(
        await validate(plainToInstance(DeleteAccountDto, { ...command, confirmation }), options),
      ).toEqual([]);
    }
    for (const input of [{}, { ...command, confirmation: true }, { ...command, userId: 'other' }]) {
      expect(await validate(plainToInstance(DeleteAccountDto, input), options)).not.toEqual([]);
    }
  });

  it('rejects a stale confirmation when a different user now owns the session', async () => {
    const { service, tx } = fixture();
    await expect(
      service.remove(actor, { ...command, expectedUserId: 'other' }),
    ).rejects.toMatchObject({ response: { code: 'ACCOUNT_CHANGED' } });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('checks original sign-in, not the age of the last refresh', async () => {
    const { service, tx } = fixture();
    tx.session.findFirst.mockResolvedValue(null);
    await expect(service.remove(actor, command)).rejects.toMatchObject({
      response: { code: 'ACCOUNT_REAUTH_REQUIRED' },
    });
    expect(tx.session.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: actor.id,
          familyId: 'family',
          parentJti: null,
          createdAt: { gte: expect.any(Date) },
        },
      }),
    );
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('re-reads staff membership and session standing after taking the account lock', async () => {
    const { service, tx, role } = fixture();
    role.name = 'admin';
    await expect(service.remove(actor, command)).rejects.toMatchObject({
      response: { code: 'ACCOUNT_STAFF' },
    });
    await expect(service.remove({ ...actor, jti: 'stale' }, command)).rejects.toMatchObject({
      status: 401,
    });
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it.each([
    'serviceRequest',
    'booking',
    'bid',
    'moneyPaymentIntent',
    'moneyRefundRequest',
  ] as const)('blocks an unresolved %s before touching credentials', async (model) => {
    const { service, tx, sessions, commit, events } = fixture();
    tx[model].findFirst.mockResolvedValue({ id: 'open' });
    await expect(service.remove(actor, command)).rejects.toMatchObject({ status: 409 });
    expect(tx.verificationToken.deleteMany).not.toHaveBeenCalled();
    expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(events.emitAllSessionsRevoked).not.toHaveBeenCalled();
  });

  it('commits credential removal and profile retirement before disconnecting clients', async () => {
    const { tx, service, commit, events, sessions, audit, providers } = fixture();
    await service.remove(actor, command);
    expect(providers.lockByUserId).toHaveBeenCalledWith(actor.id, tx);
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith(actor.id, tx);
    expect(tx.pushDevice.deleteMany).toHaveBeenCalledWith({ where: { userId: actor.id } });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: actor.id },
        data: expect.objectContaining({
          status: 'DELETED',
          passwordHash: null,
          phoneNumber: null,
          email: expect.stringMatching(/@deleted\.invalid$/),
          isActive: false,
          deletedAt: expect.any(Date),
        }),
      }),
    );
    expect(tx.storeMembership.deleteMany).toHaveBeenCalledWith({
      where: { providerProfileId: 'pro' },
    });
    expect(tx.providerProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pro' },
        data: expect.objectContaining({ deletedAt: expect.any(Date), availability: 'OFFLINE' }),
      }),
    );
    expect(tx.mediaAsset.updateMany).toHaveBeenCalledWith({
      where: { ownerUserId: actor.id, visibility: 'PUBLIC', purpose: null, deletedAt: null },
      data: { retainUntil: expect.any(Date) },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ userId: actor.id, type: 'LOGOUT_ALL' }),
      tx,
    );
    expect(events.emitAllSessionsRevoked).toHaveBeenCalledWith({
      userId: actor.id,
      reason: 'logout-all',
    });
    expect(events.emitAllSessionsRevoked.mock.invocationCallOrder[0]).toBeGreaterThan(
      commit.mock.invocationCallOrder[0]!,
    );
  });

  it('never sends a success event on audit failure, and never queries an unscoped provider', async () => {
    const { tx, service, audit, commit, events } = fixture(false);
    audit.record.mockRejectedValue(new Error('audit unavailable'));
    await expect(service.remove(actor, command)).rejects.toThrow('audit unavailable');
    expect(tx.bid.findFirst).not.toHaveBeenCalled();
    expect(tx.providerProfile.update).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(events.emitAllSessionsRevoked).not.toHaveBeenCalled();
  });
});
