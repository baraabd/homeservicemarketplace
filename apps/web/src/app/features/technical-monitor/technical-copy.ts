import type {
  TechnicalIncidentPriority,
  TechnicalIncidentStatus,
  TechnicalResolutionCode,
} from '@homeservicemarketplace/contracts';

export const statusLabels: Record<TechnicalIncidentStatus, { ar: string; en: string }> = {
  OPEN: { ar: 'جديدة', en: 'Open' },
  ACKNOWLEDGED: { ar: 'تم الاستلام', en: 'Acknowledged' },
  IN_PROGRESS: { ar: 'قيد المعالجة', en: 'In progress' },
  RESOLVED: { ar: 'تم الحل', en: 'Resolved' },
};
export const priorityLabels: Record<TechnicalIncidentPriority, { ar: string; en: string }> = {
  CRITICAL: { ar: 'عاجلة جدًا', en: 'Critical' },
  HIGH: { ar: 'عالية', en: 'High' },
  MEDIUM: { ar: 'متوسطة', en: 'Medium' },
  LOW: { ar: 'منخفضة', en: 'Low' },
};
export const resolutionLabels: Record<TechnicalResolutionCode, { ar: string; en: string }> = {
  FIX_DEPLOYED: { ar: 'نُشر الإصلاح', en: 'Fix deployed' },
  CONFIGURATION_REPAIRED: { ar: 'صُححت الإعدادات', en: 'Configuration repaired' },
  DEPENDENCY_RECOVERED: { ar: 'عادت الخدمة للعمل', en: 'Dependency recovered' },
  DUPLICATE: { ar: 'تذكرة مكررة', en: 'Duplicate' },
  NOT_REPRODUCIBLE: { ar: 'لم يتكرر بعد التحقيق', en: 'Not reproducible after investigation' },
};

const storageDiagnosticLabels: Record<string, { ar: string; en: string }> = {
  MEDIA_STORAGE_MISCONFIGURED: {
    ar: 'تحتاج إعدادات تخزين الصور إلى التصحيح',
    en: 'Image storage configuration needs correction',
  },
  MEDIA_STORAGE_ACCESS_DENIED: {
    ar: 'صلاحيات تخزين الصور تمنع الحفظ',
    en: 'Image storage permissions prevent saving',
  },
  MEDIA_STORAGE_UNAVAILABLE: {
    ar: 'خدمة تخزين الصور غير متاحة',
    en: 'Image storage is unavailable',
  },
};

export function storageDiagnosticLabel(code: string, lang: 'ar' | 'en') {
  return (
    storageDiagnosticLabels[code]?.[lang] ??
    (lang === 'ar'
      ? 'راجع سجل الخادم باستخدام مرجع الطلب'
      : 'Use the request reference to inspect server logs')
  );
}

export function incidentTitle(code: string, route: string, lang: 'ar' | 'en') {
  const ar = lang === 'ar';
  if (route.includes('media') || route.includes('PORTFOLIO'))
    return ar ? 'تعطل حفظ أو رفع الصور' : 'Image upload or storage failure';
  if (
    route.includes('WORKING_HOURS') ||
    route.includes('AVAILABILITY') ||
    route.includes('availability')
  )
    return ar ? 'تعطل حفظ ساعات العمل' : 'Working hours could not be saved';
  if (/\/steps\/PROFILE$/u.test(route) || route.includes('PUBLIC_PROFILE'))
    return ar ? 'تعطل حفظ الملف التعريفي' : 'Public profile could not be saved';
  if (code === 'CLIENT_RUNTIME_ERROR' || code === 'CLIENT_UNHANDLED_REJECTION')
    return ar ? 'خطأ في تشغيل الصفحة' : 'Application page error';
  if (code === 'NETWORK_ERROR' || code === 'REQUEST_TIMEOUT')
    return ar ? 'تعذر الاتصال بالخدمة' : 'Service connection interrupted';
  return ar ? 'عطل تقني في الخدمة' : 'Service failure';
}

export function technicalDate(value: string, lang: 'ar' | 'en') {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}
