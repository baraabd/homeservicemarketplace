import {
  todayInZone,
  type AdminAuditCategory,
  type AdminAuditLog,
} from '@homeservicemarketplace/contracts';
import { caseAuditLabel } from '../../features/admin-verification/copy/verification-copy';

export function auditDay(value: string | null) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = value === 'today' ? todayInZone(zone) : value;
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const start = new Date(day + 'T00:00:00');
  if (Number.isNaN(start.getTime()) || todayInZone(zone, start) !== day) return null;
  // Advance the calendar, not the clock: spring and autumn days can be 23 or 25 hours.
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  return { day, from: start.toISOString(), until: end.toISOString() };
}

const labels: Record<string, [string, string]> = {
  ADMIN_ACCESS_APPROVED: ['Admin access approved', 'منح صلاحية الإدارة'],
  ADMIN_ACCESS_CANCELLED: ['Admin request cancelled', 'إلغاء طلب صلاحية الإدارة'],
  ADMIN_ACCESS_REJECTED: ['Admin request rejected', 'رفض طلب صلاحية الإدارة'],
  ADMIN_ACCESS_REQUESTED: ['Admin access requested', 'طلب صلاحية الإدارة'],
  ADMIN_CATEGORY_APPLICATION_APPROVED: ['Specialty approved', 'اعتماد تخصص'],
  ADMIN_CATEGORY_APPLICATION_REJECTED: ['Specialty rejected', 'رفض تخصص'],
  ADMIN_CATEGORY_CREATED: ['Category created', 'إنشاء تصنيف'],
  ADMIN_CATEGORY_UPDATED: ['Category updated', 'تحديث تصنيف'],
  ADMIN_DISPUTE_OPENED: ['Dispute opened', 'فتح نزاع'],
  ADMIN_DISPUTE_RESOLVED: ['Dispute resolved', 'حل نزاع'],
  ADMIN_DISPUTE_UPDATED: ['Dispute updated', 'تحديث نزاع'],
  ADMIN_EQUIPMENT_CREATED: ['Equipment added', 'إضافة معدّات'],
  ADMIN_EQUIPMENT_UPDATED: ['Equipment updated', 'تحديث معدّات'],
  ADMIN_PORTFOLIO_APPROVED: ['Work approved', 'قبول عمل في المعرض'],
  ADMIN_PORTFOLIO_REJECTED: ['Work rejected', 'رفض عمل في المعرض'],
  ADMIN_PROFILE_CORRECTION_APPROVED: ['Profile correction approved', 'اعتماد تصحيح الملف'],
  ADMIN_PROFILE_CORRECTION_CANCELLED: ['Profile correction cancelled', 'إلغاء تصحيح الملف'],
  ADMIN_PROFILE_CORRECTION_REJECTED: ['Profile correction rejected', 'رفض تصحيح الملف'],
  ADMIN_PROFILE_CORRECTION_REQUESTED: ['Profile correction requested', 'طلب تصحيح الملف'],
  ADMIN_PROVIDER_APPROVED: ['Provider approved', 'قبول مهني'],
  ADMIN_PROVIDER_NOTES_UPDATED: ['Provider notes', 'تحديث ملاحظات المهني'],
  ADMIN_PROVIDER_REJECTED: ['Provider rejected', 'رفض مهني'],
  ADMIN_PROVIDER_SUSPENDED: ['Provider suspended', 'إيقاف مهني'],
  ADMIN_REVIEW_HIDDEN: ['Review hidden', 'إخفاء تقييم'],
  ADMIN_REVIEW_RESTORED: ['Review restored', 'إعادة عرض تقييم'],
  ADMIN_SETTING_UPDATED: ['Setting changed', 'تغيير إعداد'],
  ADMIN_SUPPORT_ASSIGNED: ['Ticket assigned', 'إسناد تذكرة'],
  ADMIN_SUPPORT_AVAILABILITY_CHANGED: ['Availability changed', 'تغيير حالة التوفر'],
  ADMIN_SUPPORT_CLOSED: ['Ticket closed', 'إغلاق تذكرة'],
  ADMIN_SUPPORT_ESCALATION_REQUESTED: ['Escalation requested', 'طلب تصعيد التذكرة'],
  ADMIN_SUPPORT_PENDING: ['Ticket put on hold', 'تعليق تذكرة'],
  ADMIN_SUPPORT_RELEASED: ['Ticket released', 'إعادة تذكرة إلى الطابور'],
  ADMIN_SUPPORT_REOPENED: ['Ticket reopened', 'إعادة فتح تذكرة'],
  ADMIN_SUPPORT_REPLIED: ['Support response', 'الرد على تذكرة'],
  ADMIN_SUPPORT_RESUMED: ['Ticket resumed', 'استئناف تذكرة'],
  ADMIN_USER_RESTORED: ['User restored', 'إعادة تفعيل حساب'],
  ADMIN_USER_SUSPENDED: ['User suspended', 'إيقاف حساب'],
  ADMIN_WORK_AREA_CHANGE_APPROVED: ['Work area approved', 'اعتماد منطقة العمل'],
  ADMIN_WORK_AREA_CHANGE_REJECTED: ['Work area rejected', 'رفض تغيير منطقة العمل'],
  BOOKING_REVIEW_SUBMITTED: ['Booking reviewed', 'تقييم حجز'],
  DISPUTE_EVIDENCE_READ: ['Dispute evidence accessed', 'الوصول إلى أدلة النزاع'],
  DISPUTE_PRIVATE_RETENTION: ['Private dispute data retention', 'الاحتفاظ ببيانات النزاع الخاصة'],
  EMAIL_VERIFICATION_RESENT: ['Email verification resent', 'إعادة إرسال التحقق من البريد'],
  EMAIL_VERIFIED: ['Email verified', 'تأكيد البريد الإلكتروني'],
  LOGIN_FAILED: ['Sign-in failed', 'تعذّر تسجيل الدخول'],
  LOGIN_LOCKED: ['Sign-in locked', 'حظر تسجيل الدخول'],
  LOGIN_SUCCESS: ['Signed in', 'تسجيل الدخول'],
  LOGOUT: ['Signed out', 'تسجيل الخروج'],
  LOGOUT_ALL: ['Signed out of all sessions', 'تسجيل الخروج من جميع الجلسات'],
  MFA_BACKUP_USED: ['Recovery code used', 'استخدام رمز استرداد'],
  MFA_CHALLENGE_FAILED: ['MFA failed', 'فشل التحقق الإضافي'],
  MFA_DISABLED: ['MFA disabled', 'تعطيل التحقق الإضافي'],
  MFA_ENROLLED: ['MFA enabled', 'تفعيل التحقق الإضافي'],
  MONEY_COMMAND_ACCEPTED: ['Financial instruction accepted', 'قبول طلب مالي'],
  MONEY_EXTERNAL_EVENT_PROCESSED: ['External payment event processed', 'معالجة حدث مالي خارجي'],
  MONEY_LEDGER_POSTED: ['Ledger posted', 'تسجيل حركة مالية'],
  MONEY_LEDGER_REVERSED: ['Ledger reversed', 'عكس حركة مالية'],
  MONEY_MANUAL_REFUND_RECORDED: ['Manual refund recorded', 'تسجيل استرداد يدوي'],
  MONEY_MANUAL_REVIEW_DECIDED: ['Payment reviewed', 'مراجعة دفعة'],
  MONEY_MANUAL_SETTLEMENT_RECORDED: ['Manual settlement recorded', 'تسجيل تسوية يدوية'],
  MONEY_RECEIPT_SCANNED: ['Receipt scanned', 'فحص إيصال'],
  MONEY_RECEIPT_UPLOADED: ['Receipt uploaded', 'رفع إيصال'],
  MONEY_RECEIPT_VIEWED: ['Receipt opened', 'فتح إيصال'],
  MONEY_REFUND_RESULT_RECORDED: ['Refund result recorded', 'تسجيل نتيجة الاسترداد'],
  OAUTH_LINKED: ['External sign-in linked', 'ربط تسجيل الدخول الخارجي'],
  OTP_RESENT: ['One-time code resent', 'إعادة إرسال رمز التحقق'],
  OUTBOX_DEAD_LETTER_REPLAYED: ['Undelivered event replayed', 'إعادة تشغيل حدث تعذّر تسليمه'],
  PHONE_VERIFICATION_REQUESTED: ['Phone verification requested', 'طلب التحقق من الهاتف'],
  PHONE_VERIFIED: ['Phone verified', 'تأكيد الهاتف'],
  PORTFOLIO_CONTENT_UPDATED: ['Portfolio updated', 'تحديث معرض الأعمال'],
  PROVIDER_CATEGORY_APPLIED: ['Specialty requested', 'طلب إضافة تخصص'],
  PROVIDER_CATEGORY_REMOVED: ['Specialty removed', 'إزالة تخصص'],
  PROVIDER_CATEGORY_WITHDRAWN: ['Specialty request withdrawn', 'سحب طلب تخصص'],
  PROVIDER_ONBOARDING_SUBMITTED: ['Provider application submitted', 'إرسال طلب انضمام مهني'],
  PROVIDER_PROFILE_CORRECTION_SUBMITTED: ['Profile correction submitted', 'إرسال تصحيح الملف'],
  PROVIDER_UPGRADE_REQUESTED: ['Provider account requested', 'طلب حساب مهني'],
  PROVIDER_WORK_AREA_CHANGE_CANCELLED: [
    'Work area request cancelled',
    'إلغاء طلب تغيير منطقة العمل',
  ],
  PROVIDER_WORK_AREA_CHANGE_REQUESTED: ['Work area change requested', 'طلب تغيير منطقة العمل'],
  REFRESH_REPLAY: ['Refresh token reused', 'إعادة استخدام رمز تجديد الجلسة'],
  REFRESH_ROTATED: ['Session refreshed', 'تجديد الجلسة'],
  PRIMARY_ADMIN_PROTECTED: ['Primary administrator protected', 'حماية حساب المسؤول الرئيسي'],
  PRIMARY_ADMIN_CHANGE_DENIED: [
    'Primary administrator change denied',
    'رفض تغيير حساب المسؤول الرئيسي',
  ],
  ROLE_ASSIGNED: ['Role assigned', 'منح دور'],
  ROLE_REVOKED: ['Role removed', 'إزالة دور'],
  SERVICE_AREA_EXPANSION_OVERRIDE_CLEARED: ['Area exception cleared', 'إلغاء استثناء نطاق الخدمة'],
  SERVICE_AREA_EXPANSION_OVERRIDE_SET: ['Area exception set', 'تعيين استثناء نطاق الخدمة'],
  SERVICE_AREA_EXPANSION_TIER_CHANGED: ['Area tier changed', 'تغيير مستوى نطاق الخدمة'],
  SERVICE_AREA_POLICY_PUBLISHED: ['Area policy published', 'نشر سياسة نطاق الخدمة'],
  SERVICE_AREA_POLICY_RETIRED: ['Area policy retired', 'إنهاء سياسة نطاق الخدمة'],
  SESSION_REVOKED: ['Session revoked', 'سحب الجلسة'],
  STAFF_WORK_ACCESS: ['Staff workspace viewed', 'فتح مساحة عمل الموظف'],
  STAFF_WORK_ACTION: ['Staff action', 'إجراء موظف'],
  STAFF_WORK_DENIED: ['Staff access denied', 'رفض وصول موظف'],
  STAFF_REQUEST: ['Staff requests', 'طلبات الموظفين'],
  SUPPORT_ESCALATED: ['Ticket escalated', 'تصعيد تذكرة'],
  SUPPORT_FEEDBACK_SUBMITTED: ['Support rated', 'تقييم الدعم'],
  SUPPORT_MESSAGE_SENT: ['Support message sent', 'إرسال رسالة دعم'],
  SUPPORT_TICKET_CREATED: ['Support ticket opened', 'فتح تذكرة دعم'],
  USER_REGISTERED: ['Account registered', 'تسجيل حساب جديد'],
  VERIFICATION_CASE_CREATED: ['Identity case created', 'إنشاء ملف تحقق'],
  VERIFICATION_CASE_RESUMED: ['Identity case resumed', 'استئناف ملف تحقق'],
  VERIFICATION_EVIDENCE_ATTACHED: ['Document attached', 'إرفاق وثيقة'],
  VERIFICATION_EVIDENCE_PREPARED: ['Document upload prepared', 'تجهيز رفع وثيقة'],
  VERIFICATION_EVIDENCE_REJECTED: ['Document rejected', 'رفض وثيقة'],
  VERIFICATION_EVIDENCE_RETENTION: ['Document retention', 'الاحتفاظ بالوثائق'],
  VERIFICATION_EVIDENCE_SCAN_CLEARED: ['Document scan passed', 'اجتياز فحص الوثيقة'],
  VERIFICATION_EVIDENCE_SCAN_FAILED: ['Document scan failed', 'تعذّر فحص الوثيقة'],
  VERIFICATION_EVIDENCE_SCAN_QUARANTINED: ['Document quarantined', 'عزل الوثيقة بعد الفحص'],
  VERIFICATION_IMAGE_REVIEWED: [
    'Identity image reviewed manually',
    'تأكيد المراجعة اليدوية لصورة الهوية',
  ],
  VERIFICATION_POLICY_PUBLISHED: ['Verification policy published', 'نشر سياسة التحقق'],
  VERIFICATION_POLICY_RETIRED: ['Verification policy retired', 'إنهاء سياسة التحقق'],
};

