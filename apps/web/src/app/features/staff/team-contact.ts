import type { MeResponse, StaffDirectory } from '@homeservicemarketplace/contracts';
import { isStaffPhoneNumber } from '../../../../../../packages/contracts/src/staff';
import { toE164Phone } from '../../../lib/phone-identity';

interface ContactDraft {
  address: string;
  mobile: string;
  requirePhone: boolean;
  rejectedEmail?: string;
  rejectedPhone?: string;
}

/** Catch contacts already visible to the owner. The API checks every account at commit. */
export function checkTeamContacts(
  owner: MeResponse | null,
  directory: StaffDirectory,
  { address, mobile, requirePhone, rejectedEmail, rejectedPhone }: ContactDraft,
  ar: boolean,
) {
  const email = address.trim().toLowerCase();
  const phoneNumber = toE164Phone('SY', mobile);
  const ownEmail = email && email === owner?.email?.trim().toLowerCase();
  const ownPhone = phoneNumber && phoneNumber === owner?.phoneNumber;
  const takenEmail =
    email &&
    (email === rejectedEmail || directory.members.some((m) => m.email.toLowerCase() === email));
  const takenPhone =
    phoneNumber &&
    (phoneNumber === rejectedPhone || directory.members.some((m) => m.phoneNumber === phoneNumber));

  let emailError: string | undefined;
  if (ownEmail)
    emailError = ar
      ? 'هذا بريد حسابك الرئيسي. أدخل بريد عمل مستقلًا للموظف.'
      : 'This is your primary administrator email. Enter a separate work email for the employee.';
  else if (takenEmail)
    emailError = ar
      ? 'هذا البريد مسجّل بالفعل. استخدم بريدًا آخر أو راجع الموظف في القائمة.'
      : 'This email is already in use. Enter a different email or check the employee directory.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))
    emailError = ar ? 'أدخل بريد عمل صحيحًا.' : 'Enter a valid work email.';

  let phoneError: string | undefined;
  if (ownPhone)
    phoneError = ar
      ? 'هذا رقم حسابك الرئيسي. أدخل رقمًا مستقلًا للموظف.'
      : 'This is your primary administrator number. Enter the employee’s own number.';
  else if (takenPhone)
    phoneError = ar
      ? 'هذا الرقم مسجّل بالفعل. استخدم رقمًا آخر خاصًا بالموظف.'
      : 'This number is already in use. Enter a different number for the employee.';
  else if ((requirePhone || mobile.trim()) && !isStaffPhoneNumber(phoneNumber))
    phoneError = ar
      ? 'أدخل رقم واتساب صحيحًا للموظف.'
      : 'Enter a valid WhatsApp number for the employee.';

  return {
    email,
    phoneNumber,
    emailError,
    phoneError,
    emailConflict: !!(ownEmail || takenEmail),
    phoneConflict: !!(ownPhone || takenPhone),
  };
}
