import type { TechnicalOperation } from './technical-monitor';

/** Reviewed descriptions, never values from an API request or a browser error. */
export const TECHNICAL_OPERATION_TITLES = {
  portfolio_upload: { ar: 'تعذر رفع صور أعمال المهني', en: 'Portfolio upload failed' },
  portfolio_save: { ar: 'تعذر حفظ معرض أعمال المهني', en: 'Portfolio could not be saved' },
  availability_save: { ar: 'تعذر حفظ أوقات عمل المهني', en: 'Working hours could not be saved' },
  public_profile_save: {
    ar: 'تعذر حفظ الملف العام للمهني',
    en: 'Public profile could not be saved',
  },
  onboarding_save: {
    ar: 'تعذر حفظ بيانات تسجيل المهني',
    en: 'Provider registration could not be saved',
  },
  onboarding_submit: {
    ar: 'تعذر إرسال تسجيل المهني للمراجعة',
    en: 'Provider registration submission failed',
  },
  api_request: { ar: 'خطأ تقني في الاتصال بالخدمة', en: 'Service connection interrupted' },
  page_render: { ar: 'تعذر عرض صفحة التطبيق', en: 'Application page error' },
  request_intake_save: { ar: 'تعذر حفظ وصف الطلب', en: 'Request description could not be saved' },
  request_intake_assist: {
    ar: 'تعذر تشغيل المساعد الذكي للطلب',
    en: 'Request assistant unavailable',
  },
  request_intake_review: { ar: 'تعذر مراجعة وصف الطلب', en: 'Request description review failed' },
  request_publish: { ar: 'تعذر نشر طلب الخدمة', en: 'Service request publication failed' },
  request_media_upload: { ar: 'تعذر رفع صور الطلب', en: 'Request attachment upload failed' },
  request_media_confirm: {
    ar: 'تعذر تأكيد رفع صور الطلب',
    en: 'Request attachments could not be confirmed',
  },
  realtime_connection: { ar: 'تعذر الاتصال بخدمة التحديث الفوري', en: 'Live connection failed' },
  realtime_delivery: { ar: 'تعذر إيصال التحديث الفوري', en: 'Live update failed' },
  voice_connection: { ar: 'تعذر إنشاء المكالمة الصوتية', en: 'Voice call connection failed' },
  avatar_upload: { ar: 'تعذر رفع الصورة الشخصية', en: 'Profile photo upload failed' },
  reverse_geocode: { ar: 'تعذر تحديد العنوان من الموقع', en: 'Address lookup failed' },
  query_load: { ar: 'تعذر تحميل بيانات الصفحة', en: 'Page data could not be loaded' },
  mutation_execute: { ar: 'تعذر تنفيذ التغيير', en: 'Change could not be completed' },
  client_action: { ar: 'تعذر تنفيذ إجراء في التطبيق', en: 'Application action failed' },
  pagination_overlap: {
    ar: 'تكررت عناصر بين صفحات النتائج',
    en: 'Duplicate items across result pages',
  },
  asset_load: { ar: 'تعذر تحميل أحد ملفات التطبيق', en: 'Application asset failed to load' },
} as const satisfies Record<TechnicalOperation, { ar: string; en: string }>;
