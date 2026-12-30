import { TECHNICAL_OPERATION_TITLES } from '@homeservicemarketplace/contracts';
import type {
  TechnicalErrorCode,
  TechnicalOperation,
  TechnicalIncidentOccurrence,
  TechnicalIncidentPriority,
  TechnicalIncidentStatus,
  TechnicalResolutionCode,
  TechnicalApplication,
} from '@homeservicemarketplace/contracts';

const applicationLabels: Record<TechnicalApplication, { ar: string; en: string }> = {
  SEEKER: { ar: 'تطبيق العميل', en: 'Customer app' },
  PROVIDER: { ar: 'تطبيق المهني', en: 'Provider app' },
  ADMIN: { ar: 'تطبيق الإدارة', en: 'Admin app' },
  TECHNICAL: { ar: 'بوابة الفريق التقني', en: 'Technical portal' },
  UNKNOWN: { ar: 'غير محدد', en: 'Unknown' },
};

export function technicalApplicationLabel(
  application: TechnicalApplication | undefined,
  lang: 'ar' | 'en',
) {
  return (applicationLabels[application ?? 'UNKNOWN'] ?? applicationLabels.UNKNOWN)[lang];
}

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

function receiptScannerGuidance(ar: string, en: string) {
  return {
    ar: ar + ' تابع المراجعة اليدوية في «الماليات» ضمن «طلبات الشراء».',
    en: en + ' The manual review queue is under Financials → Receipts.',
  };
}

const serviceDiagnosticLabels: Record<string, { ar: string; en: string }> = {
  RECEIPT_SCANNER_DISABLED: receiptScannerGuidance(
    'فاحص الإيصالات غير مفعّل على الخادم. تحقّق من إعدادات ClamAV.',
    'Receipt scanning is disabled on the server. Check the ClamAV configuration.',
  ),
  RECEIPT_SCANNER_UNAVAILABLE: receiptScannerGuidance(
    'تعذّر فحص الإيصالات تلقائيًا. تحقّق من اتصال الخادم بخدمة ClamAV.',
    'Automatic receipt scanning failed. Check connectivity to ClamAV.',
  ),
  RECEIPT_SCANNER_TIMEOUT: receiptScannerGuidance(
    'انتهت مهلة فحص الإيصالات. تحقّق من زمن استجابة ClamAV.',
    'Receipt scanning timed out. Check ClamAV response times.',
  ),
  MARKET_REGISTRY_MISSING: {
    ar: 'قائمة دول العمل غير محدّدة. راجع سجل إعدادات المنصة وتحقّق من تفعيل الدول المعتمدة ومناطقها الزمنية.',
    en: 'The work market registry is missing. Review the settings history and check the approved countries and their time zones.',
  },
  NO_POLICY_IN_FORCE: {
    ar: 'لا توجد سياسة تحقق سارية لهذا المهني. راجع تاريخ سريان سياسة التحقق ونطاقها حسب البلد ونوع الحساب قبل إعادة رفع الوثيقة.',
    en: 'No verification policy applies to this provider. Check the effective date, country and provider type before another upload.',
  },
  MEDIA_STORAGE_MISCONFIGURED: {
    ar: 'تحتاج إعدادات تخزين الصور إلى التصحيح. راجع مزوّد التخزين واسم الحاوية ونقطة الاتصال في بيئة الخادم.',
    en: 'Image storage configuration needs correction. Check the configured storage driver, bucket and endpoint.',
  },
  MEDIA_STORAGE_ACCESS_DENIED: {
    ar: 'صلاحيات تخزين الصور تمنع الحفظ. تحقق من صلاحيات الكتابة في وجهة الرفع المحددة.',
    en: 'Image storage permissions prevent saving. Check write access to the configured upload destination.',
  },
  MEDIA_STORAGE_UNAVAILABLE: {
    ar: 'خدمة تخزين الصور غير متاحة. طابق مرجع الطلب مع سجل الخادم وتحقق من اتصال الخادم بمزوّد التخزين.',
    en: 'Image storage is unavailable. Match the request reference to server logs and check connectivity to the storage provider.',
  },
  DATABASE_SCHEMA_MISMATCH: {
    ar: 'تحقق من وجود الجداول والأعمدة التي يتطلبها إصدار الخادم ومن تطبيق ترحيلات قاعدة البيانات.',
    en: 'Check the tables and columns required by this server release against the applied database migrations.',
  },
  DATABASE_UNAVAILABLE: {
    ar: 'تحقق من توفر قاعدة البيانات واتصال الخادم بها وقت العطل.',
    en: 'Check database availability and server connectivity at the time of the failure.',
  },
  UPSTREAM_TIMEOUT: {
    ar: 'راجع زمن استجابة الخدمة التي يستدعيها الخادم وقارنه بالمهلة المحددة.',
    en: 'Compare the upstream service response time with the configured timeout.',
  },
  CONNECTION_REFUSED: {
    ar: 'تحقق من تشغيل الخدمة المطلوبة ومن عنوانها ومنفذ الاتصال بها.',
    en: 'Check that the target service is running on the configured host and port.',
  },
};

