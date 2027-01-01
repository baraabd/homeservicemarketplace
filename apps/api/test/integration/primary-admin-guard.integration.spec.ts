import { randomUUID } from 'node:crypto';
import {
  initAccessReferences,
  type PrismaClient,
  type PrismaTx,
} from '@homeservicemarketplace/database';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
type State = { state: string };

async function install(db: PrismaTx, requested: string | null, previous: string | null = null) {
  const [result] = await db.$queryRaw<State[]>`
    SELECT public.install_primary_admin_guard(${requested}::text, ${previous}::text) AS state
  `;
  return result.state;
}

async function check(db: PrismaTx, requested: string | null) {
  const [result] = await db.$queryRaw<State[]>`
    SELECT public.primary_admin_guard_state(${requested}::text) AS state
  `;
  return result.state;
}

suite('Primary administrator protection on an isolated PostgreSQL database', () => {
  jest.setTimeout(120_000);
  let isolated: IsolatedDatabase | undefined;
  let db: PrismaClient;
  let owner: string;
  let recovery: string;
  let customer: string;

  async function createAccount(names: string[]) {
    const user = await db.user.create({
      data: {
        email: randomUUID() + '@example.test',
        emailVerifiedAt: new Date(),
        firstName: 'Synthetic',
        lastName: 'Operator',
        status: 'ACTIVE',
        userRoles: { create: names.map((name) => ({ role: { connect: { name } } })) },
        sessions: {
          create: {
            familyId: randomUUID(),
            currentJti: randomUUID(),
            tokenHash: randomUUID(),
            ipAddress: '127.0.0.1',
            userAgent: 'owner guard test',
            clientKind: 'WEB',
            expiresAt: new Date(Date.now() + 120_000),
          },
        },
      },
    });
    return user.id;
  }

  beforeAll(async () => {
    isolated = await createIsolatedDatabase('owner_guard');
    db = isolated.prisma;
    await initAccessReferences(db, { apply: true });
    owner = await createAccount(['customer', 'admin', 'technical']);
    recovery = await createAccount(['admin']);
    customer = await createAccount(['customer']);
    await expect(install(db, null)).resolves.toBe('unconfigured');
    await expect(install(db, customer)).rejects.toMatchObject({ code: 'P2010' });
    await expect(install(db, owner)).resolves.toBe('installed');
  });

  afterAll(async () => {
    await isolated?.dispose();
  });

  it('pins once, keeps existing sessions and denies public installer execution', async () => {
    const [acl] = await db.$queryRaw<Array<{ writable: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
        WHERE p.oid = 'public.install_primary_admin_guard(text,text)'::regprocedure
          AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
      ) AS writable
    `;
    expect(acl.writable).toBe(false);
    expect(await check(db, owner)).toBe('protected');
    expect(await check(db, recovery)).toBe('mismatch');
    expect(await check(db, null)).toBe('mismatch');
    expect(await install(db, owner)).toBe('protected');
    await expect(install(db, null)).rejects.toMatchObject({ code: 'P2010' });
    await expect(install(db, recovery)).rejects.toMatchObject({ code: 'P2010' });
    const audit = await db.auditEvent.findMany({ where: { type: 'PRIMARY_ADMIN_PROTECTED' } });
    expect(audit).toHaveLength(1);
    expect(audit[0].metadata).toEqual({ actorSystem: 'database:owner-guard', targetUserId: owner });
    expect(await db.session.count({ where: { revokedAt: null } })).toBe(3);
  });

  it('rejects direct, cascading and bulk mutations atomically while allowing normal OTP locks', async () => {
    const denied = { code: 'P2010', meta: { code: '23001' } };
    const prior = await db.userRole.count({ where: { userId: owner } });
    await expect(db.$executeRaw`DELETE FROM "User" WHERE id = ${owner}`).rejects.toMatchObject(
      denied,
    );
    await expect(
      db.$executeRaw`UPDATE "User" SET "deletedAt" = now() WHERE id = ${owner}`,
    ).rejects.toMatchObject(denied);
    await expect(
      db.$executeRaw`UPDATE "User" SET "isActive" = false WHERE id = ${owner}`,
    ).rejects.toMatchObject(denied);
    await expect(
      db.$executeRaw`UPDATE "User" SET status = 'SUSPENDED' WHERE id IN (${customer},${owner})`,
    ).rejects.toMatchObject(denied);
    await expect(
      db.$executeRaw`UPDATE "Role" SET "deletedAt" = now() WHERE name = 'admin'`,
    ).rejects.toMatchObject(denied);
    await expect(db.$executeRaw`DELETE FROM "Role" WHERE name = 'technical'`).rejects.toMatchObject(
      denied,
    );
    await expect(
      db.$executeRaw`DELETE FROM "UserRole" WHERE "userId" = ${owner}`,
    ).rejects.toMatchObject(denied);
    await expect(db.$executeRaw`UPDATE "UserRole" SET "userId" = ${customer}
      WHERE "userId" = ${owner} AND "roleId" IN (SELECT id FROM "Role" WHERE name = 'technical')`).rejects.toMatchObject(
      denied,
    );
    const extra = await db.role.create({ data: { name: 'synthetic_scope' } });
    await expect(db.$executeRaw`INSERT INTO "UserRole" ("userId", "roleId")
      VALUES (${owner}, ${extra.id})`).rejects.toMatchObject(denied);
    expect((await db.user.findUniqueOrThrow({ where: { id: customer } })).status).toBe('ACTIVE');
    expect(await db.userRole.count({ where: { userId: owner } })).toBe(prior);
    const lockedUntil = new Date(Date.now() + 60_000);
    const updated = await db.user.update({
      where: { id: owner },
      data: { lockedUntil, failedLoginCount: 1 },
    });
    expect(updated.lockedUntil).toEqual(lockedUntil);
    expect(await install(db, owner)).toBe('protected');
    await db.user.update({
      where: { id: owner },
      data: { lockedUntil: null, failedLoginCount: 0 },
    });
  });

  it('preserves provider enrolment and idempotent retries for the mixed account', async () => {
    const provider = await db.role.findUniqueOrThrow({ where: { name: 'provider' } });
    const enroll = () =>
      db.userRole.createMany({
        data: [{ userId: owner, roleId: provider.id }],
        skipDuplicates: true,
      });
    await expect(enroll()).resolves.toEqual({ count: 1 });
    await expect(enroll()).resolves.toEqual({ count: 0 });
    expect(await db.userRole.count({ where: { userId: owner, role: { name: 'admin' } } })).toBe(1);
  });

  it('requires an exact prior ID and a verified admin for an atomic, audited transfer', async () => {
    await expect(install(db, recovery, customer)).rejects.toMatchObject({ code: 'P2010' });
    await expect(install(db, customer, owner)).rejects.toMatchObject({ code: 'P2010' });
    await expect(
      db.$transaction(async (tx) => {
        expect(await install(tx, recovery, owner)).toBe('transferred');
        expect(await check(tx, recovery)).toBe('protected');
        expect(await tx.session.count({ where: { revokedAt: null } })).toBe(1);
        expect(await tx.auditEvent.count({ where: { type: 'PRIMARY_ADMIN_PROTECTED' } })).toBe(2);
        throw new Error('synthetic rollback');
      }),
    ).rejects.toThrow('synthetic rollback');
    expect(await check(db, owner)).toBe('protected');
    expect(await db.session.count({ where: { revokedAt: null } })).toBe(3);
    expect(await db.auditEvent.count({ where: { type: 'PRIMARY_ADMIN_PROTECTED' } })).toBe(1);
  });
});