export const auditActions = [
  ...Object.keys(labels),
  'VERIFICATION_CASE_ASSIGNED',
  'VERIFICATION_CASE_SUBMITTED',
  'VERIFICATION_CASE_REVOKED',
  'VERIFICATION_CASE_REVERIFY_REQUIRED',
  'VERIFICATION_CASE_EXPIRED',
  'VERIFICATION_CASE_APPROVED',
  'VERIFICATION_CASE_REJECTED',
  'VERIFICATION_CASE_ACTION_REQUESTED',
  'VERIFICATION_CASE_SUBMISSION_REQUESTED',
];

export function auditLabel(action: string, isAr: boolean) {
  return (
    labels[action]?.[isAr ? 1 : 0] ??
    (action.startsWith('VERIFICATION_CASE_')
      ? caseAuditLabel(action, isAr ? 'ar' : 'en')
      : undefined)
  );
}

export function staffRequestLabel(
  route: unknown,
  method: unknown,
  isAr: boolean,
  intent?: unknown,
) {
  if (typeof route !== 'string') return auditLabel('STAFF_REQUEST', isAr);
  if (route.startsWith('verification/documents/')) {
    if (intent === 'download')
      return isAr ? 'طلب تنزيل وثيقة الهوية' : 'Identity download requested';
    if (intent === 'preview')
      return isAr ? 'طلب معاينة وثيقة الهوية' : 'Identity preview requested';
    return isAr ? 'طلب فتح وثيقة الهوية' : 'Identity document access requested';
  }
  const area = route.split('/')[1];
  const sections: Record<string, [string, string]> = {
    users: ['Accounts', 'الحسابات'],
    roles: ['Roles', 'الأدوار'],
    providers: ['Providers', 'المهنيون'],
    verification: ['Identity verification', 'توثيق الهوية'],
    disputes: ['Disputes', 'النزاعات'],
    'dispute-workspaces': ['Disputes', 'النزاعات'],
    support: ['Support', 'الدعم'],
    analytics: ['Statistics', 'الإحصائيات'],
    settings: ['Settings', 'الإعدادات'],
    incidents: ['Incidents', 'الأعطال'],
    accounts: ['Technical team', 'الفريق التقني'],
    'annual-plans': ['Subscriptions', 'الاشتراكات'],
    financials: ['Financials', 'العمليات المالية'],
    'audit-logs': ['Audit log', 'سجل التدقيق'],
  };
  const section = sections[area]?.[isAr ? 1 : 0] ?? (isAr ? 'الإدارة' : 'Administration');
  const verb =
    method === 'GET' ? (isAr ? 'طلب عرض' : 'Read request') : isAr ? 'طلب إجراء' : 'Action request';
  return [section, verb].join(' · ');
}

