import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { Images, LockKeyhole, MessageSquareText } from 'lucide-react';
import type {
  AdminProviderReview,
  ProviderActivityPage,
  ProviderActivityRecord,
  ProviderActivitySection,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../../lib/api';
import { formatAmount } from '../../../../lib/money/format-amount';
import { adminProvidersQueryKeys } from '../../../hooks/admin/useAdminProviders';
import { formatMoneyMinor } from '../../financial-operations/money-format';
import { requestStatus } from '../api';
import { REVIEW_COPY, statusLabel, type ReviewLanguage } from '../copy';
import { formatReviewDate } from '../format-review-date';
import { reviewTaskSearch } from '../review-task-navigation';
import { ReviewHistory } from './ReviewHistory';
import { ReviewBadge, ReviewBanner } from './ReviewPrimitives';
import './provider-activity.css';

type Section = ProviderActivitySection | 'history';
const labels: Record<Section, Record<ReviewLanguage, string>> = {
  bookings: { ar: 'الحجوزات', en: 'Bookings' },
  requests: { ar: 'طلبات الخدمة', en: 'Service requests' },
  bids: { ar: 'العروض', en: 'Bids' },
  reviews: { ar: 'التقييمات', en: 'Reviews' },
  conversations: { ar: 'المحادثات', en: 'Conversations' },
  subscriptions: { ar: 'سجل الاشتراكات', en: 'Subscription history' },
  payments: { ar: 'طلبات الدفع', en: 'Payment intents' },
  history: { ar: 'سجل القرارات', en: 'Decision history' },
};
const states: Record<string, [string, string]> = {
  OPEN_FOR_BIDS: ['مفتوح للعروض', 'Open for bids'],
  BID_ACCEPTED: ['قُبل عرض', 'Bid accepted'],
  BOOKED: ['محجوز', 'Booked'],
  SCHEDULED: ['مجدول', 'Scheduled'],
  COMPLETED: ['مكتمل', 'Completed'],
  CANCELLED: ['ملغى', 'Cancelled'],
  IN_PROGRESS: ['قيد التنفيذ', 'In progress'],
  WITHDRAWN: ['مسحوب', 'Withdrawn'],
  PENDING: ['بانتظار الرد', 'Awaiting response'],
  PUBLISHED: ['منشور', 'Published'],
  HIDDEN: ['مخفي', 'Hidden'],
  CREATED: ['جديد', 'Created'],
  AWAITING_PAYMENT: ['بانتظار الدفع', 'Awaiting payment'],
  PENDING_PAYMENT: ['بانتظار الدفع', 'Payment pending'],
  PROCESSING: ['قيد المعالجة', 'Processing'],
  SUCCEEDED: ['ناجح', 'Succeeded'],
  FAILED: ['فشل', 'Failed'],
  SEEKER: ['العميل', 'Customer'],
  PROVIDER: ['المهني', 'Professional'],
  SYSTEM: ['النظام', 'System'],
};

export function ActivityRow({
  item,
  lang,
  openRoom,
}: {
  item: ProviderActivityRecord;
  lang: ReviewLanguage;
  openRoom?: (id: string) => void;
}) {
  const ar = lang === 'ar';
  const date = (value: string) => formatReviewDate(value, lang, '—');
  const status = (value: string) => states[value]?.[ar ? 0 : 1] ?? statusLabel(value, lang);
  const service = 'category' in item && (ar ? item.category?.labelAr : item.category?.labelEn);
  return (
    <li className="pa-entry">
      <div className="ar-subheader">
        <strong>
          {item.kind === 'messages' ? (
            status(item.senderRole)
          ) : 'planKey' in item ? (
            <bdi>{item.planKey}</bdi>
          ) : (
            service || labels[item.kind][lang]
          )}
        </strong>
        <time className="ar-muted" dateTime={item.createdAt}>
          {date(item.createdAt)}
        </time>
      </div>
      <div className="ar-actions">
        {'status' in item && <ReviewBadge>{status(item.status)}</ReviewBadge>}
        {'amount' in item && (
          <bdi>{formatAmount(item.amount, item.currency, item.amountScale, lang)}</bdi>
        )}
        {item.kind === 'payments' && <bdi>{formatMoneyMinor(item.total, lang)}</bdi>}
        {item.kind === 'subscriptions' && item.endsAt && (
          <span>
            {ar ? 'نهاية آخر فترة' : 'Latest term ends'} · {date(item.endsAt)}
          </span>
        )}
        {item.kind === 'reviews' && (
          <strong>
            <bdi>{item.rating} / 5</bdi>
          </strong>
        )}
        {item.kind === 'conversations' && openRoom && (
          <button type="button" className="ar-button" onClick={() => openRoom(item.id)}>
            <MessageSquareText size={16} aria-hidden />
            {ar ? 'عرض الرسائل' : 'View messages'} ({item.messageCount.toLocaleString(lang)})
          </button>
        )}
      </div>
      {item.kind === 'reviews' && item.comment && <p dir="auto">{item.comment}</p>}
      {item.kind === 'messages' && <p dir="auto">{item.body}</p>}
      <div className="ar-actions ar-muted">
        {item.kind !== 'messages' && <bdi>{item.id}</bdi>}
        {'requestId' in item && item.requestId && item.requestId !== item.id && (
          <span>
            {ar ? 'الطلب' : 'Request'} · <bdi>{item.requestId}</bdi>
          </span>
        )}
        {'bookingId' in item && item.bookingId && (
          <span>
            {ar ? 'الحجز' : 'Booking'} · <bdi>{item.bookingId}</bdi>
          </span>
        )}
      </div>
    </li>
  );
}

function ActivityList({
  id,
  section,
  lang,
}: {
  id: string;
  section: ProviderActivitySection;
  lang: ReviewLanguage;
}) {
  const [room, setRoom] = useState<string | null>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [messages, setMessages] = useState<string[]>([]);
  const stack = room ? messages : pages;
  const setStack = room ? setMessages : setPages;
  const cursor = stack[stack.length - 1];
  const ar = lang === 'ar';
  const t = REVIEW_COPY[lang];
  const query = useQuery({
    queryKey: [...adminProvidersQueryKeys.detail(id), 'activity', section, room, cursor],
    queryFn: async ({ signal }) => {
      const suffix = room ? '/' + encodeURIComponent(room) + '/messages' : '';
      const path =
        '/v1/admin/providers/' + encodeURIComponent(id) + '/activity/' + section + suffix;
      return (await api.get<ProviderActivityPage>(path, { signal, params: { cursor } })).data;
    },
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const data = query.isSuccess && !query.isFetching ? query.data : undefined;
  const next = data?.nextCursor;
  return (
    <div className="ar-stack" aria-busy={query.isFetching}>
      {room && (
        <div className="ar-subheader">
          <button type="button" className="ar-button" onClick={() => setRoom(null)}>
            {ar ? 'العودة للمحادثات' : 'Back to conversations'}
          </button>
          <bdi className="ar-muted">{room}</bdi>
        </div>
      )}
      {query.isFetching ? (
        <p role="status">{t.loading}</p>
      ) : query.isError ? (
        <ReviewBanner role="alert" tone="danger">
          {requestStatus(query.error) === 403 ? t.forbidden : t.failed}
          <button type="button" className="ar-button" onClick={() => void query.refetch()}>
            {t.retry}
          </button>
        </ReviewBanner>
      ) : data?.items.length ? (
        <ol className="pa-list">
          {data.items.map((item) => (
            <ActivityRow
              key={item.id}
              item={item}
              lang={lang}
              openRoom={(key) => {
                setMessages([]);
                setRoom(key);
              }}
            />
          ))}
        </ol>
      ) : (
        <p role="status">{ar ? 'لا توجد سجلات في هذا القسم.' : 'No records in this section.'}</p>
      )}
      {(stack.length > 0 || next) && (
        <div className="ar-subheader">
          <button
            type="button"
            className="ar-button"
            disabled={query.isFetching || !stack.length}
            onClick={() => setStack(stack.slice(0, -1))}
          >
            {ar ? 'الأحدث' : 'Newer'}
          </button>
          <span>{(stack.length + 1).toLocaleString(lang)}</span>
          <button
            type="button"
            className="ar-button"
            disabled={!next}
            onClick={() => next && setStack([...stack, next])}
          >
            {ar ? 'الأقدم' : 'Older'}
          </button>
        </div>
      )}
    </div>
  );
}

export default function ProviderActivity({
  review,
  lang,
}: {
  review: AdminProviderReview;
  lang: ReviewLanguage;
}) {
  const [selected, setSelected] = useState<Section>(review.permissions.activity?.[0] ?? 'history');
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.delete('tab');
  const ar = lang === 'ar';
  const access = review.permissions.activity ?? [];
  const sections: Section[] = [...access, 'history'];
  const id = review.provider.id;
  return (
    <section
      className="ar-card ar-stack pa-panel"
      aria-label={ar ? 'نشاط المهني' : 'Professional activity'}
    >
      <div className="ar-actions">
        {sections.map((section) => (
          <button
            type="button"
            className="ar-button"
            key={section}
            aria-pressed={selected === section}
            onClick={() => setSelected(section)}
          >
            {labels[section][lang]}
          </button>
        ))}
        <Link
          className="ar-button"
          to={{ search: reviewTaskSearch(params.toString(), 'PORTFOLIO') }}
          state={location.state}
        >
          <Images size={17} aria-hidden />
          {ar ? 'معرض الأعمال' : 'Portfolio'}
        </Link>
      </div>
      {!sections.includes(selected) ? (
        <ReviewBanner role="alert">{REVIEW_COPY[lang].forbidden}</ReviewBanner>
      ) : selected === 'history' ? (
        <ReviewHistory providerId={id} lang={lang} />
      ) : (
        <ActivityList key={id + ':' + selected} id={id} section={selected} lang={lang} />
      )}
      {access.length < Object.keys(labels).length - 1 && (
        <p className="ar-muted pa-scope">
          <LockKeyhole size={15} aria-hidden />
          {ar
            ? 'تظهر الأقسام التي تملك صلاحية الاطلاع عليها فقط.'
            : 'Only sections you can access are shown.'}
        </p>
      )}
    </section>
  );
}
