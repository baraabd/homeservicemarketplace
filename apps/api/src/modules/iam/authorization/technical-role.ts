import { ConflictException } from '@nestjs/common';
import { TECHNICAL_SYSTEM_ROLE, type PrismaTx } from '@homeservicemarketplace/database';

/** Only this exact membership is eligible for dedicated team account administration. */
export function isDedicatedTechnicalAccount(roles: readonly string[]): boolean {
  return roles.length === 1 && roles[0] === TECHNICAL_SYSTEM_ROLE.name;
}

/**
 * Call only after authorizing a technical assignment, in the same transaction.
 * A local migrate deploy does not run the access-reference initializer. Fill
 * only the absent grant-free definition, preserving every existing decision.
 */
export async function ensureTechnicalRole(tx: PrismaTx): Promise<{ id: string }> {
  // INSERT ... ON CONFLICT DO NOTHING also covers concurrent first assignments.
  await tx.role.createMany({
    data: [{ ...TECHNICAL_SYSTEM_ROLE, isSystem: true }],
    skipDuplicates: true,
  });
  const role = await tx.role.findFirst({
    where: {
      name: TECHNICAL_SYSTEM_ROLE.name,
      isSystem: true,
      deletedAt: null,
      rolePermissions: { none: {} },
    },
    select: { id: true },
  });
  if (!role) throw new ConflictException({ code: 'TECHNICAL_ROLE_UNAVAILABLE' });
  return role;
}
