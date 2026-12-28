// Unit tests for SessionService — the load-bearing security component of IAM.
// Covers: rotation happy path, replay detection (revoked token), concurrent
// refresh race (two callers of the same refresh token), unknown refresh,
// expired refresh, family-wide revoke on replay, revokeById / revokeAll.
//
// Prisma is mocked at the repository boundary. The transaction runner is
// faked to invoke its callback with a stub tx that only supports the calls
// SessionService actually makes (session.update).

import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import type { Session } from '@homeservicemarketplace/database';

import type { AppConfigService } from '../../../../config/app-config.service';
import type { SessionRepository } from '../../../../infrastructure/persistence/iam/session.repository';
import type { TransactionRunner } from '../../../../infrastructure/prisma/transaction.runner';
import type { AuditService } from '../../audit/audit.service';
import { SecurityEventsBus } from '../../../../shared/security-events/security-events.bus';
import { SessionService } from './session.service';
import { TokenService } from './token.service';
import { makeTestSecret } from '../../../../../test/support/test-secrets';

const SECRET = makeTestSecret('iam-jwt');

function makeConfig(): AppConfigService {
  const values: Record<string, unknown> = {
    JWT_ACCESS_SECRET: SECRET,
    JWT_ISSUER: 'hsm-api',
    JWT_AUDIENCE: 'hsm-clients',
    JWT_ACCESS_TTL_SECONDS: 600,
    JWT_REFRESH_TTL_DAYS: 30,
  };
  return { get: (k: string) => values[k] } as unknown as AppConfigService;
}

function makeSessionRow(overrides: Partial<Session> = {}): Session {
  return {
    id: 'sess-1',
    userId: 'user-1',
    familyId: 'fam-1',
    parentJti: null,
    currentJti: 'jti-old',
    tokenHash: 'hash-old',
    ipAddress: '1.2.3.4',
    userAgent: 'test-agent',
    clientKind: 'WEB',
    createdAt: new Date(),
    lastUsedAt: new Date(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    revokedAt: null,
    ...overrides,
  };
}

function standing() {
  return {
    ...makeSessionRow(),
    user: { id: 'user-1', status: 'ACTIVE' as const, isActive: true, deletedAt: null },
  };
}

function makeHarness() {
  const sessions = {
    create: jest.fn(),
    findByTokenHash: jest.fn(),
    findById: jest.fn(),
    findByIdWithUserStanding: jest.fn().mockResolvedValue(standing()),
    listActiveByUser: jest.fn(),
    listActiveFamilyIds: jest.fn().mockResolvedValue([{ id: 'sess-new' }]),
    markRevokedIfActive: jest.fn(),
    revokeFamily: jest.fn().mockResolvedValue({ count: 1 }),
    revokeAllForUser: jest.fn().mockResolvedValue({ count: 0 }),
    revokeById: jest.fn().mockResolvedValue({ count: 1 }),
    touchLastUsed: jest.fn(),
  } as unknown as jest.Mocked<SessionRepository>;

  const jwt = new JwtService({
    secret: SECRET,
    signOptions: { algorithm: 'HS256', issuer: 'hsm-api', audience: 'hsm-clients' },
    verifyOptions: { algorithms: ['HS256'], issuer: 'hsm-api', audience: 'hsm-clients' },
  });
  const tokens = new TokenService(jwt, makeConfig());

  // The tx param is used by the service to call session.update inline.
  const fakeTx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    session: { update: jest.fn().mockResolvedValue(undefined) },
  };

  // A transaction double that models ROLLBACK.
  //
  // The previous double just invoked the callback, so a write followed by a
  // throw inside the same `tx.run` looked identical to a write that
  // committed. That is precisely how the replay-detection bug survived: the
  // service revoked the compromised family and then threw out of the same
  // transaction, discarding the revocation, while this spec happily asserted
  // "revokeFamily was called" and passed.
  //
  // Every write now records which run it belonged to, and a run is marked
  // committed only if its callback RESOLVED. `committedWrites` therefore
  // contains only writes that would actually have survived.
  let runSeq = 0;
  let activeRun = 0;
  const committedRuns = new Set<number>();
  const writes: Array<{ run: number; op: string }> = [];
  const recordWrite = (op: string) => writes.push({ run: activeRun, op });
  const committedWrites = () => writes.filter((w) => committedRuns.has(w.run)).map((w) => w.op);

  const tx = {
    run: jest.fn(async <T>(fn: (t: unknown) => Promise<T>) => {
      const id = ++runSeq;
      const previous = activeRun;
      activeRun = id;
      try {
        const result = await fn(fakeTx);
        committedRuns.add(id); // resolved → COMMIT
        return result;
      } finally {
        activeRun = previous; // threw → no commit, writes discarded
      }
    }),
  } as unknown as TransactionRunner;

  // Route the writes whose durability matters through the journal.
  (sessions.revokeFamily as jest.Mock).mockImplementation(async () => {
    recordWrite('revokeFamily');
    return { count: 1 };
  });

  const audit = {
    record: jest.fn(async (input: { type: string }) => {
      recordWrite(`audit:${input.type}`);
    }),
  } as unknown as jest.Mocked<AuditService>;

  // Real bus so the replay path's post-commit teardown can be asserted.
  const securityEvents = new SecurityEventsBus();

  const svc = new SessionService(sessions, tokens, tx, audit, securityEvents);
  return { svc, sessions, tokens, tx, audit, securityEvents, fakeTx, committedWrites };
}

