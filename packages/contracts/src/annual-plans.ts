export type AnnualPlanCode = 'basic' | 'pro' | 'pro_plus' | 'business';
export interface AnnualPlan {
  code: AnnualPlanCode;
  version: number;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
  annualPriceUsd: number;
  serviceCommissionSyp: 0;
  maxSpecialties: number | null;
  specialtyApprovalMode: 'admin_low_priority' | 'ai_auto';
  aiConfidenceThreshold: number; // 0..1
  mapDelayMinutes: number;
  maxRadiusKm: number | null;
  directoryTier: 'none' | 'certified_craftsman' | 'certified_craftsman_plus' | 'certified_workshop';
  directBookingEnabled: boolean;
  maxConcurrentActiveJobs: number;
  maxScheduledJobs: number;
  allowScheduledQueueWhenBusy: boolean;
  priorityBidPlacement: boolean;
  autoCloseHours: number;
  priorityAlerts: boolean;
  maxPortfolioItems: number;
  qrCardEnabled: boolean;
}
export interface ShamCashConfig {
  version: number;
  enabled: boolean;
  qrImageUrl: string;
  recipientLabel: string;
  instructionsAr: string;
  instructionsEn: string;
  sypPerUsd: number | null;
}
export interface AnnualPlanAudit {
  id: string;
  changedByAdminId: string;
  key: string;
  version: number;
  previous: AnnualPlan | ShamCashConfig | null;
  next: AnnualPlan | ShamCashConfig;
  reason: string;
  createdAt: string;
}
export interface AnnualCatalog {
  paymentMode?: 'SANDBOX' | 'LIVE' | 'DISABLED';
  plans: AnnualPlan[];
  shamCash: ShamCashConfig;
  history: AnnualPlanAudit[];
}

/** The machine-readable country, when present, takes precedence over legacy display text. */
export function isAnnualMarket(provider: {
  serviceAreaCountryCode?: string | null;
  serviceAreaCountry?: string | null;
}): boolean {
  const code = provider.serviceAreaCountryCode?.trim().toUpperCase();
  if (code) return code === 'SY';
  const country = provider.serviceAreaCountry?.trim().toLowerCase();
  return (
    country === 'sy' ||
    country === 'syria' ||
    country === 'syrian arab republic' ||
    country === 'الجمهورية العربية السورية' ||
    country === 'سوريا' ||
    country === 'سورية'
  );
}
