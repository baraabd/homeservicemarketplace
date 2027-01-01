/* eslint-disable @typescript-eslint/no-require-imports */
export {}; // module marker — see migration-bootstrap.spec.ts.
// Verifies that running seed() twice does not duplicate critical entities.
// Skipped unless RUN_DB_INTEGRATION=1 — same gate as migration-bootstrap.

import { registerLockedFixture } from '../support/db-isolation';

const shouldRun = process.env.RUN_DB_INTEGRATION === '1';
const d = shouldRun ? describe : describe.skip;

// Every sibling gated spec sets its own budget; this one inherited jest's 5s
// default, which is not a realistic budget for two full seeds and six counts
// against a real database under a loaded parallel run.
jest.setTimeout(60_000);

d('seed idempotency (postgres)', () => {
  let db: typeof import('@homeservicemarketplace/database');

  // Waiting for other suites to release their shared seed locks has a separate
  // deadline. Keep the exclusive lock across both seeds and all assertions.
  registerLockedFixture(
    [{ resource: 'seed', mode: 'exclusive' }],
    30_000,
    async () => {
      db =
        require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');
    },
    async () => {
      await db?.prisma.$disconnect();
    },
  );

  it('running the seed twice keeps row counts stable', async () => {
    await db.seed();
    const rolesA = await db.prisma.role.count();
    const permsA = await db.prisma.permission.count();
    const rpA = await db.prisma.rolePermission.count();

    await db.seed();
    const rolesB = await db.prisma.role.count();
    const permsB = await db.prisma.permission.count();
    const rpB = await db.prisma.rolePermission.count();

    expect(rolesA).toBe(rolesB);
    expect(permsA).toBe(permsB);
    expect(rpA).toBe(rpB);
    expect(rolesA).toBeGreaterThanOrEqual(3);
    const replayPermission = await db.prisma.permission.findUniqueOrThrow({
      where: { key: 'outbox:replay' },
    });
    expect(
      await db.prisma.rolePermission.count({ where: { permissionId: replayPermission.id } }),
    ).toBe(0);
  });
});
