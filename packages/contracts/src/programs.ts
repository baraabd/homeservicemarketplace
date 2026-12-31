export type RewardPlan = 'pro' | 'pro_plus' | 'business';
export type RewardKind = 'FOUNDER' | 'REFERRAL' | 'MILESTONE' | 'AMBASSADOR';
export interface ProgramSettings {
  version: number;
  foundersEnabled: boolean;
  ambassadorsEnabled: boolean;
  referralsEnabled: boolean;
  founderLimit: number;
  founderMonths: number;
  referralDays: number;
  milestoneCount: number;
  milestoneDays: number;
  ambassadorDays: number;
  weeklyGoal: number;
  planCode: RewardPlan;
}
export interface ProgramOffer {
  settings: ProgramSettings;
  founderCount: number;
}
export type AmbassadorState = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
export type ReferralState = 'PENDING' | 'QUALIFIED' | 'REJECTED';
export type RewardState = 'PENDING' | 'GRANTED' | 'REVOKED';
export interface ProgramAmbassador {
  status: AmbassadorState;
  governorate: string;
  area: string;
  weeklyQualified: number;
}
export interface ProgramBenefit {
  id: string;
  kind: RewardKind;
  status: RewardState;
  planCode: RewardPlan;
  days: number;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}
export interface MyPrograms extends ProgramOffer {
  eligible: boolean;
  code: string | null;
  referred: boolean;
  ambassador: ProgramAmbassador | null;
  referrals: { pending: number; qualified: number; rejected: number };
  founder: boolean;
  rewards: ProgramBenefit[];
}
export type ProgramTab = 'ambassadors' | 'founders' | 'referrals' | 'rewards';
export interface ProgramRow {
  id: string;
  providerProfileId: string;
  name: string;
  city: string | null;
  status: AmbassadorState | ReferralState | RewardState;
  createdAt: string;
  ambassador?: ProgramAmbassador;
  reward?: ProgramBenefit;
  referredName?: string;
  bookingId?: string;
  reason: string | null;
}
export interface ProgramReport extends ProgramOffer {
  canManage: boolean;
  counts: {
    activeAmbassadors: number;
    pendingAmbassadors: number;
    qualifiedReferrals: number;
    pendingRewards: number;
  };
  rows: ProgramRow[];
  total: number;
  page: number;
  pageSize: number;
}
export const SYRIAN_GOVERNORATES = [
  'حلب',
  'دمشق',
  'ريف دمشق',
  'حمص',
  'حماة',
  'إدلب',
  'اللاذقية',
  'طرطوس',
  'درعا',
  'السويداء',
  'القنيطرة',
  'دير الزور',
  'الرقة',
  'الحسكة',
] as const;
