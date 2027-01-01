import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import type { ReactNode } from 'react';
import { CalendarDays, ClipboardList, HandCoins, MessageSquare, Scale } from 'lucide-react';
import type {
  ActivityBid,
  ActivityChat,
  ActivityCase,
  ActivityRequest,
} from '@homeservicemarketplace/contracts';
import { formatAmount } from '@/lib/money/format-amount';
import { ReviewBadge, ReviewBanner } from '../../admin-provider-review/components/ReviewPrimitives';
import { activityLabel } from '../activity-labels';
import { useDetail } from './detail-data';
import { Amount, ChatLink, DisputeLink, Jump, Person, Stamp, State } from './DetailPrimitives';
import { comparisonGroups, difference, providerBranches } from './request-model';

interface RequestGraph {
  job: ActivityRequest;
  bids: ActivityBid[];
  chats: ActivityChat[];
  cases: ActivityCase[];
}

export function BidLink({ bid }: { bid: ActivityBid }) {
  const { ar } = useDetail();
  return (
    <Jump kind="bids" id={bid.id} variant="ax-node">
      <HandCoins aria-hidden size={19} />
      <span>
        <bdi>{bid.provider.name}</bdi> · <Amount bid={bid} />
        <small>
          <Stamp date={bid.createdAt} />
        </small>
        <small>{ar ? 'العرض' : 'Bid'}</small>
      </span>
      <State value={bid.status} />
    </Jump>
  );
}

export function RequestMap({ job, bids, chats, cases }: RequestGraph) {
  const { ar } = useDetail();
  const branches = providerBranches(job, bids, chats, cases);
  return (
    <div className="ax-map">
      <div className="ax-origin">
        <Person person={job.client} />
        <Jump
          kind="requests"
          id={isValidEntityCode(job.publicCode, 'serviceRequest') ? job.publicCode : job.id}
        >
          <ClipboardList size={18} aria-hidden />
          {job.service}
          <State value={job.status} />
        </Jump>
      </div>
      {branches.length ? (
        <div className="ax-grid">
          {branches.map((branch, index) => (
            <section
              className={'ax-branch' + (branch.selected ? ' ax-selected' : '')}
              key={branch.provider.providerId ?? index}
            >
              <div className="ax-between">
                <Person person={branch.provider} />
                {branch.selected ? (
                  <ReviewBadge tone="success">
                    {ar ? 'اختاره العميل' : 'Chosen by customer'}
                  </ReviewBadge>
                ) : branch.invited ? (
                  <ReviewBadge>{ar ? 'تلقّى دعوة' : 'Invited'}</ReviewBadge>
                ) : null}
              </div>
              {branch.bids.map((b) => (
                <BidLink key={b.id} bid={b} />
              ))}
              {branch.chats.map((c) => (
                <ChatLink key={c.id} chat={c} />
              ))}
              {branch.bids.map(
                (b) =>
                  b.booking && (
                    <Jump key={b.booking.id} kind="bids" id={b.id} variant="ax-node">
                      <CalendarDays size={18} aria-hidden />
                      <span>
                        {ar ? 'الحجز' : 'Booking'}
                        <small>
                          <Stamp date={b.booking.createdAt} />
                        </small>
                      </span>
                      <State value={b.booking.status} />
                    </Jump>
                  ),
              )}
              {branch.cases.map((d) => (
                <DisputeLink key={d.id} item={d} />
              ))}
            </section>
          ))}
        </div>
      ) : (
        <p className="ax-empty">
          {ar ? 'لا توجد عروض أو محادثات بعد.' : 'No bids or conversations yet.'}
        </p>
      )}
    </div>
  );
}

function BidDelta({ bid, winner }: { bid: ActivityBid; winner: ActivityBid | null }) {
  const { ar, lang } = useDetail();
  if (winner?.id === bid.id)
    return <ReviewBadge tone="success">{ar ? 'اختاره العميل' : 'Chosen by customer'}</ReviewBadge>;
  const delta = difference(bid, winner);
  if (delta === null) return null;
  if (!delta) return <span>{ar ? 'يساوي العرض المقبول' : 'Same as accepted bid'}</span>;
  return (
    <span>
      {delta > 0
        ? ar
          ? 'أعلى من العرض المقبول بمقدار '
          : 'Above accepted bid by '
        : ar
          ? 'أقل من العرض المقبول بمقدار '
          : 'Below accepted bid by '}
      <bdi>{formatAmount(Math.abs(delta), bid.currency, bid.amountScale, lang)}</bdi>
    </span>
  );
}

