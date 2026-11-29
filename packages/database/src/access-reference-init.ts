import { parseArgs } from 'node:util';

import { PrismaClient } from '../generated/prisma';
import {
  SYSTEM_ROLES,
  PERMISSIONS,
  UNGRANTED_MONEY_PERMISSIONS,
  ROLE_PERMISSIONS,
} from './access-reference-data';

export interface AccessReferenceInitSummary {
  mode: 'preview' | 'apply';
  blocked: boolean;
  roles: Array<{
    name: string;
    action: 'create' | 'keep' | 'conflict';
    reason?: string;
  }>;
}

/**
 * Initialize application access references after schema deployment. This is
 * deliberately distinct from the development seed: existing access decisions
 * are never reset, and only a newly created role receives its initial grants.
 * No user, UserRole, profile, policy, service or market is created or changed.
 */
export async function initAccessReferences(
  db: PrismaClient,
  { apply = false }: { apply?: boolean } = {},
): Promise<AccessReferenceInitSummary> {
  return db.$transaction(
    async (tx) => {
      if (apply) {
        // Serialize both deploy jobs and ordinary role/permission writers. An
        // advisory lock alone would not cover an administrator editing grants.
        // Readers (including login) continue throughout the small transaction.
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        await tx.$executeRaw`LOCK TABLE "Role", "Permission", "RolePermission" IN SHARE ROW EXCLUSIVE MODE`;
      } else {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      }
      const existing = await tx.role.findMany({
        where: { name: { in: SYSTEM_ROLES.map((role) => role.name) } },
        select: { name: true, isSystem: true, deletedAt: true },
      });
      const roles: AccessReferenceInitSummary['roles'] = SYSTEM_ROLES.map((spec) => {
        const row = existing.find((role) => role.name === spec.name);
        if (!row) return { name: spec.name, action: 'create' };
        if (row.deletedAt || !row.isSystem) {
          return {
            name: spec.name,
            action: 'conflict',
            reason: row.deletedAt ? 'System role is archived.' : 'Name belongs to a custom role.',
          };
        }
        return { name: spec.name, action: 'keep' };
      });
      const summary: AccessReferenceInitSummary = {
        mode: apply ? 'apply' : 'preview',
        blocked: roles.some((role) => role.action === 'conflict'),
        roles,
      };
      // Refuse the whole initialization on a conflict, before the first write.
      // Restoring a deliberately archived role requires its own review.
      if (!apply || summary.blocked) return summary;

      const permissionIds = new Map<string, string>();
      for (const spec of [...PERMISSIONS, ...UNGRANTED_MONEY_PERMISSIONS]) {
        const permission = await tx.permission.upsert({
          where: { key: spec.key },
          update: {},
          create: { key: spec.key, description: spec.description },
          select: { id: true, key: true },
        });
        permissionIds.set(permission.key, permission.id);
      }
      for (const spec of SYSTEM_ROLES) {
        if (!roles.some((role) => role.name === spec.name && role.action === 'create')) continue;
        await tx.role.create({
          data: {
            name: spec.name,
            description: spec.description,
            isSystem: true,
            rolePermissions: {
              create: ROLE_PERMISSIONS[spec.name].map((key) => {
                const permissionId = permissionIds.get(key);
                if (!permissionId) throw new Error('Missing canonical permission definition.');
                return { permissionId };
              }),
            },
          },
        });
      }
      return summary;
    },
    { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 30_000 },
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
  const db = new PrismaClient({ log: [] });
  try {
    const summary = await initAccessReferences(db, { apply: values.apply });
    console.log(JSON.stringify(summary, null, 2));
    if (summary.blocked) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch(() => {
    // Do not print database credentials or connection details on a failed job.
    console.error('Access reference initialization failed. No partial changes were committed.');
    process.exitCode = 1;
  });
}
