// Founder recognition survives the promotional term. Revocation removes both.
// Select no dates, amounts, referral details or internal grant identifiers.
export const founderBadge = {
  where: { kind: 'FOUNDER', status: 'GRANTED' },
  select: { kind: true },
  take: 1,
} as const;
