import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { initAccessReferences, type PrismaClient } from '@homeservicemarketplace/database';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const cli = path.resolve(__dirname, '../../../../packages/database/dist/initial-operator-grant.js');
const exec = promisify(execFile);
jest.setTimeout(120_000);

suite('initial operator bootstrap (isolated PostgreSQL)', () => {
  let isolated: IsolatedDatabase | undefined;
  let db: PrismaClient;
  let databaseUrl: string;
  let customerId: string;
  let providerId: string;

  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Initial operator bootstrap requires disposable local PostgreSQL.');
    }
    isolated = await createIsolatedDatabase('initial_operator');
    db = isolated.prisma;
    const [database] = await db.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
    target.pathname = `/${database.name}`;
    target.searchParams.set('schema', 'public');
    databaseUrl = target.toString();
    await initAccessReferences(db, { apply: true });
    customerId = (await db.role.findUniqueOrThrow({ where: { name: 'customer' } })).id;
    providerId = (await db.role.findUniqueOrThrow({ where: { name: 'provider' } })).id;
  });

  afterAll(async () => {
    await isolated?.dispose();
  });

  async function run(email: string, confirm?: string, allowed = true) {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: databaseUrl,
    };
    delete env.ALLOW_INITIAL_OPERATOR_GRANT;
    if (allowed) env.ALLOW_INITIAL_OPERATOR_GRANT = 'true';
    const args = ['--email', email, ...(confirm ? ['--apply', '--confirm-user-id', confirm] : [])];
    const result = await exec(process.execPath, [cli, ...args], { env, timeout: 30_000 });
    expect(result.stdout).not.toContain(email);
    return JSON.parse(result.stdout);
  }

  async function account(email: string, verified = true) {
    return db.user.create({
      data: {
        email,
        firstName: 'Synthetic',
        lastName: 'Operator',
        emailVerifiedAt: verified ? new Date() : null,
        status: 'ACTIVE',
        isActive: true,
        userRoles: { create: [{ roleId: customerId }, { roleId: providerId }] },
      },
    });
  }

  async function session(userId: string) {
    return db.session.create({
      data: {
        userId,
        familyId: randomUUID(),
        currentJti: randomUUID(),
        tokenHash: randomUUID(),
        ipAddress: '127.0.0.1',
        userAgent: 'Synthetic bootstrap test',
        clientKind: 'WEB',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
  }

  async function roles(userId: string) {
    return (await db.userRole.findMany({ where: { userId }, include: { role: true } }))
      .map((row) => row.role.name)
      .sort();
  }

  it('previews without writes, rejects unsafe targets, rolls back audit failure, serializes contenders and replays safely', async () => {
    const first = await account('first-operator@example.test');
    const second = await account('second-operator@example.test');
    const unverified = await account('unverified@example.test', false);
    const old = await session(first.id);
    expect(await run(first.email!)).toMatchObject({
      mode: 'preview',
      userId: first.id,
      rolesToGrant: ['admin', 'technical'],
    });
    await expect(run(first.email!, first.id, false)).rejects.toMatchObject({ code: 1 });
    await expect(run(first.email!, second.id)).rejects.toMatchObject({ code: 1 });
    await expect(run(unverified.email!, unverified.id)).rejects.toMatchObject({ code: 1 });
    expect(await roles(first.id)).toEqual(['customer', 'provider']);
    expect(await db.auditEvent.count({ where: { userId: first.id } })).toBe(0);
    expect((await db.session.findUniqueOrThrow({ where: { id: old.id } })).revokedAt).toBeNull();

    await db.$executeRawUnsafe(`CREATE FUNCTION reject_initial_operator_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."metadata"->>'actorSystem' = 'operator-cli:initial-operator' THEN
          RAISE EXCEPTION 'synthetic audit failure';
        END IF;
        RETURN NEW;
      END $$`);
    await db.$executeRawUnsafe(
      'CREATE TRIGGER reject_initial_operator_audit BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION reject_initial_operator_audit()',
    );
    try {
      await expect(run(first.email!, first.id)).rejects.toMatchObject({ code: 1 });
      expect(await roles(first.id)).toEqual(['customer', 'provider']);
      expect((await db.session.findUniqueOrThrow({ where: { id: old.id } })).revokedAt).toBeNull();
      expect(await db.auditEvent.count({ where: { userId: first.id } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER reject_initial_operator_audit ON "AuditEvent"');
      await db.$executeRawUnsafe('DROP FUNCTION reject_initial_operator_audit()');
    }

    const secondSession = await session(second.id);
    const results = await Promise.allSettled([
      run(first.email!, first.id),
      run(second.email!, second.id),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const winner = results[0].status === 'fulfilled' ? first : second;
    const loser = winner.id === first.id ? second : first;
    const priorSession = winner.id === first.id ? old : secondSession;
    expect(await roles(winner.id)).toEqual(['admin', 'customer', 'provider', 'technical']);
    expect(await roles(loser.id)).toEqual(['customer', 'provider']);
    expect(await db.user.findUniqueOrThrow({ where: { id: winner.id } })).toEqual(winner);
    expect(await db.providerProfile.count({ where: { userId: winner.id } })).toBe(0);
    const audit = await db.auditEvent.findMany({
      where: { userId: winner.id, type: 'ROLE_ASSIGNED' },
    });
    expect(audit).toHaveLength(2);
    expect(audit.map((row) => row.metadata)).toEqual(
      expect.arrayContaining(
        ['admin', 'technical'].map((roleName) => ({
          roleName,
          targetUserId: winner.id,
          actorSystem: 'operator-cli:initial-operator',
          revokedSessionCount: 1,
        })),
      ),
    );
    expect(JSON.stringify(audit)).not.toContain(winner.email!);
    expect((await db.session.findUniqueOrThrow({ where: { id: priorSession.id } })).revokedAt).not.toBeNull();

    const fresh = await session(winner.id);
    expect(await run(winner.email!, winner.id)).toMatchObject({
      rolesToGrant: [],
      rolesAlreadyPresent: ['admin', 'technical'],
      revokedSessionCount: 0,
    });
    expect((await db.session.findUniqueOrThrow({ where: { id: fresh.id } })).revokedAt).toBeNull();
    expect(await db.auditEvent.count({ where: { userId: winner.id, type: 'ROLE_ASSIGNED' } })).toBe(2);
    await expect(run(loser.email!, loser.id)).rejects.toMatchObject({ code: 1 });
  });
});
