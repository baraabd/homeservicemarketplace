import type {
  StaffArea,
  StaffRole,
  StaffMember,
  StaffChangeInput,
  StaffAction,
} from '@homeservicemarketplace/contracts';
import { extractAuthError } from '../../../lib/auth-error-code';

type Copy = [string, string];
export const nameByRole: Record<StaffRole, Copy> = {
  support_agent: ['موظف الدعم', 'Support agent'],
  content_manager: ['مدير المحتوى', 'Content manager'],
  provider_verifier: ['مسؤول التوثيق', 'Provider verifier'],
  operations_manager: ['مدير العمليات', 'Operations manager'],
  data_analyst: ['محلل البيانات', 'Data analyst'],
  internal_auditor: ['مدقق داخلي', 'Internal auditor'],
  accountant: ['محاسب', 'Accountant'],
  finance_manager: ['مدير مالي', 'Finance manager'],
  marketing_manager: ['مدير التسويق', 'Marketing manager'],
  security_officer: ['مسؤول الأمن', 'Security officer'],
  admin_assistant: ['مساعد إداري', 'Administrative assistant'],
  hr_manager: ['مدير الموارد البشرية', 'HR manager'],
  dispute_reader: ['قارئ النزاعات', 'Dispute reader'],
  dispute_reviewer: ['مراجع النزاعات', 'Dispute reviewer'],
  dispute_appeals: ['مراجع الاعتراضات', 'Appeal reviewer'],
  dispute_evidence: ['مُطّلع على أدلة النزاعات', 'Dispute evidence viewer'],
};
export const nameByArea: Record<StaffArea, Copy> = {
  support: ['التذاكر المسندة', 'Assigned tickets'],
  content: ['المحتوى', 'Editorial'],
  verification: ['مراجعة التوثيق', 'Verification'],
  operations: ['العمليات', 'Operations'],
  analytics: ['المؤشرات', 'Metrics'],
  audit: ['التدقيق', 'Audit'],
  finance: ['التسويات', 'Settlements'],
  campaigns: ['الحملات', 'Campaigns'],
  security: ['الأمن', 'Security'],
  catalog: ['الخدمات', 'Services'],
  roster: ['دليل الموظفين', 'Staff directory'],
  disputes: ['النزاعات', 'Disputes'],
};
export const nameByStatus: Record<StaffMember['status'], Copy> = {
  ACTIVE: ['نشط', 'Active'],
  INVITED: ['بانتظار القبول', 'Invited'],
  SUSPENDED: ['موقوف', 'Suspended'],
  EXPIRED: ['منتهي الصلاحية', 'Expired'],
};
export const nameByAction: Record<StaffChangeInput['action'] | 'invite', Copy> = {
  invite: ['دعوة موظف', 'Invite employee'],
  add_phone: ['إضافة رقم الموبايل', 'Add mobile number'],
  roles: ['تعديل الصلاحيات', 'Change access'],
  suspend: ['إيقاف الحساب', 'Suspend account'],
  restore: ['إعادة التفعيل', 'Restore access'],
  revoke_sessions: ['إنهاء الجلسات', 'Revoke sessions'],
  renew_invite: ['تجديد الدعوة', 'Renew invitation'],
};
export function decisionNotice(action: keyof typeof nameByAction, ar: boolean) {
  if (action === 'add_phone')
    return ar
      ? 'تحقّق من الرقم قبل الحفظ. لا يمكن استبداله من هنا. ستنتهي جلسات الموظف وتُلغى رموز التحقق الحالية.'
      : 'Check the number before saving. It cannot be replaced here. Current sessions and verification codes will be revoked.';
  if (action === 'invite' || action === 'renew_invite')
    return ar
      ? 'شارك رابط بوابة الموظفين مع الموظف بعد التأكيد. تنتهي الدعوة بعد ٧٢ ساعة أو مع انتهاء الوصول، أيهما أقرب.'
      : 'Share the staff portal link after confirmation. The invitation expires in 72 hours or at the access end date, whichever comes first.';
  if (action === 'restore')
    return ar
      ? 'يجب تسجيل الدخول مجددًا برمز تحقق.'
      : 'A new sign-in using a verification code is required.';
  return ar
    ? 'سيُسجّل القرار وتُنهي المنصة جلسات الموظف الحالية.'
    : 'The decision is logged and this employee’s active sessions will end.';
}
export const workAction: Record<StaffAction, Copy> = {
  reply: ['رد على التذكرة', 'Reply to ticket'],
  ticket_context: ['طلب اطّلاع مؤقت', 'Request temporary access'],
  save_draft: ['حفظ المسودة', 'Save draft'],
  submit_draft: ['إرسال للمراجعة', 'Submit for review'],
  request_correction: ['طلب تصحيح', 'Request correction'],
  settle: ['تسجيل التسوية', 'Record settlement'],
  approve: ['اعتماد التسوية', 'Approve settlement'],
  create_link: ['إنشاء رابط', 'Create link'],
  close: ['إغلاق التذكرة', 'Close ticket'],
  escalate: ['دعوة صاحب التذكرة لفتح نزاع', 'Invite requester to open a dispute'],
  flag_event: ['طلب مراجعة المدير الرئيسي', 'Request owner review'],
  claim: ['استلام التذكرة', 'Claim ticket'],
  release: ['إعادة التذكرة للطابور', 'Release ticket'],
  availability: ['استقبال التذاكر', 'Ticket availability'],
  inspect: ['عرض الإيصال', 'View receipt'],
};
const permissionLabels: Record<string, Copy> = {
  'support:read': ['قراءة التذاكر المسندة', 'Read assigned tickets'],
  'support:respond': ['الرد على التذاكر', 'Reply to tickets'],
  'staff:ticket:context': ['ملخص مرتبط بتذكرة بإذن مؤقت', 'Temporary access to a ticket summary'],
  'editorial:read': ['قراءة المحتوى', 'Read articles'],
  'editorial:write': ['تحرير المسودات', 'Edit drafts'],
  'editorial:submit': ['إرسال المسودات للمراجعة', 'Submit drafts for review'],
  'staff:verification:queue': ['قراءة ملفات التوثيق المتاحة', 'Read eligible verification cases'],
  'staff:verification:review': ['مراجعة حالة التوثيق', 'Review verification cases'],
  'staff:bookings:read': ['قراءة ملخصات الحجوزات', 'Read booking summaries'],
  'staff:metrics:read': ['قراءة المؤشرات المجمّعة', 'Read aggregate metrics'],
  'staff:audit:read': ['قراءة سجل التدقيق المنقّح', 'Read redacted audit events'],
  'staff:finance:read': ['قراءة السجلات المالية', 'Read financial records'],
  'staff:finance:settle': ['تسجيل التسوية', 'Record settlement'],
  'staff:finance:inspect': ['معاينة الإيصال', 'Inspect receipt'],
  'staff:finance:approve': ['المراجعة المستقلة للتسوية', 'Independently review settlement'],
  'staff:campaigns:read': ['الاطّلاع على الحملات', 'View campaigns'],
  'staff:campaigns:write': ['إدارة روابط الحملات', 'Manage campaign links'],
  'staff:security:flag': ['طلب مراجعة حدث أمني', 'Request security review'],
  'staff:security:read': ['قراءة أحداث الأمن المنقّحة', 'Read redacted security events'],
  'staff:catalog:read': ['قراءة دليل الخدمات', 'Read service catalogue'],
  'staff:roster:read': ['قراءة دليل الموظفين المحدود', 'Read the limited staff roster'],
  'dispute:read:any': ['قراءة قضايا النزاع', 'Read disputes'],
  'dispute:assign': ['إسناد القضايا', 'Assign cases'],
  'dispute:request': ['طلب معلومات', 'Request information'],
  'dispute:propose': ['اقتراح حل', 'Propose a resolution'],
  'dispute:decide': ['البت في النزاع', 'Decide disputes'],
  'dispute:close': ['إغلاق القضية', 'Close cases'],
  'dispute:appeal:decide': ['البت في الاعتراضات', 'Decide appeals'],
  'dispute:evidence:view': ['قراءة الأدلة المقيدة', 'Read restricted evidence'],
};
export const permissionName = (key: string, ar: boolean) =>
  permissionLabels[key]?.[ar ? 0 : 1] ?? key;
