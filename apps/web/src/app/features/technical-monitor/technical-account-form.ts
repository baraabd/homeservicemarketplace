import type { TechnicalAccountCreateRequest } from '@homeservicemarketplace/contracts';
import { extractAuthError } from '../../../lib/auth-errors';

export interface CreationIssue {
  field?: keyof TechnicalAccountCreateRequest;
  message: string;
}

export function accountCreationIssue(error: unknown, ar: boolean): CreationIssue {
  const { code, status } = extractAuthError(error);
  if (code === 'TECHNICAL_ROLE_UNAVAILABLE')
    return {
      message: ar
        ? 'تعذر استخدام الدور التقني. اطلب من مسؤول النظام مراجعة تعريف الدور وصلاحياته قبل إعادة المحاولة.'
        : 'Technical access is unavailable. Ask the system operator to review the role and its permissions before retrying.',
    };
  if (status === 409)
    return {
      field: 'email',
      message: ar
        ? 'هذا البريد مرتبط بحساب موجود. استخدم بريدًا مخصصًا للفريق التقني.'
        : 'This email belongs to an existing account. Use a dedicated team email.',
    };
  if (status === 400)
    return {
      message: ar
        ? 'تحقق من الاسم والبريد الإلكتروني وكلمة المرور (من 12 إلى 128 حرفًا).'
        : 'Check both names, the email address and the password (12–128 characters).',
    };
  if (status === 403)
    return {
      message: ar
        ? 'ليس لديك صلاحية إنشاء حساب تقني.'
        : 'You do not have permission to create technical accounts.',
    };
  if (status === 429)
    return {
      message: ar
        ? 'بلغت الحد الأقصى لمحاولات الإنشاء. انتظر قبل إعادة المحاولة.'
        : 'The creation limit has been reached. Wait before trying again.',
    };
  return {
    message: ar
      ? 'تعذّر تأكيد إنشاء الحساب. حدّث قائمة الفريق قبل المحاولة مجددًا.'
      : 'Could not confirm account creation. Refresh the team list before trying again.',
  };
}

export function validateTechnicalAccount(
  input: TechnicalAccountCreateRequest,
  ar: boolean,
): CreationIssue | null {
  for (const field of ['firstName', 'lastName'] as const) {
    if (!input[field] || input[field].length > 80)
      return {
        field,
        message: ar
          ? 'أدخل اسمًا من حرف واحد إلى 80 حرفًا.'
          : 'Enter a name between 1 and 80 characters.',
      };
  }
  // Browser email controls also accept local names such as staff@localhost.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/u.test(input.email) || input.email.length > 254)
    return {
      field: 'email',
      message: ar ? 'أدخل بريدًا إلكترونيًا صالحًا.' : 'Enter a valid email address.',
    };
  if (!validTechnicalPassword(input.password))
    return { field: 'password', message: passwordRequirement(ar) };
  return null;
}

export function validTechnicalPassword(value: string) {
  // class-validator counts code points, unlike a password input's UTF-16 minlength.
  const length = Array.from(value).length;
  return length >= 12 && length <= 128 && /\S/u.test(value);
}

export function passwordRequirement(ar: boolean) {
  return ar
    ? 'أدخل كلمة مرور من 12 إلى 128 حرفًا تتضمن حرفًا واحدًا على الأقل غير المسافة.'
    : 'Enter 12–128 characters, including at least one non-space character.';
}
