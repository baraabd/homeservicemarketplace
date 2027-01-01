import type { ReactNode } from 'react';
import { ClipboardList, LockKeyhole, MessagesSquare, Network, Scale } from 'lucide-react';
import type {
  ActivityBid,
  ActivityCase,
  ActivityChat,
  ActivityPerson,
} from '@homeservicemarketplace/contracts';
import { formatAmount } from '@/lib/money/format-amount';
import { ReviewBadge, ReviewBanner } from '../../admin-provider-review/components/ReviewPrimitives';
import { useActivityNavigation, type ActivityKind } from '../navigation';
import { activityLabel } from '../activity-labels';
import { useDetail, type useRelated } from './detail-data';

// Review periods are filtered by Damascus calendar day on the server.
const options: Intl.DateTimeFormatOptions = {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Damascus',
};
const localDates = {
  ar: new Intl.DateTimeFormat('ar-SY', options),
  en: new Intl.DateTimeFormat('en-GB', options),
};
export function Stamp({ date }: { date: string }) {
  const { lang, ar } = useDetail();
  const timestamp = Date.parse(date);
  return (
    <time dateTime={date} title={ar ? 'بتوقيت دمشق' : 'Damascus time'}>
      {Number.isFinite(timestamp) ? localDates[lang].format(timestamp) : '—'}
    </time>
  );
}

export function State({ value }: { value: string }) {
  const { lang } = useDetail();
  const tone = ['ACCEPTED', 'COMPLETED', 'RESOLVED'].includes(value)
    ? 'success'
    : ['CANCELLED', 'REJECTED', 'HIGH', 'URGENT'].includes(value)
      ? 'danger'
      : ['PENDING', 'IN_REVIEW', 'DRAFT'].includes(value)
        ? 'warning'
        : 'info';
  return <ReviewBadge tone={tone}>{activityLabel(value, lang)}</ReviewBadge>;
}

export function Jump({
  kind,
  id,
  tab,
  primary = false,
  children,
  variant = 'ar-button',
}: {
  kind: ActivityKind | 'users';
  id: string;
  tab?: string;
  primary?: boolean;
  children: ReactNode;
  variant?: string;
}) {
  const { open } = useActivityNavigation();
  return (
    <button
      type="button"
      className={variant + (primary ? ' ar-button-primary' : '')}
      onClick={() => open(kind, id, tab)}
    >
      {children}
    </button>
  );
}

export function Person({ person }: { person: ActivityPerson }) {
  const { ar } = useDetail();
  const name = <bdi>{person.name || (ar ? 'حساب بلا اسم' : 'Unnamed account')}</bdi>;
  return person.id ? (
    <Jump kind="users" id={person.id} variant="ax-person">
      {name}
    </Jump>
  ) : (
    name
  );
}

export function Amount({ bid }: { bid: ActivityBid }) {
  const { lang, ar } = useDetail();
  return (
    <bdi>
      {formatAmount(bid.amount, bid.currency, bid.amountScale, lang)}
      {bid.pricingType === 'HOURLY' && (ar ? ' / ساعة' : ' / hour')}
    </bdi>
  );
}

export function Heading({
  title,
  publicCode,
  children,
  actions,
}: {
  title: ReactNode;
  publicCode?: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="ax-between">
      <div>
        <h1 className="ar-title">{title}</h1>
        <div className="ax-line ar-muted">
          {publicCode && (
            <bdi dir="ltr" className="ax-ref">
              {publicCode}
            </bdi>
          )}
          {children}
        </div>
      </div>
      {actions && <div className="ax-line">{actions}</div>}
    </div>
  );
}

export function Panel({
  title,
  action,
  children,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ar-card ax-stack">
      {title && (
        <div className="ax-between">
          <h2 className="ar-heading">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function RequestActions({ id, hide }: { id: string; hide?: 'map' | 'requests' }) {
  const { ar } = useDetail();
  return (
    <>
      {hide !== 'requests' && (
        <Jump id={id} kind="requests">
          <ClipboardList size={17} aria-hidden />
          {ar ? 'تفاصيل الطلب' : 'Request details'}
        </Jump>
      )}
      {hide !== 'map' && (
        <Jump id={id} kind="map" primary>
          <Network size={17} aria-hidden />
          {ar ? 'خريطة الطلب' : 'Request map'}
        </Jump>
      )}
    </>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="ax-facts">
      {items.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Parties({
  client,
  provider,
}: {
  client: ActivityPerson;
  provider: ActivityPerson;
}) {
  const { ar } = useDetail();
  return (
    <Facts
      items={[
        [ar ? 'العميل' : 'Customer', <Person person={client} />],
        [ar ? 'المهني' : 'Professional', <Person person={provider} />],
      ]}
    />
  );
}

export function Pending() {
  const { ar } = useDetail();
  return (
    <p className="ar-muted" role="status">
      {ar ? 'جارٍ تحميل السجلات…' : 'Loading records…'}
    </p>
  );
}
export function Failed({ retry, forbidden = false }: { retry?: () => void; forbidden?: boolean }) {
  const { ar } = useDetail();
  return (
    <ReviewBanner tone="warning" role="alert">
      {forbidden
        ? ar
          ? 'ليس لديك صلاحية الاطلاع على هذا السجل.'
          : 'You do not have access to this record.'
        : ar
          ? 'تعذّر تحميل السجل. تأكد من الاتصال وحاول مجددًا.'
          : 'Unable to load this record. Check your connection and try again.'}
      {retry && !forbidden && (
        <button type="button" className="ar-button" onClick={() => retry()}>
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
      )}
    </ReviewBanner>
  );
}

export function RelationStatus({
  source,
  label,
  empty,
}: {
  source: ReturnType<typeof useRelated>;
  label: string;
  empty?: string;
}) {
  const { ar } = useDetail();
  if (source.failed) return <Failed retry={source.retry} />;
  if (source.pending) return <Pending />;
  if (source.hasMore)
    return (
      <button
        type="button"
        disabled={source.loadingMore}
        className="ar-button"
        onClick={() => void source.more()}
      >
        {ar ? 'تحميل المزيد من' : 'Load more'} {label} ({source.items.length} / {source.total})
      </button>
    );
  return empty && !source.items.length ? <p className="ax-empty">{empty}</p> : null;
}

export function ChatLink({ chat }: { chat: ActivityChat }) {
  const { ar, lang } = useDetail();
  return (
    <Jump kind="chats" id={chat.id} variant="ax-node">
      <MessagesSquare aria-hidden size={19} />
      <span>
        <bdi>{chat.provider.name}</bdi>
        <small>
          {activityLabel(chat.association, lang)} · {chat.messageCount} {ar ? 'رسائل' : 'messages'}
        </small>
        {chat.lastMessageAt && (
          <small>
            <Stamp date={chat.lastMessageAt} />
          </small>
        )}
      </span>
      <LockKeyhole size={16} aria-hidden />
    </Jump>
  );
}

export function DisputeLink({ item }: { item: ActivityCase }) {
  const { ar } = useDetail();
  return (
    <Jump kind="cases" id={item.id} variant="ax-node">
      <Scale size={18} aria-hidden />
      <span>{item.reason || (ar ? 'ملف النزاع' : 'Dispute')}</span>
      <State value={item.status} />
    </Jump>
  );
}
