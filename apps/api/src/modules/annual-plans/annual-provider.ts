import type { Prisma } from '@homeservicemarketplace/database';

export const activeAnnualProvider = {
  deletedAt: null,
  status: 'ACTIVE',
  user: {
    is: {
      isActive: true,
      providerRoleRevokedAt: null,
      status: 'ACTIVE',
      deletedAt: null,
      userRoles: { some: { role: { name: 'provider', deletedAt: null } } },
    },
  },
} satisfies Prisma.ProviderProfileWhereInput;
