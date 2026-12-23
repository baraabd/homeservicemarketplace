import {
  includesPreBidChat,
  type AnnualPlan,
  type PublicAnnualPlan,
} from '@homeservicemarketplace/contracts';
import type { Lang } from './display';

export function planBenefits(plan: PublicAnnualPlan, lang: Lang) {
  const ar = lang === 'ar';
  const availability = (included: boolean) =>
    included ? (ar ? 'متاح' : 'Included') : ar ? 'غير متاح' : 'Unavailable';
  return [
    {
      label: ar ? 'التخصصات' : 'Specialties',
      value: plan.maxSpecialties ?? (ar ? 'بلا حد' : 'Unlimited'),
    },
    {
      label: ar ? 'نطاق العمل' : 'Coverage',
      value:
        plan.maxRadiusKm === null
          ? ar
            ? 'كامل المدينة'
            : 'Citywide'
          : `${plan.maxRadiusKm} ${ar ? 'كم' : 'km'}`,
    },
    {
      label: ar ? 'ظهور الطلبات' : 'Map requests',
      value:
        plan.mapDelayMinutes === 0
          ? ar
            ? 'فوري'
            : 'Instant'
          : ar
            ? `بعد ${plan.mapDelayMinutes} دقيقة`
            : `After ${plan.mapDelayMinutes} min`,
    },
    { label: ar ? 'أعمال متزامنة' : 'Active jobs', value: plan.maxConcurrentActiveJobs },
    {
      label: ar ? 'أعمال في الانتظار' : 'Queued jobs',
      value: plan.allowScheduledQueueWhenBusy ? plan.maxScheduledJobs : 0,
    },
    {
      label: ar ? 'محادثة العميل' : 'Customer chat',
      value: includesPreBidChat(plan)
        ? ar
          ? 'قبل العرض وبعده'
          : 'Before and after bidding'
        : ar
          ? 'الردّ فقط'
          : 'Reply only',
    },
    {
      label: ar ? 'الحجز المباشر' : 'Direct booking',
      value: availability(plan.directBookingEnabled),
    },
  ];
}

export function portfolioLimit(plan: AnnualPlan, lang: Lang) {
  return {
    label: lang === 'ar' ? 'صور معرض الأعمال' : 'Portfolio images',
    value: plan.maxPortfolioItems,
  };
}

export function testLimits(plan: AnnualPlan, lang: Lang) {
  return [...planBenefits(plan, lang), portfolioLimit(plan, lang)];
}
