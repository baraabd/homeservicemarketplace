import { todayInZone } from '@homeservicemarketplace/contracts';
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
  STAFF_REQUEST: ['Staff requests', 'طلبات الموظفين'],
  LOGIN_SUCCESS: ['Signed in', 'تسجيل الدخول'],
  LOGOUT: ['Signed out', 'تسجيل الخروج'],
  ROLE_ASSIGNED: ['Role assigned', 'منح دور'],
  ROLE_REVOKED: ['Role removed', 'إزالة دور'],
  ADMIN_USER_SUSPENDED: ['User suspended', 'إيقاف حساب'],
  ADMIN_USER_RESTORED: ['User restored', 'إعادة تفعيل حساب'],
  ADMIN_PROVIDER_APPROVED: ['Provider approved', 'قبول مهني'],
  ADMIN_PROVIDER_REJECTED: ['Provider rejected', 'رفض مهني'],
  ADMIN_PROVIDER_SUSPENDED: ['Provider suspended', 'إيقاف مهني'],
  ADMIN_PROVIDER_NOTES_UPDATED: ['Provider notes', 'تحديث ملاحظات المهني'],
  ADMIN_PORTFOLIO_APPROVED: ['Work approved', 'قبول عمل في المعرض'],
  ADMIN_PORTFOLIO_REJECTED: ['Work rejected', 'رفض عمل في المعرض'],
  ADMIN_SUPPORT_ASSIGNED: ['Ticket assigned', 'إسناد تذكرة'],
  ADMIN_SUPPORT_RELEASED: ['Ticket released', 'إعادة تذكرة إلى الطابور'],
  ADMIN_SUPPORT_REPLIED: ['Support response', 'الرد على تذكرة'],
  ADMIN_SUPPORT_PENDING: ['Ticket put on hold', 'تعليق تذكرة'],
  ADMIN_SUPPORT_RESUMED: ['Ticket resumed', 'استئناف تذكرة'],
  ADMIN_SUPPORT_CLOSED: ['Ticket closed', 'إغلاق تذكرة'],
  ADMIN_SUPPORT_REOPENED: ['Ticket reopened', 'إعادة فتح تذكرة'],
  ADMIN_SUPPORT_AVAILABILITY_CHANGED: ['Availability changed', 'تغيير حالة التوفر'],
  ADMIN_DISPUTE_OPENED: ['Dispute opened', 'فتح نزاع'],
  ADMIN_DISPUTE_RESOLVED: ['Dispute resolved', 'حل نزاع'],
  ADMIN_DISPUTE_UPDATED: ['Dispute updated', 'تحديث نزاع'],
  ADMIN_SETTING_UPDATED: ['Setting changed', 'تغيير إعداد'],
};

export const auditActions = [
  ...Object.keys(labels),
  'VERIFICATION_CASE_APPROVED',
  'VERIFICATION_CASE_REJECTED',
  'VERIFICATION_CASE_ACTION_REQUESTED',
  'VERIFICATION_CASE_SUBMISSION_REQUESTED',
];

export function auditLabel(action: string, isAr: boolean) {
  if (action.startsWith('VERIFICATION_CASE_')) return caseAuditLabel(action, isAr ? 'ar' : 'en');
  return labels[action]?.[isAr ? 1 : 0];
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
