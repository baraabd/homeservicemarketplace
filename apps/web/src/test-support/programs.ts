import type { ProgramReport, ProgramRow } from '@homeservicemarketplace/contracts';
export const row: ProgramRow = {
  id: 'record-1',
  providerProfileId: 'profile-1',
  name: 'Ayman',
  createdAt: '2026-12-30T12:00:00Z',
  status: 'PENDING',
  city: 'Damascus',
  reason: null,
};
export const reward = {
  id: row.id,
  status: 'PENDING',
  kind: 'REFERRAL',
  createdAt: row.createdAt,
  days: 15,
  planCode: 'pro',
  startsAt: null,
  endsAt: null,
} as const;
export const report: ProgramReport = {
  canManage: true,
  rows: [
    {
      ...row,
      ambassador: { status: 'PENDING', area: 'المزة', governorate: 'دمشق', weeklyQualified: 4 },
    },
  ],
  total: 1,
  page: 1,
  pageSize: 20,
  founderCount: 12,
  counts: {
    activeAmbassadors: 5,
    pendingAmbassadors: 1,
    qualifiedReferrals: 28,
    pendingRewards: 3,
  },
  settings: {
    version: 6,
    planCode: 'pro',
    foundersEnabled: true,
    ambassadorsEnabled: true,
    referralsEnabled: true,
    founderLimit: 1000,
    founderMonths: 3,
    weeklyGoal: 10,
    milestoneCount: 5,
    referralDays: 15,
    ambassadorDays: 7,
    milestoneDays: 30,
  },
};
