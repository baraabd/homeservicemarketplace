import type { ActivityQuery, ActivitySection } from '@homeservicemarketplace/contracts';
import type { ReviewLanguage } from '../admin-provider-review/copy';
import type { ActivityArea } from './navigation';

type ActivityFilter = NonNullable<ActivityQuery['activity']>;
type Sort = NonNullable<ActivityQuery['sort']>;

const statuses = {
  users: ['ACTIVE', 'SUSPENDED', 'LOCKED', 'PENDING_VERIFICATION'],
  requests: ['OPEN_FOR_BIDS', 'BID_ACCEPTED', 'BOOKED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  drafts: ['DRAFT', 'REVIEWED'],
  bids: ['PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'],
  cases: [
    'OPEN',
    'IN_REVIEW',
    'RESOLVED',
    'RESOLVED_REFUND',
    'RESOLVED_PARTIAL',
    'RESOLVED_DENIED',
    'CANCELLED',
  ],
  chats: ['INQUIRY', 'BID', 'ACCEPTED'],
} satisfies Record<ActivitySection, string[]>;

export function statusOptions(section: ActivitySection) {
  return statuses[section];
}

export function activityOptions(
  section: ActivitySection,
  canReadCases: boolean,
  lang: ReviewLanguage,
) {
  const ar = lang === 'ar';
  const options: Partial<Record<ActivitySection, [ActivityFilter, string][]>> = {
    users: [
      ['published', ar ? 'نشر طلبًا' : 'Published requests'],
      ['draft', ar ? 'لديه مسودة' : 'Has drafts'],
      ['bids', ar ? 'قدّم عرضًا' : 'Submitted bids'],
      ['accepted', ar ? 'قُبل عرضه' : 'Won a bid'],
      ['chats', ar ? 'شارك في محادثة' : 'Has conversations'],
      ['case', ar ? 'طرف في نزاع مفتوح' : 'Party to an open dispute'],
    ],
    requests: [
      ['none', ar ? 'بلا عروض' : 'No bids'],
      ['accepted', ar ? 'عرض مقبول' : 'Accepted bid'],
      ['chats', ar ? 'توجد محادثة' : 'Has conversations'],
      ['case', ar ? 'نزاع مفتوح' : 'Open dispute'],
    ],
    cases: [['open', ar ? 'النزاعات المفتوحة' : 'Open disputes']],
  };
  return (options[section] ?? []).filter(([option]) => option !== 'case' || canReadCases);
}

export function sortOptions(section: ActivitySection, lang: ReviewLanguage) {
  const ar = lang === 'ar';
  const fields: Partial<Record<ActivitySection, Sort[]>> = {
    users: ['name', 'requests', 'bids', 'chats'],
    requests: ['bids'],
    bids: ['price'],
    chats: ['messages'],
  };
  const labels: Record<Sort, string> = {
    date: ar ? 'التاريخ' : 'Date',
    name: ar ? 'الاسم' : 'Name',
    requests: ar ? 'عدد الطلبات' : 'Request count',
    bids: ar ? 'عدد العروض' : 'Bid count',
    chats: ar ? 'عدد المحادثات' : 'Chat count',
    price: ar ? 'قيمة العرض' : 'Bid price',
    messages: ar ? 'عدد الرسائل' : 'Message count',
  };
  return (['date', ...(fields[section] ?? [])] as Sort[]).map((key) => ({
    key,
    label: labels[key],
  }));
}

export function searchHint(section: ActivitySection, lang: ReviewLanguage) {
  const hints: Record<ActivitySection, { ar: string; en: string }> = {
    users: {
      ar: 'ابحث بالاسم أو الهاتف أو البريد أو المعرّف',
      en: 'Search by email or name, phone or ID',
    },
    requests: { ar: 'ابحث عن طلب أو عميل أو مهني', en: 'Search requests, customers or providers' },
    drafts: { ar: 'ابحث عن مسودة أو عميل', en: 'Search draft IDs or customers' },
    bids: { ar: 'ابحث في العروض وأطراف الطلب', en: 'Search bids or participants' },
    cases: { ar: 'ابحث عن نزاع أو أحد الطرفين', en: 'Search disputes or participants' },
    chats: {
      ar: 'ابحث بأحد الطرفين أو معرّف الطلب أو المحادثة',
      en: 'Search participants, request IDs or chat IDs',
    },
  };
  return hints[section][lang];
}

export type ActivitySearch = { name: string; scope: string; filters: ActivityQuery };
export function readLegacyFilters(search: string): ActivityQuery {
  const params = new URLSearchParams(search);
  const status = params.get('status') ?? '';
  const role = params.get('role');
  const q = params.get('query');
  return {
    ...(q ? { q: q.slice(0, 100) } : {}),
    ...(role && /^[a-z_]{1,48}$/i.test(role) ? { role } : {}),
    ...(statuses.users.includes(status) ? { status } : {}),
  };
}
export function activityScope(area: ActivityArea | 'accepted', userId?: string) {
  return userId ? userId + '/' + area : area;
}

export function filterError(filters: ActivityQuery, lang: ReviewLanguage) {
  if (filters.from && filters.to && filters.from > filters.to)
    return lang === 'ar'
      ? 'يجب ألا يتجاوز تاريخ البداية تاريخ النهاية.'
      : 'The start date must not follow the end date.';
  for (const amount of [filters.min, filters.max]) {
    if (amount === undefined) continue;
    if (amount < 0 || amount > 2147483647 || Number(amount.toFixed(4)) !== amount)
      return lang === 'ar'
        ? 'أدخل مبلغًا بين 0 و2147483647 بأربع منازل عشرية على الأكثر.'
        : 'Enter an amount from 0 to 2147483647 with up to four decimal places.';
  }
  if (filters.min !== undefined && filters.max !== undefined && filters.min > filters.max)
    return lang === 'ar'
      ? 'الحد الأدنى أكبر من الحد الأعلى.'
      : 'The lower amount exceeds the upper amount.';
  return '';
}
export function withoutEmptyFilters(filters: ActivityQuery): ActivityQuery {
  return Object.fromEntries(
    Object.entries(filters).flatMap(([key, value]) => {
      const cleaned = typeof value === 'string' ? value.trim() : value;
      return cleaned === undefined || cleaned === '' ? [] : [[key, cleaned]];
    }),
  );
}
