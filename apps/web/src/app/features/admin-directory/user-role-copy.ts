import type { AdminRoleChange } from '@homeservicemarketplace/contracts';
import { extractAuthError } from '../../../lib/auth-errors';

const ROLE_LABELS: Record<string, { en: string; ar: string }> = {
  admin: { en: 'Administrator', ar: 'مسؤول إدارة' },
  provider: { en: 'Provider', ar: 'مهني' },
  customer: { en: 'Customer', ar: 'عميل' },
  seeker: { en: 'Customer', ar: 'عميل' },
  technical: { en: 'Technical', ar: 'تقني' },
};

export function roleLabel(value: string, isAr: boolean): string {
  return ROLE_LABELS[value.toLowerCase()]?.[isAr ? 'ar' : 'en'] ?? value;
}

export function changeLabel({ role, action }: AdminRoleChange, isAr: boolean) {
  const name = roleLabel(role, isAr);
  if (action === 'grant') return isAr ? `إضافة دور ${name}` : `Add ${name} role`;
  return isAr ? `إزالة دور ${name}` : `Remove ${name} role`;
}

export function changeImpact({ role, action }: AdminRoleChange, isAr: boolean) {
  const grant = action === 'grant';
  switch (role) {
    case 'admin':
      return grant
        ? isAr
          ? 'تمنح الموافقة صلاحيات الإدارة، بما فيها إدارة حسابات المستخدمين.'
          : 'Approval grants administrator access, including management of user accounts.'
        : isAr
          ? 'سيفقد المستخدم الوصول إلى لوحة الإدارة.'
          : 'The user will lose access to the administrator dashboard.';
    case 'technical':
      return grant
        ? isAr
          ? 'سيتمكن المسؤول من متابعة الأعطال ومعالجتها بحسابه الحالي دون كلمة مرور جديدة.'
          : 'This administrator can manage incidents using their existing sign-in.'
        : isAr
          ? 'سيفقد المسؤول الوصول إلى مراقبة الأعطال ويحتفظ بصلاحيات الإدارة.'
          : 'The administrator will lose incident access and keep their administrator role.';
    case 'provider':
      return grant
        ? isAr
          ? 'سيُنشأ ملف مهني كمسودة عند الحاجة. يبقى اعتماد الملف منفصلًا.'
          : 'A draft provider profile is created if needed. Profile approval stays separate.'
        : isAr
          ? 'ستتم إزالة الدور مع الاحتفاظ بملف المهني.'
          : 'The provider profile is kept when the role is removed.';
    case 'customer':
      return grant
        ? isAr
          ? 'سيتمكن المستخدم من إنشاء طلبات خدمة جديدة وإعادة فتح طلباته المؤهلة.'
          : 'The user will be able to create service requests and reopen eligible requests.'
        : isAr
          ? 'لن يتمكن المستخدم من إنشاء طلبات خدمة جديدة أو إعادة فتح طلباته. ستبقى طلباته الحالية محفوظة.'
          : 'The user will no longer be able to create or reopen service requests. Existing orders will be kept.';
  }
}

export function roleError(error: unknown, isAr: boolean) {
  const { status, code } = extractAuthError(error);
  if (code === 'TECHNICAL_ROLE_UNAVAILABLE')
    return isAr
      ? 'تعذّر استخدام الدور التقني. اطلب من مسؤول النظام مراجعة تعريف الدور وصلاحياته.'
      : 'The technical role is unavailable. Ask a system administrator to check its configuration and permissions.';
  switch (status) {
    case 401:
      return isAr ? 'انتهت الجلسة. سجّل الدخول مجددًا.' : 'Your session expired. Sign in again.';
    case 403:
      return isAr
        ? 'لم تعد لديك صلاحية إجراء هذا التعديل.'
        : 'You no longer have permission to make this change.';
    case 409:
      return isAr
        ? 'تعذّر تطبيق التغيير. راجع الأدوار الحالية وشروط الحساب قبل إعادة المحاولة.'
        : 'The change conflicted with the current account. Review the latest roles before trying again.';
    default:
      return isAr
        ? 'تعذّر تأكيد التغيير. تحقّق من الأدوار الحالية قبل إعادة المحاولة.'
        : 'Could not confirm the change. Check the current roles before trying again.';
  }
}
