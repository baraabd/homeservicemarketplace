import type { Prisma } from '@homeservicemarketplace/database';

// Use the same total order as the current-case projection. Only the immediate
// successor of an eligible expiry can carry a renewal across retries.
export const renewalHistory = {
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  take: 2,
  select: {
    id: true,
    state: true,
    decisions: {
      where: { toState: 'EXPIRED' },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
      take: 1,
      select: { outcome: true },
    },
  },
} satisfies Prisma.VerificationCaseFindManyArgs;

export type RenewalHistory = readonly Prisma.VerificationCaseGetPayload<{
  select: typeof renewalHistory.select;
}>[];

function permitsRenewal(previous: RenewalHistory[number] | undefined): boolean {
  if (previous?.state !== 'EXPIRED') return false;
  // Revocation also closes a case. Never infer permission from EXPIRED alone.
  const outcome = previous.decisions[0]?.outcome;
  return outcome === 'REVERIFY_REQUIRED' || outcome === 'EXPIRED';
}

export function isRenewalCase(caseId: string, cases: RenewalHistory | null | undefined): boolean {
  return cases?.[0]?.id === caseId && permitsRenewal(cases[1]);
}

export function renewalPhase(
  cases: RenewalHistory | null | undefined,
): 'REQUIRED' | 'IN_PROGRESS' | 'PENDING' | null {
  const current = cases?.[0];
  if (!current) return null;
  if (permitsRenewal(current)) return 'REQUIRED';
  if (!isRenewalCase(current.id, cases)) return null;
  switch (current.state) {
    case 'DRAFT':
    case 'ACTION_REQUIRED':
      return 'IN_PROGRESS';
    case 'SUBMITTED':
    case 'IN_REVIEW':
      return 'PENDING';
    default:
      return null;
  }
}
