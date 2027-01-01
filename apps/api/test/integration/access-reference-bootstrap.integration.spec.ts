import { STAFF_ROLES, STAFF_GRANTS } from '@homeservicemarketplace/contracts';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { initAccessReferences, type PrismaClient } from '@homeservicemarketplace/database';

import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const provisioned = STAFF_ROLES.filter((role) => !role.startsWith('dispute_'));
const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(120_000);

suite('production access-reference bootstrap (isolated PostgreSQL)', () => {
  let isolated: IsolatedDatabase | undefined;
  let db: PrismaClient;

  beforeEach(async () => {
    const target = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Access bootstrap regression requires local disposable PostgreSQL.');
    }
    isolated = await createIsolatedDatabase('access_bootstrap');
    db = isolated.prisma;
  });

  afterEach(async () => {
    await isolated?.dispose();
    isolated = undefined;
  });

  async function deploy() {
    const [database] = await db.$queryRaw<Array<{ name: string }>>`
      SELECT current_database() AS name
    `;
    const target = new URL(process.env.DATABASE_URL!);
    target.pathname = `/${database.name}`;
    target.searchParams.set('schema', 'public');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: target.toString(),
    };
    // The production path must not depend on enabling the development seed.
    delete env.ALLOW_PROD_SEED;
    return promisify(execFile)(
      process.execPath,
      [path.resolve(__dirname, '../../../../packages/database/dist/deploy.js')],
      { env, timeout: 60_000 },
    );
  }

  it('makes a migrated empty database ready for signup without fixtures and preserves later grant revocations', async () => {
    // The migration provisions only dedicated work roles. Signup still depends on the deploy entry.
    expect(await db.role.count()).toBe(provisioned.length);
    for (const name of provisioned) {
      const grants = await db.rolePermission.findMany({
        where: { role: { name } },
        select: { permission: { select: { key: true } } },
      });
      expect(grants.map((row) => row.permission.key).sort()).toEqual(
        [...STAFF_GRANTS[name]].sort(),
      );
    }
    const first = await deploy();
    expect(first.stdout).toContain('application-access-references');
    const roles = await db.role.findMany({ orderBy: { name: 'asc' } });
    expect(roles.map((role) => role.name)).toEqual(
      ['admin', 'customer', 'provider', 'technical', ...provisioned].sort(),
    );
    expect(roles.every((role) => role.isSystem && !role.deletedAt)).toBe(true);
    for (const name of ['customer', 'provider']) {
      const grants = await db.rolePermission.findMany({
        where: { role: { name } },
        include: { permission: true },
      });
      expect(grants.map((grant) => grant.permission.key).sort()).toEqual([
        'user:read:self',
        'user:write:self',
      ]);
    }
    expect(
      await db.rolePermission.count({
        where: {
          permission: { OR: [{ key: 'outbox:replay' }, { key: { startsWith: 'money:' } }] },
        },
      }),
    ).toBe(0);
    expect(
      await Promise.all([
        db.user.count(),
        db.userRole.count(),
        db.providerProfile.count(),
        db.serviceCategory.count(),
        db.verificationRequirementPolicy.count(),
        db.platformSetting.count(),
        db.verificationToken.count(),
        db.emailDelivery.count(),
      ]),
    ).toEqual(Array(8).fill(0));

    const admin = roles.find((role) => role.name === 'admin')!;
    const permission = await db.permission.findUniqueOrThrow({
      where: { key: 'admin:access:grant' },
    });
    await db.rolePermission.delete({
      where: { roleId_permissionId: { roleId: admin.id, permissionId: permission.id } },
    });
    await db.role.update({
      where: { id: admin.id },
      data: { description: 'Operator-managed role' },
    });
    await db.permission.update({
      where: { id: permission.id },
      data: { description: 'Operator-managed permission' },
    });
    const before = {
      roles: await db.role.findMany({ orderBy: { name: 'asc' } }),
      permissions: await db.permission.findMany({ orderBy: { key: 'asc' } }),
      grants: await db.rolePermission.findMany({
        orderBy: [{ roleId: 'asc' }, { permissionId: 'asc' }],
      }),
    };
    await deploy();
    expect({
      roles: await db.role.findMany({ orderBy: { name: 'asc' } }),
      permissions: await db.permission.findMany({ orderBy: { key: 'asc' } }),
      grants: await db.rolePermission.findMany({
        orderBy: [{ roleId: 'asc' }, { permissionId: 'asc' }],
      }),
    }).toEqual(before);
    expect(await db.user.count()).toBe(0);
    expect(await db.userRole.count()).toBe(0);
  });

  it('previews read-only and fills only missing roles without granting an existing administrator', async () => {
    const admin = await db.role.create({
      data: { name: 'admin', isSystem: true, description: 'Existing restricted administrator' },
    });
    const user = await db.user.create({
      data: {
        email: 'bootstrap-existing@example.test',
        firstName: 'Synthetic',
        lastName: 'Existing identity',
      },
    });
    await db.userRole.create({ data: { userId: user.id, roleId: admin.id } });
    const permissionsBefore = await db.permission.findMany({ orderBy: { key: 'asc' } });
    const preview = await initAccessReferences(db);
    expect(preview.mode).toBe('preview');
    expect(preview.roles).toContainEqual({ name: 'customer', action: 'create' });
    expect(await db.role.count()).toBe(provisioned.length + 1);
    expect(await db.permission.findMany({ orderBy: { key: 'asc' } })).toEqual(permissionsBefore);

    const applied = await initAccessReferences(db, { apply: true });
    expect(applied.blocked).toBe(false);
    expect(await db.role.count()).toBe(provisioned.length + 4);
    expect(await db.rolePermission.count({ where: { roleId: admin.id } })).toBe(0);
    expect(await db.user.findMany()).toEqual([user]);
    expect(await db.userRole.count()).toBe(1);
  });

  it.each(['archived', 'custom'] as const)(
    'fails deployment without modifying a %s canonical role or partially initializing references',
    async (kind) => {
      const role = await db.role.create({
        data: {
          name: 'customer',
          isSystem: kind !== 'custom',
          deletedAt: kind === 'archived' ? new Date() : null,
        },
      });
      const permissionsBefore = await db.permission.findMany({ orderBy: { key: 'asc' } });
      const rolesBefore = await db.role.findMany({ orderBy: { name: 'asc' } });
      const grantsBefore = await db.rolePermission.findMany({
        orderBy: [{ roleId: 'asc' }, { permissionId: 'asc' }],
      });
      await expect(deploy()).rejects.toMatchObject({ code: 1 });
      expect(rolesBefore).toContainEqual(role);
      expect(await db.role.findMany({ orderBy: { name: 'asc' } })).toEqual(rolesBefore);
      expect(await db.permission.findMany({ orderBy: { key: 'asc' } })).toEqual(permissionsBefore);
      expect(
        await db.rolePermission.findMany({ orderBy: [{ roleId: 'asc' }, { permissionId: 'asc' }] }),
      ).toEqual(grantsBefore);
      expect(await db.user.count()).toBe(0);
    },
  );
});
