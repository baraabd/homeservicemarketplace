import type { StaffWorkItem } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { formatSyp } from '../annual-plans/pricing';
import { localTime, nameByRole } from './staff-copy';

const labels: Record<string, [string, string]> = {
  message: ['الرسالة', 'Message'],
  reply: ['الرد', 'Reply'],
  publicCode: ['الرمز العام', 'Public code'],
  category: ['التصنيف', 'Category'],
  summary: ['الملخص', 'Summary'],
  body: ['النص', 'Body'],
  policyVersion: ['نسخة السياسة', 'Policy version'],
  providerType: ['نوع المهني', 'Provider type'],
  country: ['الدولة', 'Country'],
  scheduledAt: ['الموعد', 'Scheduled'],
  bookings: ['الحجوزات', 'Bookings'],
  requests: ['الطلبات', 'Requests'],
  providers: ['المهنيون', 'Providers'],
  channel: ['القناة', 'Channel'],
  campaign: ['الحملة', 'Campaign'],
  clicks: ['النقرات', 'Clicks'],
  signups: ['التسجيلات', 'Sign-ups'],
  amountSyp: ['المبلغ', 'Amount'],
  method: ['الطريقة', 'Method'],
  roles: ['الأدوار', 'Roles'],
  createdAt: ['تاريخ الإنشاء', 'Created'],
  slug: ['معرّف الرابط', 'Slug'],
  evidenceCount: ['عدد الأدلة', 'Evidence count'],
  reference: ['المرجع', 'Reference'],
  paidAt: ['تاريخ الدفع', 'Paid'],
  link: ['الرابط', 'Link'],
  assigned: ['الإسناد', 'Assigned'],
  transactionRef: ['مرجع التحويل', 'Transaction reference'],
  visits: ['الزيارات', 'Visits'],
  status: ['الحالة', 'Status'],
  source: ['المصدر', 'Source'],
  medium: ['الوسيط', 'Medium'],
  paymentStatus: ['حالة الدفع', 'Payment status'],
  updatedAt: ['آخر تحديث', 'Updated'],
  scope: ['النطاق', 'Scope'],
};
const statuses: Record<string, string> = {
  ACTIVE: 'نشط',
  REVIEW: 'قيد المراجعة',
  INACTIVE: 'غير نشط',
  SUSPENDED: 'موقوف',
  PENDING: 'قيد الانتظار',
  INVITED: 'مدعو',
  EXPIRED: 'منتهٍ',
  DRAFT: 'مسودة',
  SUBMITTED: 'مُرسل',
  IN_REVIEW: 'قيد المراجعة',
  PENDING_REVIEW: 'بانتظار المراجعة',
  OPEN: 'مفتوح',
  CLOSED: 'مغلق',
  IN_PROGRESS: 'قيد التنفيذ',
  ASSIGNED: 'مُسنَد',
  UNASSIGNED: 'دون إسناد',
  RESOLVED: 'تم الحل',
  PAID: 'مدفوع',
  SETTLED: 'مسدّد',
  CONFIRMED: 'مؤكد',
  APPROVED: 'معتمد',
  COMPLETED: 'مكتمل',
  PUBLISHED: 'منشور',
  REJECTED: 'مرفوض',
  RETURNED: 'مُعاد للتصحيح',
  YES: 'نعم',
  NO: 'لا',
};
function statusText(value: string, ar: boolean) {
  if (ar) return statuses[value.toUpperCase()] ?? value;
  return /^[A-Z_]+$/.test(value) ? value.replace(/_/g, ' ').toLowerCase() : value;
}
export function WorkState({ value }: { value: string }) {
  const ar = useLang().lang === 'ar';
  return value ? (
    <span className="st-pill" dir="auto">
      {statusText(value, ar)}
    </span>
  ) : null;
}
function display(label: string, value: string, ar: boolean) {
  if (label === 'amountSyp')
    return /^\d+$/u.test(value) ? formatSyp(Number(value), ar ? 'ar' : 'en') : '—';
  if (label === 'roles')
    return value
      .split(',')
      .map((r) => nameByRole[r.trim() as keyof typeof nameByRole]?.[ar ? 0 : 1] ?? r)
      .join(ar ? '، ' : ', ');
  if (label.endsWith('At') && value && Number.isFinite(Date.parse(value)))
    return localTime(value, ar);
  if (label === 'status' || label === 'paymentStatus') return statusText(value, ar);
  return value;
}
export function WorkFields({ fields }: { fields: StaffWorkItem['fields'] }) {
  const ar = useLang().lang === 'ar';
  return (
    <dl className="st-facts">
      {fields.map(({ label, value }, index) => (
        <div key={index}>
          <dt>{labels[label]?.[ar ? 0 : 1] ?? label}</dt>
          <dd dir="auto">{display(label, value, ar)}</dd>
        </div>
      ))}
    </dl>
  );
}