export const categoryLabels: Record<AdminAuditCategory, [string, string]> = {
  SECURITY: ['Security', 'الأمان'],
  FINANCE: ['Finance', 'الماليات'],
  IDENTITY: ['Verification', 'التوثيق'],
  SUPPORT: ['Support & disputes', 'الدعم والنزاعات'],
  ACCESS: ['Data access', 'الوصول للبيانات'],
  ADMINISTRATION: ['Administration', 'الإدارة'],
};

const roleLabels: Record<string, [string, string]> = {
  admin: ['Administrator', 'مدير'],
  customer: ['Customer', 'عميل'],
  provider: ['Provider', 'مهني'],
  technical: ['Technical', 'تقني'],
};

export function currentRoles(roles: string[], ar: boolean) {
  return roles.map((role) => roleLabels[role]?.[ar ? 1 : 0] ?? role).join(' · ');
}

// Always construct paths from allowlisted destination templates. Logs contain
// untrusted values and must never specify their own browser destination.
export function auditLinks({ metadata, action }: AdminAuditLog, ar: boolean) {
  const links: { label: string; to: string }[] = [];
  function add(id: unknown, path: string, label: string) {
    if (typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)) {
      links.push({ label, to: path + encodeURIComponent(id) });
    }
  }
  add(metadata.providerProfileId, '/admin/providers/', ar ? 'ملف المهني' : 'Provider');
  add(
    metadata.supportTicketId ?? metadata.ticketId,
    '/admin/support?ticket=',
    ar ? 'التذكرة' : 'Ticket',
  );
  if (action.startsWith('VERIFICATION_')) {
    add(metadata.caseId, '/admin/identity-cases?case=', ar ? 'قضية الهوية' : 'Identity case');
  }
  if (action.startsWith('MONEY_MANUAL_') && typeof metadata.reason === 'string') {
    add(metadata.paymentIntentId, '/admin/manual-payments/', ar ? 'الدفعة' : 'Payment');
  } else if (action.startsWith('MONEY_MANUAL_') && metadata.paymentIntentId) {
    links.push({ label: ar ? 'الاشتراكات' : 'Subscriptions', to: '/admin/financials' });
  }
  if (action === 'STAFF_REQUEST' && Array.isArray(metadata.targets)) {
    const [target] = metadata.targets;
    const route = String(metadata.route);
    if (route.startsWith('admin/providers/:providerProfileId')) {
      add(target, '/admin/providers/', ar ? 'ملف المهني' : 'Provider');
    } else if (route.startsWith('admin/dispute-workspaces/:id')) {
      add(target, '/admin/disputes/', ar ? 'النزاع' : 'Dispute');
    } else if (route.startsWith('technical/incidents/:id')) {
      add(target, '/admin/technical-errors/', ar ? 'العطل' : 'Incident');
    }
  }
  return links;
}
