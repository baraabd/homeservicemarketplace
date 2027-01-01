import type { CSSProperties, ReactNode } from 'react';
import {
  CalendarDays,
  CircleCheck,
  ClipboardList,
  FileText,
  HandCoins,
  LockKeyhole,
  MessageSquare,
  MessagesSquare,
  Network,
  Scale,
  type LucideIcon,
} from 'lucide-react';
import type {
  ActivityBid,
  ActivityChat,
  ActivityCase,
  ActivityRequest,
} from '@homeservicemarketplace/contracts';
import { formatAmount } from '@/lib/money/format-amount';
import { PersonLink, Stamp, Status } from '../primitives';
import { activityLabel } from '../activity-labels';
import type { ActivityKind } from '../navigation';
import { useDetail } from './detail-data';
import { Amount, DisplayCode, DisputeLink, Jump } from './DetailPrimitives';
import { comparisonGroups, difference, linksConversation, providerBranches } from './request-model';

interface RequestGraph {
  job: ActivityRequest;
  bids: ActivityBid[];
  chats: ActivityChat[];
  cases: ActivityCase[];
}

export function RequestMap({ job, bids, chats, cases }: RequestGraph) {
  const { ar } = useDetail();
  const branches = providerBranches(job, bids, chats, cases);
  return (
    <div className="flow">
      <div className="origin">
        <PersonLink person={job.client} sub={ar ? 'العميل' : 'Customer'} />
        <span aria-hidden />
        <Jump kind="requests" id={job.publicCode ?? job.id} variant="node">
          <ClipboardList size={19} aria-hidden />
          {job.title || job.service}
          <Status value={job.status} />
        </Jump>
      </div>
      {branches.length ? (
        <div className="branches" style={{ '--n': Math.min(branches.length, 3) } as CSSProperties}>
          {branches.map((branch, index) => (
            <section
              className={'branch' + (branch.selected ? ' selected' : '')}
              key={branch.provider.providerId ?? index}
            >
              <PersonLink
                person={branch.provider}
                sub={
                  branch.selected
                    ? ar
                      ? 'اختاره العميل'
                      : 'Chosen by customer'
                    : branch.invited
                      ? ar
                        ? 'تلقّى دعوة'
                        : 'Invited'
                      : branch.bids.length
                        ? ar
                          ? 'قدّم عرضًا'
                          : 'Submitted a bid'
                        : ar
                          ? 'استفسار'
                          : 'Inquiry'
                }
              />
              <div className="nodes">
                {branch.bids.map((bid) => (
                  <Jump kind="bids" key={bid.id} id={bid.publicCode ?? bid.id} variant="node">
                    <HandCoins aria-hidden size={19} />
                    <span className="stack">
                      <b>
                        <Amount bid={bid} />
                      </b>
                      <small>
                        <DisplayCode item={bid} />
                      </small>
                    </span>
                    <Status value={bid.status} />
                  </Jump>
                ))}
                {branch.chats.map((chat) => (
                  <Jump kind="chats" key={chat.id} id={chat.publicCode ?? chat.id} variant="node">
                    <MessagesSquare aria-hidden size={19} />
                    <span className="stack">
                      <b>
                        {chat.messageCount} · {ar ? 'سجل الرسائل' : 'Message history'}
                      </b>
                      <small>
                        <DisplayCode item={chat} />
                      </small>
                    </span>
                    <LockKeyhole size={16} aria-hidden />
                  </Jump>
                ))}
                {branch.bids.map(
                  (bid) =>
                    bid.booking?.bidId === bid.id && (
                      <Jump
                        key={bid.booking.id}
                        kind="bids"
                        id={bid.publicCode ?? bid.id}
                        variant="node"
                      >
                        <CalendarDays size={19} aria-hidden />
                        {ar ? 'الحجز' : 'Booking'} <DisplayCode item={bid.booking} />
                      </Jump>
                    ),
                )}
                {branch.cases.map((d) => (
                  <DisputeLink key={d.id} item={d} />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="empty">
          <span className="stamp gray">
            <Network aria-hidden size={24} />
          </span>
          <b>{ar ? 'لا توجد عروض أو محادثات بعد.' : 'No bids or conversations yet.'}</b>
          <Jump kind="requests" id={job.publicCode ?? job.id}>
            {ar ? 'تفاصيل الطلب' : 'Request details'}
          </Jump>
        </div>
      )}
    </div>
  );
}

function BidDelta({ bid, winner }: { bid: ActivityBid; winner: ActivityBid | null }) {
  const { ar, lang } = useDetail();
  if (winner?.id === bid.id) return ar ? 'اختاره العميل' : 'Chosen by customer';
  const delta = difference(bid, winner);
  if (delta === null) return null;
  if (!delta) return ar ? 'يساوي العرض المقبول' : 'Same as accepted bid';
  return (
    <>
      {delta > 0
        ? ar
          ? 'أعلى من العرض المقبول بـ '
          : 'Above accepted bid by '
        : ar
          ? 'أقل من العرض المقبول بـ '
          : 'Below accepted bid by '}
      <bdi>{formatAmount(Math.abs(delta), bid.currency, bid.amountScale, lang, 'review')}</bdi>
    </>
  );
}

export function CompareBids({ job, bids, chats }: Omit<RequestGraph, 'cases'>) {
  const { ar } = useDetail();
  return (
    <div className="comparisons pad">
      {comparisonGroups(bids).map(({ key, rows }) => (
        <section key={key}>
          <h3>
            {rows[0].pricingType === 'FIXED'
              ? ar
                ? 'عروض بسعر ثابت'
                : 'Fixed-price bids'
              : ar
                ? 'عروض بالساعة'
                : 'Hourly bids'}
          </h3>
          {rows[0].amountScale == null && (
            <div className="banner">
              {ar
                ? 'وحدة هذه المبالغ القديمة غير مؤكدة. لا يمكن احتساب فرق السعر.'
                : 'Legacy units are unverified. Price differences are unavailable.'}
            </div>
          )}
          <div className="comparegrid">
            {rows.map((b) => {
              const related = chats.filter((room) => linksConversation(room, b));
              return (
                <section
                  className={'quote' + (b.id === job.winner?.id ? ' selected' : '')}
                  key={b.id}
                >
                  <div className="between wrap">
                    <PersonLink person={b.provider} size="sm" />
                    <Status value={b.status} />
                  </div>
                  <div className="stack">
                    <strong>
                      <Amount bid={b} />
                    </strong>
                    <small>
                      <BidDelta bid={b} winner={job.winner} />
                    </small>
                  </div>
                  <p dir="auto">{b.note || '—'}</p>
                  <small>
                    <Stamp value={b.createdAt} full />
                  </small>
                  <div className="flex wrap">
                    <Jump kind="bids" id={b.publicCode ?? b.id} variant="btn small">
                      {ar ? 'تفاصيل العرض' : 'Bid details'}
                    </Jump>
                    {related.map((c) => (
                      <Jump key={c.id} kind="chats" id={c.publicCode ?? c.id} variant="btn small">
                        <MessageSquare size={17} aria-hidden />
                        {ar ? 'المحادثة' : 'Chat'}
                        {related.length > 1 && <DisplayCode item={c} />}
                      </Jump>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

interface TimelineEvent {
  date: string;
  icon: LucideIcon;
  label: string;
  detail: ReactNode;
  kind: ActivityKind | 'users';
  id: string;
}

export function RequestTimeline({ job, bids, chats, cases }: RequestGraph) {
  const { ar, lang } = useDetail();
  const events: TimelineEvent[] = [];
  const history = job.events.some((e) => e.type === 'REQUEST_CREATED')
    ? job.events
    : [{ type: 'REQUEST_CREATED', createdAt: job.createdAt }, ...job.events];
  for (const event of history) {
    const customer = event.type === 'REQUEST_CREATED' && job.client.id;
    events.push({
      date: event.createdAt,
      icon: FileText,
      label: activityLabel(event.type, lang),
      detail: customer ? job.client.name : job.title || job.service,
      kind: customer ? 'users' : 'requests',
      id: customer ? (job.client.publicCode ?? customer) : (job.publicCode ?? job.id),
    });
  }
  for (const b of bids) {
    events.push({
      date: b.createdAt,
      icon: HandCoins,
      label: ar ? 'تقديم عرض' : 'Bid submitted',
      detail: (
        <>
          <bdi>{b.provider.name}</bdi> · <Amount bid={b} />
        </>
      ),
      kind: 'bids',
      id: b.publicCode ?? b.id,
    });
    if (b.acceptedAt)
      events.push({
        date: b.acceptedAt,
        icon: CircleCheck,
        label: ar ? 'قبول العرض' : 'Bid accepted',
        detail: (
          <>
            <bdi>{job.client.name}</bdi> · <DisplayCode item={b} />
          </>
        ),
        kind: 'bids',
        id: b.publicCode ?? b.id,
      });
    if (b.booking?.bidId === b.id)
      events.push({
        date: b.booking.createdAt,
        icon: CalendarDays,
        label: ar ? 'إنشاء الحجز' : 'Booking created',
        detail: (
          <>
            <bdi>{b.provider.name}</bdi> · <DisplayCode item={b.booking} />
          </>
        ),
        kind: 'bids',
        id: b.publicCode ?? b.id,
      });
  }
  for (const c of chats)
    events.push({
      date: c.createdAt,
      icon: MessagesSquare,
      label: ar ? 'بدء المحادثة' : 'Conversation started',
      detail: (
        <>
          <bdi>{c.provider.name}</bdi> · <DisplayCode item={c} />
        </>
      ),
      kind: 'chats',
      id: c.publicCode ?? c.id,
    });
  for (const d of cases)
    events.push({
      date: d.createdAt,
      icon: Scale,
      label: ar ? 'فتح نزاع' : 'Dispute opened',
      detail: d.reason,
      kind: 'cases',
      id: d.publicCode ?? d.id,
    });
  return (
    <>
      {job.events.length >= 100 && (
        <div className="banner">
          {ar ? 'يعرض السجل حتى 100 حدث من تغييرات الطلب.' : 'Up to 100 request changes are shown.'}
        </div>
      )}
      <div className="timeline">
        {events
          .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
          .map(({ date, icon: Icon, label, detail, kind, id }, index) => (
            <Jump key={index} kind={kind} id={id} variant="event">
              <span className="timeicon">
                <Icon size={19} aria-hidden />
              </span>
              <span className="stack">
                <b>{label}</b>
                <small>{detail}</small>
              </span>
              <Stamp value={date} />
            </Jump>
          ))}
      </div>
    </>
  );
}
