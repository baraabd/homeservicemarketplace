import { codeOf } from '../code-of';
import type { ReactNode } from 'react';
import { ClipboardList, Network, RefreshCw, Scale, SearchX } from 'lucide-react';
import type {
  ActivityBid,
  ActivityCase,
  ActivityJob,
  ActivityPerson,
} from '@homeservicemarketplace/contracts';
import { formatAmount } from '@/lib/money/format-amount';
import { useActivityNavigation, type ActivityKind } from '../navigation';
import { PersonLink } from '../primitives';
import { useDetail, type useRelated } from './detail-data';

export function DisplayCode({ item }: { item: { publicCode?: string } }) {
  return (
    <bdi className="code" dir="ltr">
      {codeOf(item)}
    </bdi>
  );
}

export function Jump({
  kind,
  id,
  tab,
  primary = false,
  children,
  variant = 'btn',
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
      className={variant + (primary ? ' primary' : '')}
      onClick={() => open(kind, id, tab)}
    >
      {children}
    </button>
  );
}

export function Amount({ bid }: { bid: ActivityBid }) {
  const { lang, ar } = useDetail();
  return (
    <bdi>
      {formatAmount(bid.amount, bid.currency, bid.amountScale, lang, 'review')}
      {bid.pricingType === 'HOURLY' && (ar ? ' / ساعة' : ' / hour')}
    </bdi>
  );
}

export function Heading({
  title,
  children,
  actions,
}: {
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="titlebar">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="flex actions">{actions}</div>}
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
    <section className="panel">
      {title && (
        <div className="paneltop">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function RequestActions({
  request,
  hide,
}: {
  request: ActivityJob;
  hide?: 'map' | 'requests';
}) {
  const { ar } = useDetail();
  return (
    <>
      {hide !== 'requests' && (
        <Jump id={request.publicCode ?? request.id} kind="requests">
          <ClipboardList size={17} aria-hidden />
          {ar ? 'الطلب' : 'Request'} <DisplayCode item={request} />
        </Jump>
      )}
      {hide !== 'map' && (
        <Jump id={request.publicCode ?? request.id} kind="map" primary>
          <Network size={18} aria-hidden />
          {ar ? 'خريطة الطلب' : 'Request map'}
        </Jump>
      )}
    </>
  );
}

export function DisputeLink({ item }: { item: ActivityCase }) {
  const { ar } = useDetail();
  return (
    <Jump kind="cases" id={item.publicCode ?? item.id} variant="btn alertbtn">
      <Scale size={18} aria-hidden />
      {ar ? 'النزاع' : 'Dispute'} <DisplayCode item={item} />
    </Jump>
  );
}

export function Facts({
  items,
  variant = '',
}: {
  items: [string, ReactNode][];
  variant?: 'profilefacts' | 'two' | '';
}) {
  return (
    <div className={'facts ' + variant}>
      {items.map(([name, value]) => (
        <div key={name} className="fact">
          <small>{name}</small>
          <div>{value ?? '—'}</div>
        </div>
      ))}
    </div>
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
      variant="two"
      items={[
        [ar ? 'العميل' : 'Customer', <PersonLink person={client} />],
        [ar ? 'المهني' : 'Professional', <PersonLink person={provider} />],
      ]}
    />
  );
}

export function Pending() {
  const { ar } = useDetail();
  return (
    <div role="status" className="detail-pending" aria-busy="true">
      {ar ? 'جارٍ تحميل السجلات…' : 'Loading records…'}
    </div>
  );
}

export function Failed({ retry, forbidden = false }: { retry?: () => void; forbidden?: boolean }) {
  const { ar } = useDetail();
  return (
    <div className="banner wrap" role="alert">
      {forbidden
        ? ar
          ? 'ليس لديك صلاحية عرض هذه البيانات.'
          : 'You do not have permission to view this information.'
        : ar
          ? 'تعذّر تحميل السجل. تأكد من الاتصال وحاول مجددًا.'
          : 'Unable to load this record. Check your connection and try again.'}
      {retry && !forbidden && (
        <button type="button" className="btn small" onClick={() => retry()}>
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
      )}
    </div>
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
      <div className="pad">
        <button
          type="button"
          disabled={source.loadingMore}
          aria-busy={source.loadingMore}
          className="btn"
          onClick={() => void source.more()}
        >
          {ar ? 'تحميل المزيد من' : 'Load more'} {label} ({source.items.length} / {source.total})
        </button>
      </div>
    );
  return empty && !source.items.length ? (
    <div className="empty">
      <span className="stamp gray">
        <SearchX aria-hidden size={24} />
      </span>
      <b>{empty}</b>
      <button type="button" className="btn" onClick={() => void source.retry()}>
        <RefreshCw aria-hidden size={18} />
        {ar ? 'إعادة التحميل' : 'Reload'}
      </button>
    </div>
  ) : null;
}
