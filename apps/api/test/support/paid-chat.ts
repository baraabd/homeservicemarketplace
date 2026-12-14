import { createIsolatedDatabase, type IsolatedDatabase } from './isolated-database';

// Sandbox grants are immutable. Each suite owns a migrated database so it
// can use the real plan resolver without leaving any grants in a shared DB.
export async function createChatDatabase(suite: string): Promise<IsolatedDatabase> {
  const db = await createIsolatedDatabase(suite);
  const env = jest.replaceProperty(process, 'env', {
    ...process.env,
    APP_ENV: 'test',
    NODE_ENV: 'test',
  });
  return {
    prisma: db.prisma,
    async dispose() {
      env.restore();
      await db.dispose();
    },
  };
}

export async function grantChatPlan(
  db: IsolatedDatabase,
  providerProfileId: string,
  changedByAdminId: string,
  version = 1,
) {
  const startsAt = new Date(Date.now() - 3_600_000);
  await db.prisma.annualPlanSimulation.create({
    data: {
      providerProfileId,
      changedByAdminId,
      version,
      action: 'GRANT',
      reason: 'Paid chat integration test',
      planCode: 'pro',
      startsAt,
      endsAt: new Date(startsAt.getTime() + 86_400_000),
    },
  });
}