export function CompareBids({ job, bids, chats }: Omit<RequestGraph, 'cases'>) {
  const { lang, ar } = useDetail();
  return (
    <div className="ar-stack">
      {comparisonGroups(bids).map(({ key, rows }) => (
        <section className="ax-stack" key={key}>
          <h3 className="ar-heading">
            {activityLabel(rows[0].pricingType, lang)} · <bdi>{rows[0].currency}</bdi>
          </h3>
          {rows[0].amountScale == null && (
            <ReviewBanner tone="warning">
              {ar
                ? 'وحدة هذه المبالغ القديمة غير مؤكدة. لا يمكن احتساب فرق السعر.'
                : 'Legacy units are unverified. Price differences are unavailable.'}
            </ReviewBanner>
          )}
          <div className="ax-grid">
            {rows.map((b) => {
              const related = chats.filter(
                (c) =>
                  c.provider.providerId &&
                  c.provider.providerId === b.provider.providerId &&
                  (!c.bookingId || c.bookingId === b.booking?.id),
              );
              return (
                <article
                  className={'ax-branch' + (b.id === job.winner?.id ? ' ax-selected' : '')}
                  key={b.id}
                >
                  <div className="ax-between">
                    <Person person={b.provider} />
                    <State value={b.status} />
                  </div>
                  <strong className="ax-amount">
                    <Amount bid={b} />
                  </strong>
                  <BidDelta bid={b} winner={job.winner} />
                  {b.note && (
                    <p dir="auto" className="ax-text">
                      {b.note}
                    </p>
                  )}
                  <Stamp date={b.createdAt} />
                  <div className="ax-line">
                    <Jump kind="bids" id={b.id}>
                      {ar ? 'تفاصيل العرض' : 'Bid details'}
                    </Jump>
                    {related.map((c, i) => (
                      <Jump key={c.id} kind="chats" id={c.id}>
                        <MessageSquare size={16} aria-hidden />
                        {ar ? 'المحادثة' : 'Chat'}
                        {related.length > 1 && <bdi>{i + 1}</bdi>}
                      </Jump>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function RequestTimeline({ job, bids, chats, cases }: RequestGraph) {
  const { ar, lang } = useDetail();
  const events: { date: string; icon: typeof ClipboardList; label: string; detail: ReactNode }[] =
    [];
  const history = job.events.some((e) => e.type === 'REQUEST_CREATED')
    ? job.events
    : [{ type: 'REQUEST_CREATED', createdAt: job.createdAt }, ...job.events];
  for (const event of history)
    events.push({
      date: event.createdAt,
      icon: ClipboardList,
      label: activityLabel(event.type, lang),
      detail: event.type === 'REQUEST_CREATED' ? <Person person={job.client} /> : job.service,
    });
  for (const b of bids) {
    events.push({
      date: b.createdAt,
      icon: HandCoins,
      label: ar ? 'تقديم عرض' : 'Bid submitted',
      detail: (
        <Jump kind="bids" id={b.id} variant="ax-person">
          <bdi>{b.provider.name}</bdi> · <Amount bid={b} />
        </Jump>
      ),
    });
    if (b.booking)
      events.push({
        date: b.booking.createdAt,
        icon: CalendarDays,
        label: ar ? 'إنشاء الحجز' : 'Booking created',
        detail: (
          <Jump kind="bids" id={b.id} variant="ax-person">
            <bdi>{b.provider.name}</bdi> · <State value={b.booking.status} />
          </Jump>
        ),
      });
  }
  for (const c of chats)
    events.push({
      date: c.createdAt,
      icon: MessageSquare,
      label: ar ? 'بدء المحادثة' : 'Conversation started',
      detail: (
        <Jump kind="chats" id={c.id} variant="ax-person">
          <bdi>{c.provider.name}</bdi>
        </Jump>
      ),
    });
  for (const d of cases)
    events.push({
      date: d.createdAt,
      icon: Scale,
      label: ar ? 'فتح نزاع' : 'Dispute opened',
      detail: (
        <Jump kind="cases" id={d.id} variant="ax-person">
          {d.reason}
        </Jump>
      ),
    });
  return (
    <>
      {job.events.length >= 100 && (
        <ReviewBanner>
          {ar ? 'يعرض السجل حتى 100 حدث من تغييرات الطلب.' : 'Up to 100 request changes are shown.'}
        </ReviewBanner>
      )}
      <ol className="ax-history">
        {events
          .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
          .map(({ date, icon: Icon, label, detail }, index) => (
            <li key={index}>
              <span className="ax-icon">
                <Icon size={18} aria-hidden />
              </span>
              <div>
                <strong>{label}</strong>
                <div>{detail}</div>
              </div>
              <Stamp date={date} />
            </li>
          ))}
      </ol>
    </>
  );
}