export function staffError(error: unknown, ar: boolean) {
  const { status } = extractAuthError(error);
  if (status === 401 || status === 403)
    return ar
      ? 'تعذّر تأكيد صلاحيتك. سجّل الدخول مجددًا أو راجع المسؤول الرئيسي.'
      : 'Access could not be confirmed. Sign in again or contact the primary administrator.';
  if (status === 400 || status === 422)
    return ar
      ? 'راجع الحقول والسبب. لا تُدرج بيانات اتصال أو رموز تحقق في السبب.'
      : 'Review the fields and reason. Keep contact details and codes out of the reason.';
  if (status === 409) {
    const { code } = extractAuthError(error);
    if (code === 'STAFF_ROLE_UNAVAILABLE')
      return ar
        ? 'أحد الأدوار المحددة غير متاح حاليًا. عدّل الأدوار أو راجع إعدادات الصلاحيات.'
        : 'A selected role is unavailable. Edit the roles or check the permission settings.';
    if (code === 'ACCOUNT_ALREADY_EXISTS')
      return ar
        ? 'بيانات الاتصال مرتبطة بحساب قائم. عدّل الدعوة واستخدم بيانات مستقلة للموظف.'
        : 'The contact details are already in use. Edit the invitation and use separate work details.';
  }
  if (status === 409 || status === 404)
    return ar
      ? 'تغيّرت البيانات أو تعارضت مع سجل قائم. أغلق النافذة وحدّث القائمة قبل المحاولة مجددًا.'
      : 'The record changed or conflicts with an existing entry. Close this panel and refresh before retrying.';
  if (status === 429)
    return ar ? 'انتظر قليلًا قبل إعادة المحاولة.' : 'Please wait before retrying.';
  return ar
    ? 'تعذّر تأكيد النتيجة. تحقّق من الاتصال وحدّث القائمة.'
    : 'The result could not be confirmed. Check your connection and refresh.';
}
export function localTime(value: string | null, ar: boolean) {
  if (!value) return ar ? 'دون تاريخ انتهاء' : 'No expiry';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value))
    return new Intl.DateTimeFormat(ar ? 'ar-SY' : 'en-GB', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(value));
  return new Intl.DateTimeFormat(ar ? 'ar-SY' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}
