import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  initAccessReferences,
  type PhoneAdminGrantSummary,
  type PrismaClient,
} from '@homeservicemarketplace/database';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const cli = path.resolve(__dirname, '../../../../packages/database/dist/admin-access-grant.js');
const exec = promisify(execFile);
jest.setTimeout(120_000);

// Actual compiled operator entry and PostgreSQL transactions/row locks. All
// identities and sessions are synthetic in a dedicated migrated local database;
// this does not send OTPs, contact production or claim a real human's phone proof.
suite('verified-phone admin bootstrap (isolated PostgreSQL)', () => {
  let isolated: IsolatedDatabase | undefined;
  let db: PrismaClient;
  let databaseUrl: string;
  let customerRoleId: string;

  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error(
        'Phone administrator bootstrap regression requires local disposable PostgreSQL.',
      );
    }
    isolated = await createIsolatedDatabase('phone_admin');
    db = isolated.prisma;
    const [database] = await db.$queryRaw<
      Array<{ name: string }>
    >`SELECT current_database() AS name`;
    target.pathname = `/${database.name}`;
    target.searchParams.set('schema', 'public');
    databaseUrl = target.toString();
    await initAccessReferences(db, { apply: true });
    customerRoleId = (await db.role.findUniqueOrThrow({ where: { name: 'customer' } })).id;
  });

  afterAll(async () => {
    await isolated?.dispose();
  });

  async function run(phone: string, allowed = true) {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: databaseUrl,
    };
    for (const key of [
      'ALLOW_PROD_GRANT',
      'GRANT_EMAIL',
      'GRANT_KIND',
      'GRANT_CREATE_IF_MISSING',
      'GRANT_ACTIVATE_PROVIDER',
    ]) {
      delete env[key];
    }
    if (allowed) env.ALLOW_PROD_GRANT = 'true';
    const result = await exec(process.execPath, [cli, '--phone', phone], { env, timeout: 30_000 });
    expect(result.stdout).not.toContain(phone);
    const summary = JSON.parse(result.stdout) as Pick<
      PhoneAdminGrantSummary,
      'selector' | 'userCreated' | 'rolesAttached' | 'rolesAlreadyPresent'
    > & { ok: boolean };
    expect(summary).not.toHaveProperty('userId');
    expect(summary).not.toHaveProperty('maskedPhoneNumber');
    return summary;
  }

  async function account(phoneNumber: string, verified = true) {
    return db.user.create({
      data: {
        firstName: 'Synthetic',
        lastName: 'Phone bootstrap',
        phoneNumber,
        phoneVerifiedAt: verified ? new Date('2026-01-01T00:00:00Z') : null,
        status: 'ACTIVE',
        isActive: true,
        userRoles: { create: { roleId: customerRoleId } },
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
        userAgent: 'Synthetic bootstrap regression',
        clientKind: 'WEB',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
  }

  async function roleNames(userId: string) {
    return (await db.userRole.findMany({ where: { userId }, include: { role: true } }))
      .map((row) => row.role.name)
      .sort();
  }

  it('enforces the production gate, atomically grants and revokes sessions, then replays without side effects', async () => {
    const phone = '+12025550131';
    const user = await account(phone);
    const oldSession = await session(user.id);
    await expect(run(phone, false)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('ALLOW_PROD_GRANT'),
    });
    expect(await roleNames(user.id)).toEqual(['customer']);
    expect(
      (await db.session.findUniqueOrThrow({ where: { id: oldSession.id } })).revokedAt,
    ).toBeNull();

    expect(await run(phone)).toMatchObject({
      ok: true,
      selector: 'phone',
      userCreated: false,
      rolesAttached: ['admin'],
    });
    expect(await roleNames(user.id)).toEqual(['admin', 'customer']);
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toEqual(user);
    expect(await db.providerProfile.count({ where: { userId: user.id } })).toBe(0);
    expect(
      (await db.session.findUniqueOrThrow({ where: { id: oldSession.id } })).revokedAt,
    ).not.toBeNull();
    const audits = await db.auditEvent.findMany({
      where: { userId: user.id, type: 'ROLE_ASSIGNED' },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toEqual({
      roleName: 'admin',
      actorSystem: 'operator-cli:grant-admin',
      userCreated: false,
      targetSelector: 'phone',
    });
    expect(JSON.stringify(audits)).not.toContain(phone);

    const laterSession = await session(user.id);
    expect((await run(phone)).rolesAttached).toEqual([]);
    expect(
      (await db.session.findUniqueOrThrow({ where: { id: laterSession.id } })).revokedAt,
    ).toBeNull();
    expect(await db.auditEvent.count({ where: { userId: user.id, type: 'ROLE_ASSIGNED' } })).toBe(
      1,
    );
  });

  it('rejects unverified and no-longer-owned phone selectors without creating or changing identities', async () => {
    const unverified = await account('+12025550132', false);
    await expect(run(unverified.phoneNumber!)).rejects.toMatchObject({ code: 1 });
    expect(await roleNames(unverified.id)).toEqual(['customer']);
    expect(await db.user.findUniqueOrThrow({ where: { id: unverified.id } })).toEqual(unverified);
    const changed = await account('+12025550133');
    await db.user.update({
      where: { id: changed.id },
      data: { phoneNumber: '+12025550134', phoneVerifiedAt: null },
    });
    const before = await db.user.findUniqueOrThrow({ where: { id: changed.id } });
    const count = await db.user.count();
    await expect(run(changed.phoneNumber!)).rejects.toMatchObject({ code: 1 });
    expect(await roleNames(changed.id)).toEqual(['customer']);
    expect(await db.user.findUniqueOrThrow({ where: { id: changed.id } })).toEqual(before);
    expect(await db.user.count()).toBe(count);
    expect(
      await db.auditEvent.count({ where: { userId: { in: [unverified.id, changed.id] } } }),
    ).toBe(0);
  });

  it('rolls back both the role assignment and session revocation if the audit insert fails', async () => {
    const user = await account('+12025550135');
    const existingSession = await session(user.id);
    // A database-side failure proves real rollback; no Prisma operation or
    // transaction is mocked. This trigger exists only in the isolated test DB.
    await db.$executeRawUnsafe(`CREATE FUNCTION reject_phone_admin_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."type" = 'ROLE_ASSIGNED' AND NEW."metadata"->>'targetSelector' = 'phone' THEN
          RAISE EXCEPTION 'synthetic phone bootstrap audit failure';
        END IF;
        RETURN NEW;
      END $$`);
    await db.$executeRawUnsafe(
      'CREATE TRIGGER reject_phone_admin_audit BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION reject_phone_admin_audit()',
    );
    try {
      await expect(run(user.phoneNumber!)).rejects.toMatchObject({ code: 1 });
      expect(await roleNames(user.id)).toEqual(['customer']);
      expect(
        (await db.session.findUniqueOrThrow({ where: { id: existingSession.id } })).revokedAt,
      ).toBeNull();
      expect(await db.auditEvent.count({ where: { userId: user.id } })).toBe(0);
      expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toEqual(user);
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER reject_phone_admin_audit ON "AuditEvent"');
      await db.$executeRawUnsafe('DROP FUNCTION reject_phone_admin_audit()');
    }
  });
});
