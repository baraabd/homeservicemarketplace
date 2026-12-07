import type { SupportTicketStatus } from '@homeservicemarketplace/contracts';

export function formatSupportTime(value: string, lang: 'ar' | 'en'): string {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function supportStatusLabel(status: SupportTicketStatus, ar: boolean): string {
  return {
    OPEN: ar ? 'في انتظار الاستلام' : 'Waiting for an agent',
    IN_PROGRESS: ar ? 'قيد المعالجة' : 'In progress',
    PENDING: ar ? 'معلّقة' : 'Pending',
    CLOSED: ar ? 'تم الحل والإغلاق' : 'Resolved and closed',
  }[status];
}
