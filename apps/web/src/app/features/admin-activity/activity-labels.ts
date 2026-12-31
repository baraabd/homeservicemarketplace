import { statusLabel, type ReviewLanguage } from '../admin-provider-review/copy';
import type { ActivityArea } from './navigation';

type Bilingual = { ar: string; en: string };
export const areaLabel: Record<ActivityArea, Bilingual> = {
  users: { ar: 'المستخدمون', en: 'Users' },
  requests: { ar: 'الطلبات المنشورة', en: 'Published requests' },
  drafts: { ar: 'غير المنشورة', en: 'Drafts' },
  bids: { ar: 'العروض', en: 'Bids' },
  chats: { ar: 'المحادثات', en: 'Conversations' },
  cases: { ar: 'النزاعات', en: 'Disputes' },
  analytics: { ar: 'تحليل النشاط', en: 'Analytics' },
  audit: { ar: 'سجل الاطلاع', en: 'Access log' },
};

const labels: Record<string, Bilingual> = {
  REQUEST_CREATED: { ar: 'نشر الطلب', en: 'Request published' },
  REQUEST_UPDATED: { ar: 'تعديل الطلب', en: 'Request updated' },
  REQUEST_CANCELLED: { ar: 'إلغاء الطلب', en: 'Request cancelled' },
  REQUEST_REOPENED: { ar: 'إعادة فتح الطلب', en: 'Request reopened' },
  OPEN_FOR_BIDS: { ar: 'يستقبل العروض', en: 'Open for bids' },
  BID_ACCEPTED: { ar: 'قُبل عرض', en: 'Bid accepted' },
  BOOKED: { ar: 'محجوز', en: 'Booked' },
  SCHEDULED: { ar: 'موعد محدّد', en: 'Scheduled' },
  IN_PROGRESS: { ar: 'قيد التنفيذ', en: 'In progress' },
  COMPLETED: { ar: 'مكتمل', en: 'Completed' },
  CANCELLED: { ar: 'ملغى', en: 'Cancelled' },
  WITHDRAWN: { ar: 'مسحوب', en: 'Withdrawn' },
  PENDING: { ar: 'قيد الانتظار', en: 'Pending' },
  REVIEWED: { ar: 'بانتظار النشر', en: 'Awaiting publication' },
  HOURLY: { ar: 'بالساعة', en: 'Hourly' },
  FIXED: { ar: 'سعر ثابت', en: 'Fixed price' },
  INQUIRY: { ar: 'استفسار دون عرض', en: 'Inquiry without a bid' },
  BID: { ar: 'عرض مقدّم', en: 'Bid submitted' },
  OPEN: { ar: 'مفتوح', en: 'Open' },
  RESOLVED: { ar: 'محسوم', en: 'Resolved' },
  RESOLVED_REFUND: { ar: 'استرداد كامل', en: 'Refunded' },
  RESOLVED_PARTIAL: { ar: 'استرداد جزئي', en: 'Partial refund' },
  RESOLVED_DENIED: { ar: 'رُفض الاسترداد', en: 'Refund declined' },
  URGENT: { ar: 'عاجلة', en: 'Urgent' },
  HIGH: { ar: 'عالية', en: 'High' },
  MEDIUM: { ar: 'متوسطة', en: 'Medium' },
  LOW: { ar: 'منخفضة', en: 'Low' },
};
export function activityLabel(value: string, lang: ReviewLanguage) {
  return labels[value]?.[lang] ?? statusLabel(value, lang);
}
