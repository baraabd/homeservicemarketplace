import { entityReference } from '../../shared/identity/entity-reference';
import type { Prisma, PrismaTx } from '@homeservicemarketplace/database';

import type { MarketplaceVars } from './templates/marketplace/definition';

const active = { isActive: true, status: 'ACTIVE', deletedAt: null } as const;
const adminRole = { name: 'admin', deletedAt: null } as const;

const canReadAccounts = {
  userRoles: {
    some: {
      role: {
        deletedAt: null,
        rolePermissions: { some: { permission: { key: 'user:read:any' } } },
      },
    },
  },
};

export const openRequest = { deletedAt: null, status: 'OPEN_FOR_BIDS' } as const;
export const pendingOffer = {
  deletedAt: null,
  status: 'PENDING',
  provider: { deletedAt: null },
} as const;
export const acceptedBooking = {
  deletedAt: null,
  status: { not: 'CANCELLED' },
  bid: { deletedAt: null, status: 'ACCEPTED' },
} as const;

// Applied both when recording intents and immediately before each attempt:
// a revoked role, suspended account or replaced contact must stop retries.
export function marketplaceRecipient(vars: MarketplaceVars): Prisma.UserWhereInput {
  switch (vars.audience) {
    case 'admin':
      return {
        ...active,
        userRoles: { some: { role: adminRole } },
        // The dashboard welcome itself doesn't require access to other accounts.
        ...(vars.event === 'registered' && !('registeredAs' in vars)
          ? {}
          : { AND: [canReadAccounts] }),
      };
    case 'customer':
      return {
        ...active,
        customerRoleRevokedAt: null,
        // A public signup can immediately proceed into professional enrolment.
        ...(vars.event === 'registered'
          ? {
              userRoles: {
                none: { role: { name: { in: ['admin', 'provider'] }, deletedAt: null } },
              },
            }
          : {}),
      };
    case 'provider':
      return {
        ...active,
        providerRoleRevokedAt: null,
        userRoles: { some: { role: { name: 'provider', deletedAt: null } } },
        providerProfile: { is: { deletedAt: null } },
      };
  }
}

function verifiedDestination(channel: 'email' | 'whatsapp', to: string): Prisma.UserWhereInput {
  return channel === 'whatsapp'
    ? { phoneNumber: to, phoneVerifiedAt: { not: null } }
    : { email: to, emailVerifiedAt: { not: null } };
}

// Previously enqueued envelopes use internal keys. New ones contain public
// codes and must pass exactly the same owner, status and relation checks.
// A retry may happen after withdrawal or cancellation. Recheck the record
// as well as the verified destination and current role before sending it.
export async function mayDeliverMarketplace(
  db: Pick<PrismaTx, 'user' | 'serviceRequest'>,
  userId: string,
  vars: MarketplaceVars,
  channel: 'email' | 'whatsapp',
  to: string,
): Promise<boolean> {
  const account = await db.user.findFirst({
    where: { id: userId, ...marketplaceRecipient(vars), ...verifiedDestination(channel, to) },
    select: { id: true },
  });
  if (!account || vars.event === 'registered') return Boolean(account);
  const related: Prisma.ServiceRequestWhereInput = {
    ...entityReference(vars.requestId),
    deletedAt: null,
    ...(vars.audience === 'customer' && { seekerUserId: userId }),
  };
  if (vars.event === 'bidAccepted') {
    related.bookings = {
      some: {
        ...entityReference(vars.bookingId),
        ...acceptedBooking,
        ...(vars.audience === 'provider' && { provider: { userId } }),
      },
    };
  } else {
    related.status = openRequest.status;
    if (vars.event === 'bidReceived')
      related.bids = { some: { ...entityReference(vars.bidId), ...pendingOffer } };
  }
  return Boolean(await db.serviceRequest.findFirst({ where: related, select: { id: true } }));
}
