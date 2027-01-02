import { extractAuthError } from '../../../lib/auth-error-code';
import { ApprovalCancelled } from '../../../lib/owner-approval';

export const unsupported = (ar: boolean) =>
  ar
    ? 'افتح الموقع عبر اتصال آمن في متصفح يدعم مفاتيح المرور.'
    : 'Open the secure site in a browser that supports passkeys.';

export const reauthenticate = (ar: boolean) =>
  ar
    ? 'لتسجيل أول مفتاح، سجّل الخروج وادخل برمز تحقق جديد ثم عُد إلى هنا خلال عشر دقائق.'
    : 'To create your first passkey, sign out, sign in with a new code and return here within ten minutes.';

export function passkeyError(error: unknown, ar: boolean) {
  const { code, status } = extractAuthError(error);
  if (status === 401)
    return ar ? 'انتهت الجلسة. سجّل الدخول مجددًا.' : 'Your session expired. Sign in again.';
  if (code === 'OWNER_PASSKEY_REAUTH_REQUIRED') return reauthenticate(ar);
  if (code === 'OWNER_PASSKEY_LIMIT')
    return ar ? 'بلغت الحد الأقصى وهو خمسة مفاتيح.' : 'You already have five passkeys.';
  if (code === 'OWNER_PASSKEY_LAST')
    return ar
      ? 'أضف مفتاحًا آخر قبل إزالة هذا المفتاح.'
      : 'Add another passkey before removing this one.';
  if (code === 'OWNER_PASSKEY_INVALID' || status === 409)
    return ar
      ? 'انتهت صلاحية الطلب أو تعذّر التحقق من المفتاح. ابدأ الإجراء من جديد.'
      : 'The request expired or the key could not be verified. Start the action again.';
  if (status === 429) return ar ? 'انتظر قليلًا ثم حاول مجددًا.' : 'Wait a moment and try again.';
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'TimeoutError')
    return ar
      ? 'انتهت مهلة التأكيد. أعد المحاولة لفتح نافذة أمان جديدة.'
      : 'The confirmation expired. Try again to open a new security prompt.';
  if (name === 'NotAllowedError')
    return ar
      ? 'لم يكتمل التأكيد على جهازك. ربما أُغلقت النافذة أو انتهت المهلة. أعد المحاولة واختر وسيلة تحقق متاحة.'
      : 'Your device did not confirm. The prompt may have closed or timed out. Try again and choose an available verification method.';
  if (name === 'SecurityError')
    return ar
      ? 'تعذّر فتح نافذة الأمان. افتح الموقع مباشرة في متصفح آمن ثم أعد المحاولة.'
      : 'Could not open the security prompt. Open the secure site directly in your browser and try again.';
  if (name === 'NotSupportedError' || name === 'ConstraintError')
    return ar
      ? 'تعذّر استخدام وسيلة التحقق هذه. تأكد من إعداد قفل الجهاز أو اختر جهازًا آخر يدعم مفاتيح المرور.'
      : 'This method is unavailable. Check your screen lock or use another device that supports passkeys.';
  if (error instanceof ApprovalCancelled || name === 'AbortError') {
    return ar
      ? 'لم يكتمل التحقق. لم يُنفّذ الطلب.'
      : 'Verification stopped. Your request was not submitted.';
  }
  if (name === 'InvalidStateError')
    return ar
      ? 'هذا المفتاح مسجّل بالفعل. اختر مفتاحًا آخر.'
      : 'This key is already registered. Choose another key.';
  return ar
    ? 'تعذّر تأكيد النتيجة. حدّث القائمة قبل إعادة المحاولة.'
    : 'Could not confirm the result. Refresh the list before trying again.';
}

// Never display an API error message, request body, URL parameters or IDs.
const decisions: Array<[RegExp, string, string]> = [
  [/\/passkeys\/register\//, 'إضافة مفتاح مرور آخر', 'Add another passkey'],
  [/\/passkeys\/.+\/remove$/, 'إزالة مفتاح مرور', 'Remove a passkey'],
  [/\/team\/invite$/, 'دعوة موظف', 'Invite an employee'],
  [/\/team\//, 'تغيير وصول موظف', 'Change an employee’s access'],
  [/\/roles$/, 'تعديل أدوار الحساب', 'Change account roles'],
  [/\/users\//, 'تحديث حساب مستخدم', 'Update a user account'],
  [/\/access-requests\//, 'مراجعة طلب إدارة', 'Review administrator access'],
  [/\/technical\/accounts/, 'تغيير صلاحية الفريق التقني', 'Change technical team access'],
  [/\/auth\/email\//, 'تغيير البريد الإلكتروني', 'Change your email'],
  [/\/auth\/phone\//, 'تغيير رقم الهاتف', 'Change your phone number'],
  [/\/(money|payments|manual-payments|annual-plans|shamcash)\//, 'قرار مالي', 'Financial decision'],
  [/\/(disputes|dispute-workspaces)\//, 'اتخاذ قرار في نزاع', 'Decide a dispute'],
  [/\/technical\/incidents\//, 'تحديث تذكرة تقنية', 'Update an incident'],
  [/\/activity\/access\/chats\//, 'طلب فتح محادثة خاصة', 'Request access to a private chat'],
  [/\/activity\/access\/drafts\//, 'طلب فتح مسودة خاصة', 'Request access to a private draft'],
  [/\/support\//, 'تحديث تذكرة دعم', 'Update a support ticket'],
  [/\/programs/, 'تغيير برامج المكافآت', 'Update rewards programs'],
  [/\/editorial/, 'تحديث محتوى المنصة', 'Update platform content'],
  [
    /\/(providers|identity-cases|verification\/cases)\//,
    'مراجعة حساب مهني',
    'Review a professional account',
  ],
  [
    /\/(settings|realtime|verification-policies)/,
    'تعديل إعدادات المنصة',
    'Change platform settings',
  ],
];

export function decisionTitle(action: string, ar: boolean) {
  return (
    decisions.find(([pattern]) => pattern.test(action))?.[ar ? 1 : 2] ??
    (ar ? 'اعتماد التغيير الحالي' : 'Approve this change')
  );
}
