import { formatSyp } from './pricing';
import {
  isSypPaymentText,
  type AnnualPlan,
  type AnnualPaymentMethod,
  type ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import { kindLabel } from './payment-settings';
import { directoryLabels, type Lang } from './display';

type Field = Exclude<keyof AnnualPlan | keyof AnnualPaymentMethod, 'code' | 'version' | 'id'>;
const labels: Record<Field, [string, string]> = {
  instrument: ['المحفظة الرقمية', 'Digital wallet'],
  rail: ['شبكة الدفع', 'Payment network'],
  countryCode: ['البلد', 'Country'],
  kind: ['طريقة الدفع', 'Payment type'],
  checkoutUrl: ['صفحة الدفع', 'Checkout page'],
  officeAddress: ['عنوان المكتب', 'Office address'],
  officePhotos: ['صور المكتب', 'Office photos'],
  nameAr: ['الاسم بالعربية', 'Arabic name'],
  nameEn: ['الاسم بالإنجليزية', 'English name'],
  isActive: ['متاحة للاشتراك', 'Open for subscription'],
  annualPriceSyp: ['السعر السنوي', 'Annual price'],
  serviceCommissionSyp: ['عمولة الخدمة بالليرة السورية', 'Service commission in SYP'],
  maxSpecialties: ['حد التخصصات', 'Specialty limit'],
  specialtyApprovalMode: ['مراجعة التخصص', 'Specialty review'],
  aiConfidenceThreshold: ['حد الثقة', 'Confidence threshold'],
  mapDelayMinutes: ['تأخير الظهور بالدقائق', 'Map delay in minutes'],
  maxRadiusKm: ['نطاق التغطية بالكيلومتر', 'Radius in km'],
  directoryTier: ['فئة الدليل', 'Directory tier'],
  directBookingEnabled: ['الحجز المباشر', 'Direct booking'],
  maxConcurrentActiveJobs: ['الأعمال المتزامنة', 'Concurrent jobs'],
  maxScheduledJobs: ['حد الأعمال المنتظرة', 'Queue limit'],
  allowScheduledQueueWhenBusy: ['الانتظار عند الانشغال', 'Queue while busy'],
  priorityBidPlacement: ['أولوية العروض', 'Bid priority'],
  autoCloseHours: ['الإغلاق التلقائي بالساعات', 'Auto-close in hours'],
  priorityAlerts: ['التنبيهات العاجلة', 'Priority alerts'],
  maxPortfolioItems: ['صور معرض الأعمال', 'Portfolio images'],
  qrCardEnabled: ['بطاقة QR', 'Profile QR card'],
  enabled: ['استقبال الدفعات', 'Accept payments'],
  qrImageUrl: ['صورة رمز التحويل', 'Payment QR code'],
  recipientLabel: ['حساب المستلم', 'Recipient account'],
  instructionsAr: ['تعليمات التحويل بالعربية', 'Arabic instructions'],
  instructionsEn: ['تعليمات التحويل بالإنجليزية', 'English instructions'],
};

export function changedFields(
  previous: AnnualPlan | ShamCashConfig | null,
  next: AnnualPlan | ShamCashConfig,
  lang: Lang,
) {
  const ar = lang === 'ar';
  const format = (key: Field, value: unknown) => {
    if (
      (key === 'instructionsAr' || key === 'instructionsEn') &&
      typeof value === 'string' &&
      !isSypPaymentText(value)
    )
      return ar ? 'تعليمات سابقة' : 'Previous instructions';
    if (key === 'kind' && value) return kindLabel(value as AnnualPaymentMethod['kind'], lang);
    if (key === 'officePhotos' && Array.isArray(value)) return value.length.toLocaleString(lang);
    if (key === 'checkoutUrl' && typeof value === 'string' && URL.canParse(value))
      return new URL(value).host;
    if (key === 'qrImageUrl' && value) return ar ? 'صورة QR' : 'QR image';
    if (key === 'annualPriceSyp' && typeof value === 'number') return formatSyp(value, lang);
    if (key === 'maxRadiusKm' && value === null) return ar ? 'كامل المدينة' : 'Citywide';
    if (key === 'maxSpecialties' && value === null) return ar ? 'بلا حد' : 'Unlimited';
    if (key === 'directoryTier' && value)
      return directoryLabels(lang)[value as AnnualPlan['directoryTier']];
    if (key === 'specialtyApprovalMode' && value)
      return value === 'ai_auto'
        ? ar
          ? 'تقييم بالذكاء الاصطناعي'
          : 'AI screening'
        : ar
          ? 'يدوية بأولوية منخفضة'
          : 'Low-priority admin review';
    if (typeof value === 'boolean') return value ? (ar ? 'نعم' : 'Yes') : ar ? 'لا' : 'No';
    if (typeof value === 'number') return value.toLocaleString(lang);
    return value ? String(value) : '—';
  };
  const oldFields = new Map(Object.entries(previous ?? {}));
  return Object.entries(next)
    .filter(
      ([key, value]) =>
        Object.prototype.hasOwnProperty.call(labels, key) &&
        JSON.stringify(oldFields.get(key)) !== JSON.stringify(value),
    )
    .map(([key, value]) => ({
      key,
      label: labels[key as Field][ar ? 0 : 1],
      previous: format(key as Field, oldFields.get(key)),
      next: format(key as Field, value),
    }));
}