export function diagnosticGuidance(
  code: TechnicalErrorCode,
  entry: TechnicalIncidentOccurrence,
  lang: 'ar' | 'en',
) {
  const ar = lang === 'ar';
  const service = entry.diagnosticCode && serviceDiagnosticLabels[entry.diagnosticCode]?.[lang];
  if (service) return service;
  if (entry.diagnostics?.errorType === 'ChunkLoadError')
    return ar
      ? 'تحقق من توفر ملفات الإصدار على خادم الويب ومن توافقها مع النسخة المخزنة في المتصفح.'
      : 'Check that the deployed scripts are available and match the cached page.';
  if (entry.operation === 'realtime_connection' || entry.operation === 'realtime_delivery')
    return ar
      ? 'تحقق من اتصال Socket.IO ومن وصول تأكيد الاستلام، ثم راجع حالة Redis وسجل إعادة الاتصال في وقت العطل.'
      : 'Check the Socket.IO connection and acknowledgements, then inspect Redis and reconnect logs at the time of failure.';
  if (entry.operation === 'voice_connection')
    return ar
      ? 'تحقق من تبادل إشارات المكالمة، وإمكانية الوصول إلى خوادم ICE وTURN من شبكة المستخدم.'
      : 'Check call signalling and whether the client network can reach the ICE and TURN servers.';
  if (entry.operation === 'asset_load')
    return ar
      ? 'تحقق من توفر الملف وصلاحية رابط الوسائط وتوافق ملفات الإصدار مع الصفحة.'
      : 'Check the asset, the media link lifetime and whether the page and deployed files match.';
  if (entry.operation === 'pagination_overlap')
    return ar
      ? 'راجع ترتيب النتائج ومؤشر الصفحة التالية. تأكد من ثبات الترتيب عند تساوي التواريخ.'
      : 'Inspect pagination order and the next cursor. Check for a stable tie-breaker when dates match.';
  if (entry.operation === 'query_load' || entry.operation === 'mutation_execute')
    return ar
      ? 'قارن بنية الاستجابة بما تتوقعه الصفحة وراجع معالجة البيانات بعد وصول الرد.'
      : 'Compare the response shape with the page contract and inspect client processing after the response.';
  if (code === 'CLIENT_UNHANDLED_REJECTION')
    return ar
      ? 'لم يُعالج فشل عملية غير متزامنة. راجع معالجة الأخطاء في العملية التي بدأت من هذه الصفحة.'
      : 'An asynchronous failure went unhandled. Check the rejection handler for the operation started on this page.';
  if (code === 'CLIENT_RUNTIME_ERROR')
    return ar
      ? 'راجع موضع الخطأ في ملفات الإصدار نفسه. استخدم خريطة المصدر لتحديد السطر الأصلي عند توفرها.'
      : 'Inspect the failing code in the same release. Use its source map to locate the original line if available.';
  if (entry.source === 'FRONTEND' && entry.diagnostics?.online === false && !entry.statusCode)
    return ar
      ? 'أفاد المتصفح بانقطاع الاتصال وقت الطلب. تحقق من عودة الشبكة قبل متابعة الفحص.'
      : 'The browser reported being offline during the request. Check whether connectivity has returned.';
  if (code === 'REQUEST_TIMEOUT' || entry.statusCode === 504)
    return ar
      ? 'قارن مهلة الطلب بزمن الاستجابة وراجع تأخر الخدمات التي يعتمد عليها المسار.'
      : 'Compare the request timeout with response times and check for delays in dependent services.';
  if (entry.source === 'FRONTEND' && !entry.statusCode)
    return ar
      ? 'لم يُسجّل رد HTTP. تحقق من وصول الطلب إلى الخادم ومن سياسة مشاركة الموارد بين النطاقات.'
      : 'No HTTP response was recorded. Check whether the request reached the server and review cross-origin access.';
  if (code === 'DEPENDENCY_UNAVAILABLE' || entry.statusCode === 503)
    return ar
      ? 'لم تكن الخدمة متاحة. راجع سجل الخادم وحالة الخدمات المرتبطة وقت الطلب لتحديد السبب.'
      : 'The service was unavailable. Check server logs and dependency health at the time of the request.';
  return ar
    ? 'طابق وقت العطل والمسار مع سجل الخادم، واستخدم مرجع الطلب إن توفر.'
    : 'Match the time and route to server logs, using the request reference when available.';
}

export function incidentTitle(
  code: string,
  route: string,
  lang: 'ar' | 'en',
  operation?: TechnicalOperation | null,
) {
  const ar = lang === 'ar';
  if (route === '/startup') return ar ? 'تعذر بدء التطبيق' : 'Application startup failed';
  if (route === '/startup/auth')
    return ar ? 'انقطع الاتصال أثناء المصادقة' : 'Authentication connection failed';
  if (route === '/startup/select')
    return ar ? 'تعطّلت الصفحة قبل تسجيل الدخول' : 'Signed-out page error';
  if (
    operation &&
    operation !== 'api_request' &&
    route !== '/v1/media/presigned-url' &&
    Object.prototype.hasOwnProperty.call(TECHNICAL_OPERATION_TITLES, operation)
  )
    return TECHNICAL_OPERATION_TITLES[operation][lang];

  if (route.includes('/request-intakes')) {
    if (route.endsWith('/assist'))
      return ar ? 'تعطل مساعد وصف الطلب' : 'Request assistant unavailable';
    if (route.endsWith('/review'))
      return ar ? 'تعذر مراجعة وصف الطلب' : 'Request description review failed';
    return ar ? 'تعذر حفظ أو تحميل وصف الطلب' : 'Request description could not be saved or loaded';
  }
  if (route === '/v1/requests' || route === '/v1/me/requests')
    return ar ? 'تعذر الوصول إلى طلبات الخدمة' : 'Service requests unavailable';
  if (route.includes('/request-attachments/finalize'))
    return ar ? 'تعذر تأكيد مرفقات الطلب' : 'Request attachments could not be confirmed';
  if (route.includes('/request-attachments/upload'))
    return ar ? 'فشل رفع مرفقات الطلب' : 'Request attachment upload failed';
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

export function technicalDate(
  value: string,
  lang: 'ar' | 'en',
  timeStyle: 'short' | 'medium' = 'short',
) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en', {
    dateStyle: 'medium',
    timeStyle,
  }).format(date);
}
