import { useLang } from '../../i18n/LanguageContext';

const labels: Record<string, [string, string]> = {
  visitor: ['Visitor', 'زائر'],
  customer: ['Customer', 'عميل'],
  provider: ['Provider', 'مهني'],
  admin: ['Administrator', 'مدير'],
  web: ['Website', 'الموقع'],
  ios: ['iOS', 'iOS'],
  android: ['Android', 'أندرويد'],
  backend: ['Server', 'الخادم'],
  stalled: ['Stalled', 'متعثّر'],
  help_requested: ['Help requested', 'طلب مساعدة'],
  in_progress: ['In progress', 'قيد التسجيل'],
  abandoned: ['Abandoned', 'لم يكمل التسجيل'],
  needs_help: ['Needs help', 'بحاجة لمساعدة'],
  completed: ['Completed', 'مكتمل'],
  signup_started: ['Registration started', 'بدء التسجيل'],
  contact_entered: ['Contact submitted', 'إدخال وسيلة التواصل'],
  otp_sent: ['Code sent', 'إرسال الرمز'],
  otp_verified: ['Code verified', 'التحقق من الرمز'],
  preferences_set: ['Preferences set', 'تحديد التفضيلات'],
  category_selected: ['Service selected', 'اختيار الخدمة'],
  documents_uploaded: ['Documents uploaded', 'رفع الوثائق'],
  service_area_set: ['Area configured', 'تحديد نطاق العمل'],
  signup_completed: ['Registration completed', 'إكمال التسجيل'],
  sign_up_completed: ['Registration completed', 'إكمال التسجيل'],
  friction_feedback: ['Survey answer', 'إجابة الاستبيان'],
  registration_abandoned: ['Registration abandoned', 'توقف التسجيل'],
  registration_error: ['Registration error', 'خطأ في التسجيل'],
  ux_friction_detected: ['Friction detected', 'رصد تعثر'],
  page_view: ['Page view', 'عرض صفحة'],
  scroll_depth: ['Scroll depth', 'عمق التمرير'],
  engagement_heartbeat: ['Active time', 'وقت التفاعل'],
  full_site_browsed: ['Full site browsed', 'تصفّح كامل'],
  link_opened: ['Link opened', 'فتح الرابط'],
  app_installed: ['App installed', 'تثبيت التطبيق'],
  app_first_open: ['First app open', 'أول فتح للتطبيق'],
  deferred_deep_link_matched: ['Install matched', 'مطابقة التثبيت بالرابط'],
  did_not_understand_steps: ['Unclear steps', 'الخطوات غير واضحة'],
  otp_problem: ['Verification code issue', 'مشكلة في رمز التحقق'],
  document_upload_issue: ['Document issue', 'مشكلة في الوثائق'],
  technical_error: ['Technical issue', 'مشكلة تقنية'],
  will_complete_later: ['Will return later', 'سيكمل لاحقاً'],
  other: ['Other', 'أخرى'],
  home: ['Home', 'الرئيسية'],
  services: ['Services', 'الخدمات'],
  service_detail: ['Service details', 'تفاصيل الخدمة'],
  pricing: ['Pricing', 'الأسعار'],
  how_it_works: ['How it works', 'آلية العمل'],
  faq: ['FAQ', 'الأسئلة الشائعة'],
  legal: ['Legal', 'الشروط والخصوصية'],
  about: ['About', 'عن المنصة'],
  auth: ['Sign in', 'تسجيل الدخول'],
  visit: ['Visit', 'زيارة'],
  link: ['Link', 'رابط'],
  engagement: ['Engagement', 'تفاعل'],
  app_install: ['Installation', 'تثبيت التطبيق'],
  registration: ['Registration', 'التسجيل'],
  friction: ['Friction', 'التعثر'],
  error: ['Technical error', 'خطأ تقني'],
  admin_audit: ['Audit', 'التدقيق'],
};

export function useReportText() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const label = (code?: string | null) =>
    code
      ? Object.prototype.hasOwnProperty.call(labels, code)
        ? labels[code][ar ? 1 : 0]
        : code
      : '—';
  const n = (value: number) => value.toLocaleString(lang, { maximumFractionDigits: 1 });
  const pct = (value: number | null) => (value == null ? '—' : `${n(value)}%`);
  const stamp = (value: string | number) =>
    new Date(value).toLocaleString(lang, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'UTC',
    });
  const elapsed = (seconds: number | null) => {
    if (seconds == null) return '—';
    const [unit, scale] =
      seconds >= 86400
        ? ([t('d', 'يوم'), 86400] as const)
        : seconds >= 3600
          ? ([t('h', 'س'), 3600] as const)
          : seconds >= 60
            ? ([t('min', 'د'), 60] as const)
            : ([t('s', 'ث'), 1] as const);
    return `${n(seconds / scale)} ${unit}`;
  };
  return { t, label, n, pct, stamp, elapsed };
}