describe('SessionService', () => {
  describe('createForLogin', () => {
    it('creates a new family and persists a session row with null parentJti', async () => {
      const h = makeHarness();
      h.sessions.create.mockImplementation(async (input) =>
        makeSessionRow({ ...input, id: 'new-sess' }),
      );
      const result = await h.svc.createForLogin({
        userId: 'user-1',
        roles: ['customer'],
        device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' },
        requestId: 'req-1',
      });

      expect(h.sessions.create).toHaveBeenCalledTimes(1);
      const createCall = h.sessions.create.mock.calls[0]![0];
      expect(createCall.parentJti).toBeNull();
      expect(createCall.userId).toBe('user-1');
      expect(createCall.clientKind).toBe('WEB');
      expect(result.session.id).toBe('new-sess');
      expect(result.refresh.raw).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(result.refresh.hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('rotate — happy path', () => {
    it('atomically revokes the old row, creates a new row in the same family, and audits ROTATED', async () => {
      const h = makeHarness();
      const refresh = h.tokens.mintRefreshToken();
      const existing = makeSessionRow({ tokenHash: refresh.hash });

      h.sessions.findByTokenHash.mockResolvedValue(existing);
      h.sessions.markRevokedIfActive.mockResolvedValueOnce(1);
      h.sessions.create.mockImplementationOnce(async (input) =>
        makeSessionRow({ ...input, id: 'new-sess' }),
      );

      const issued = await h.svc.rotate({
        presentedRefreshRaw: refresh.raw,
        roles: ['customer'],
        device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' },
        requestId: 'req-rot',
      });

      expect(h.sessions.markRevokedIfActive).toHaveBeenCalledWith(existing.id, expect.anything());
      expect(h.sessions.create).toHaveBeenCalledTimes(1);
      const createArgs = h.sessions.create.mock.calls[0]![0];
      expect(createArgs.familyId).toBe(existing.familyId);
      expect(createArgs.parentJti).toBe(existing.currentJti);
      expect(issued.session.familyId).toBe(existing.familyId);
      expect(issued.session.id).toBe('new-sess');
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'REFRESH_ROTATED' }),
        expect.anything(),
      );
      expect(h.sessions.revokeFamily).not.toHaveBeenCalled();
    });
  });

  describe('rotate — replay', () => {
    it('presenting an already-revoked refresh token revokes the whole family and audits REFRESH_REPLAY', async () => {
      const h = makeHarness();
      const refresh = h.tokens.mintRefreshToken();
      const revoked = makeSessionRow({ tokenHash: refresh.hash, revokedAt: new Date() });
      h.sessions.findByTokenHash.mockResolvedValue(revoked);

      await expect(
        h.svc.rotate({
          presentedRefreshRaw: refresh.raw,
          roles: [],
          device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' },
          requestId: 'req-replay',
        }),
      ).rejects.toThrow(UnauthorizedException);

      expect(h.sessions.revokeFamily).toHaveBeenCalledWith(revoked.familyId, expect.anything());
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'REFRESH_REPLAY' }),
        expect.anything(),
      );
      expect(h.sessions.create).not.toHaveBeenCalled();

      // The point of the whole mechanism: the family revocation and the audit
      // row must SURVIVE. Rotation used to perform both inside the
      // transaction it then threw out of, so Prisma rolled them straight back
      // — detection returned a 401 and otherwise did nothing, leaving the
      // compromised family live and no record of the theft.
      expect(h.committedWrites()).toEqual(
        expect.arrayContaining(['revokeFamily', 'audit:REFRESH_REPLAY']),
      );
    });

    it('tears down live sockets for the compromised family after the revocation commits', async () => {
      const h = makeHarness();
      const revokedAll = jest.fn();
      h.securityEvents.onAllSessionsRevoked(revokedAll);

      const refresh = h.tokens.mintRefreshToken();
      const revoked = makeSessionRow({ tokenHash: refresh.hash, revokedAt: new Date() });
      h.sessions.findByTokenHash.mockResolvedValue(revoked);

      await expect(
        h.svc.rotate({
          presentedRefreshRaw: refresh.raw,
          roles: [],
          device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' },
          requestId: 'req-replay',
        }),
      ).rejects.toThrow(UnauthorizedException);

      await new Promise((r) => setImmediate(r));
      expect(revokedAll).toHaveBeenCalledWith(expect.objectContaining({ userId: revoked.userId }));
    });
  });

  describe('rotate — concurrent race', () => {
    it('when markRevokedIfActive returns 0 rows affected, treats as replay and revokes the family', async () => {
      const h = makeHarness();
      const refresh = h.tokens.mintRefreshToken();
      const existing = makeSessionRow({ tokenHash: refresh.hash });
      h.sessions.findByTokenHash.mockResolvedValue(existing);
      h.sessions.markRevokedIfActive.mockResolvedValueOnce(0); // lost the race

      await expect(
        h.svc.rotate({
          presentedRefreshRaw: refresh.raw,
          roles: [],
          device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' },
          requestId: 'req-race',
        }),
      ).rejects.toThrow(UnauthorizedException);

      expect(h.sessions.revokeFamily).toHaveBeenCalledWith(existing.familyId, expect.anything());
      expect(h.audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'REFRESH_REPLAY',
          metadata: expect.objectContaining({ reason: 'race' }),
        }),
        expect.anything(),
      );
      expect(h.sessions.create).not.toHaveBeenCalled();
    });
  });

  describe('rotate — unknown / expired', () => {
    it.each([
      ['owner changed', { user: { ...standing().user, id: 'other' } }],
      ['session revoked', { revokedAt: new Date() }],
      ['token rotated', { currentJti: 'new-token' }],
      ['session expired', { expiresAt: new Date(0) }],
    ] as const)('rejects a stale session snapshot before minting (%s)', async (_label, change) => {
      const h = makeHarness();
      h.sessions.findByTokenHash.mockResolvedValue(makeSessionRow());
      h.sessions.findByIdWithUserStanding.mockResolvedValue({ ...standing(), ...change });
      h.sessions.markRevokedIfActive.mockResolvedValueOnce(1);
      h.sessions.create.mockResolvedValueOnce(makeSessionRow({ id: 'new-session' }));
      await expect(
        h.svc.rotate({
          presentedRefreshRaw: 'synthetic-refresh',
          roles: ['customer'],
          device: { ipAddress: '127.0.0.1', userAgent: 'test', clientKind: 'WEB' },
          requestId: null,
        }),
      ).rejects.toMatchObject({ response: { code: 'AUTH_REFRESH_INVALID' } });
      expect(h.sessions.markRevokedIfActive).not.toHaveBeenCalled();
      expect(h.sessions.create).not.toHaveBeenCalled();
      expect(h.committedWrites()).toEqual([]);
    });

    it.each([
      ['MOBILE', 'WEB'],
      ['WEB', 'MOBILE'],
    ] as const)(
      'rejects a %s refresh presented as %s without consuming it',
      async (issued, requested) => {
        const h = makeHarness();
        h.sessions.findByTokenHash.mockResolvedValue(makeSessionRow({ clientKind: issued }));
        await expect(
          h.svc.rotate({
            presentedRefreshRaw: 'synthetic-refresh',
            roles: ['provider'],
            device: { ipAddress: '127.0.0.1', userAgent: 'test', clientKind: requested },
            requestId: null,
          }),
        ).rejects.toMatchObject({ response: { code: 'AUTH_REFRESH_INVALID' } });
        expect(h.sessions.markRevokedIfActive).not.toHaveBeenCalled();
        expect(h.sessions.create).not.toHaveBeenCalled();
        expect(h.committedWrites()).toEqual([]);
      },
    );

    it('unknown refresh token → 401 and no audit entry for replay', async () => {
      const h = makeHarness();
      h.sessions.findByTokenHash.mockResolvedValue(null);
      await expect(
        h.svc.rotate({
          presentedRefreshRaw: 'x'.repeat(32),
          roles: [],
          device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' },
          requestId: 'req-unknown',
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(h.audit.record).not.toHaveBeenCalled();
    });

    it('expired refresh row → 401 without revoking the family (expiry is not a compromise signal)', async () => {
      const h = makeHarness();
      const refresh = h.tokens.mintRefreshToken();
      const expired = makeSessionRow({
        tokenHash: refresh.hash,
        expiresAt: new Date(Date.now() - 1000),
      });
      h.sessions.findByTokenHash.mockResolvedValue(expired);
      await expect(
        h.svc.rotate({
          presentedRefreshRaw: refresh.raw,
          roles: [],
          device: { ipAddress: '1.1.1.1', userAgent: 'ua', clientKind: 'WEB' },
          requestId: 'req-exp',
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(h.sessions.revokeFamily).not.toHaveBeenCalled();
    });
  });

  describe('findBrowserLogoutSession', () => {
    it('can revoke by refresh cookie after access expiry without issuing credentials', async () => {
      const h = makeHarness();
      const row = makeSessionRow({ revokedAt: new Date() });
      h.sessions.findByTokenHash.mockResolvedValue(row);
      await expect(
        h.svc.findBrowserLogoutSession({ access: 'stale', refresh: 'opaque' }),
      ).resolves.toEqual({ id: row.id, userId: row.userId });
      expect(h.sessions.findByTokenHash).toHaveBeenCalledWith(h.tokens.hashRefreshToken('opaque'));
      expect(h.sessions.findById).not.toHaveBeenCalled();
      expect(h.sessions.create).not.toHaveBeenCalled();
    });

    it('requires a verified owner and token ID when only the access cookie remains', async () => {
      const h = makeHarness();
      const { token, jti } = h.tokens.signAccessToken({
        userId: 'user-1',
        sessionId: 'sess-1',
        roles: [],
      });
      const row = makeSessionRow({ currentJti: jti });
      h.sessions.findById
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce({ ...row, userId: 'other' })
        .mockResolvedValueOnce({ ...row, currentJti: 'other' });
      const cookies = { access: token, refresh: null };
      await expect(h.svc.findBrowserLogoutSession(cookies)).resolves.toEqual({
        id: row.id,
        userId: row.userId,
      });
      await expect(h.svc.findBrowserLogoutSession(cookies)).resolves.toBeNull();
      await expect(h.svc.findBrowserLogoutSession(cookies)).resolves.toBeNull();
      expect(h.sessions.findByTokenHash).not.toHaveBeenCalled();
    });

    it('refuses mixed device families and mobile credentials', async () => {
      const h = makeHarness();
      const { token, jti } = h.tokens.signAccessToken({
        userId: 'user-1',
        sessionId: 'sess-1',
        roles: [],
      });
      h.sessions.findById.mockResolvedValue(makeSessionRow({ currentJti: jti }));
      h.sessions.findByTokenHash
        .mockResolvedValueOnce(makeSessionRow({ id: 'sess-2', familyId: 'fam-2' }))
        .mockResolvedValueOnce(makeSessionRow({ clientKind: 'MOBILE' }));
      await expect(
        h.svc.findBrowserLogoutSession({ access: token, refresh: 'other-device' }),
      ).rejects.toMatchObject({ response: { code: 'AUTH_AMBIGUOUS_TRANSPORT' } });
      await expect(
        h.svc.findBrowserLogoutSession({ access: null, refresh: 'mobile' }),
      ).rejects.toThrow(UnauthorizedException);
      expect(h.sessions.revokeFamily).not.toHaveBeenCalled();
    });

    it('distinguishes discarded credentials from a failed lookup', async () => {
      const h = makeHarness();
      const cookies = { access: null, refresh: 'opaque' };
      h.sessions.findByTokenHash.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('DB'));
      await expect(h.svc.findBrowserLogoutSession(cookies)).resolves.toBeNull();
      await expect(h.svc.findBrowserLogoutSession(cookies)).rejects.toThrow('DB');
    });
  });

  describe('revokeById / revokeAllForUser / peekByRefreshRaw', () => {
    it('does not repeat revocation after the last live session is gone', async () => {
      const h = makeHarness();
      h.sessions.findById.mockResolvedValue(makeSessionRow({ revokedAt: new Date() }));
      h.sessions.listActiveFamilyIds.mockResolvedValue([]);
      await expect(h.svc.revokeById('sess-1')).resolves.toEqual([]);
      expect(h.sessions.revokeFamily).not.toHaveBeenCalled();
    });

    it('logout revokes the current device lineage including a just-rotated session', async () => {
      const h = makeHarness();
      h.sessions.findById.mockResolvedValueOnce(makeSessionRow({ revokedAt: new Date() }));
      await expect(h.svc.revokeById('sess-1')).resolves.toEqual(['sess-1', 'sess-new']);
      expect(h.sessions.revokeFamily).toHaveBeenCalledWith('fam-1', expect.anything());
      expect(h.sessions.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('revokeAllForUser forwards to the repository and returns the count', async () => {
      const h = makeHarness();
      h.sessions.revokeAllForUser.mockResolvedValueOnce({ count: 3 });
      await expect(h.svc.revokeAllForUser('user-1')).resolves.toBe(3);
      // The optional tx is forwarded to the repo (undefined for standalone
      // revocation, a Prisma tx client when called inside a transaction).
      expect(h.sessions.revokeAllForUser).toHaveBeenCalledWith('user-1', undefined);
    });

    it('revokeAllForUser forwards the transaction client when given one (atomic reset path)', async () => {
      const h = makeHarness();
      h.sessions.revokeAllForUser.mockResolvedValueOnce({ count: 2 });
      const fakeTx = { marker: 'tx' } as never;
      await expect(h.svc.revokeAllForUser('user-1', fakeTx)).resolves.toBe(2);
      expect(h.sessions.revokeAllForUser).toHaveBeenCalledWith('user-1', fakeTx);
    });

    it('peekByRefreshRaw hashes the raw token before looking up — plaintext never hits the DB', async () => {
      const h = makeHarness();
      const refresh = h.tokens.mintRefreshToken();
      h.sessions.findByTokenHash.mockResolvedValue(makeSessionRow({ tokenHash: refresh.hash }));
      await h.svc.peekByRefreshRaw(refresh.raw);
      expect(h.sessions.findByTokenHash).toHaveBeenCalledWith(refresh.hash);
    });
  });
});
