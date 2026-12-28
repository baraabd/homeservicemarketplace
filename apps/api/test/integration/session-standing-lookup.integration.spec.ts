import { randomUUID } from 'node:crypto';
import { PrismaClient, type AccountStatus, type Prisma } from '@homeservicemarketplace/database';
import { SessionRepository } from '../../src/infrastructure/persistence/iam/session.repository';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { SessionValidationService } from '../../src/modules/iam/authentication/services/session-validation.service';
import { fixturePrefix } from '../support/db-isolation';

const enabled = process.env.RUN_DB_INTEGRATION === '1';
(enabled ? describe : describe.skip)('Session standing join (real PostgreSQL)', () => {
  const prefix = fixturePrefix('session-standing-join');
  const userId = `${prefix}-user`;
  const sessionId = `${prefix}-session`;
  const jti = randomUUID();
  const queries: string[] = [];
  let db: PrismaClient<Prisma.PrismaClientOptions, 'query'>;
  let repository: SessionRepository;
  let validation: SessionValidationService;

  beforeAll(async () => {
    db = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
    db.$on('query', (event) => queries.push(event.query));
    await db.$connect();
    repository = new SessionRepository({ client: db } as unknown as PrismaService);
    validation = new SessionValidationService(repository);
    await db.user.deleteMany({ where: { id: userId } });
    await db.user.create({
      data: {
        id: userId,
        email: `${prefix}@example.test`,
        firstName: 'Session',
        lastName: 'Fixture',
        status: 'ACTIVE',
      },
    });
    await db.session.create({
      data: {
        id: sessionId,
        userId,
        familyId: randomUUID(),
        currentJti: jti,
        tokenHash: randomUUID(),
        ipAddress: '127.0.0.1',
        userAgent: 'session-standing-test',
        clientKind: 'WEB',
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
  });

  afterAll(async () => {
    if (db) {
      await db.user.deleteMany({ where: { id: userId } });
      await db.$disconnect();
    }
  });

  beforeEach(async () => {
    await db.user.update({
      where: { id: userId },
      data: { status: 'ACTIVE', isActive: true, deletedAt: null },
    });
    await db.session.update({
      where: { id: sessionId },
      data: { revokedAt: null, currentJti: jti, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    queries.length = 0;
  });

  it('reads the narrow session and standing projection with exactly one SQL statement', async () => {
    const row = await repository.findByIdWithUserStanding(sessionId);
    expect(queries).toHaveLength(1);
    expect(row).toEqual({
      id: sessionId,
      userId,
      currentJti: jti,
      clientKind: 'WEB',
      revokedAt: null,
      expiresAt: expect.any(Date),
      user: { id: userId, status: 'ACTIVE', isActive: true, deletedAt: null },
    });
    expect(queries[0]).not.toMatch(/passwordHash|tokenHash|mfaSecret/);
    expect(queries[0]).toContain('$1');
    expect(queries[0]).not.toContain(sessionId);
  });

  it('treats a SQL-shaped session identifier as a value and returns no other session', async () => {
    await expect(repository.findByIdWithUserStanding("' OR 1=1 --")).resolves.toBeNull();
    expect(queries).toHaveLength(1);
  });

  it.each(['SUSPENDED', 'LOCKED'] as AccountStatus[])(
    'rejects current %s standing without a positive cache',
    async (status) => {
      await validation.assertSessionActive({ userId, sessionId, jti });
      await db.user.update({ where: { id: userId }, data: { status } });
      await expect(
        validation.assertSessionActive({ userId, sessionId, jti }),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });
    },
  );

  it.each([{ isActive: false }, { deletedAt: new Date() }])(
    'rejects a changed account boundary: %j',
    async (data) => {
      await validation.assertSessionActive({ userId, sessionId, jti });
      await db.user.update({ where: { id: userId }, data });
      await expect(
        validation.assertSessionActive({ userId, sessionId, jti }),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });
    },
  );

  it.each(['revoke', 'rotate', 'expire'])(
    'preserves immediate session %s rejection',
    async (change) => {
      await validation.assertSessionActive({ userId, sessionId, jti });
      const data =
        change === 'revoke'
          ? { revokedAt: new Date() }
          : change === 'rotate'
            ? { currentJti: randomUUID() }
            : { expiresAt: new Date(Date.now() - 1_000) };
      await db.session.update({ where: { id: sessionId }, data });
      await expect(
        validation.assertSessionActive({ userId, sessionId, jti }),
      ).rejects.toMatchObject({
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });
    },
  );

  it('uses the supplied transaction and exposes its uncommitted standing change', async () => {
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { isActive: false } });
      expect((await repository.findByIdWithUserStanding(sessionId, tx))?.user?.isActive).toBe(
        false,
      );
    });
  });
});
