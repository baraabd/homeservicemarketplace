import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import * as Tabs from '@radix-ui/react-tabs';
import { BadgeCheck } from 'lucide-react';
import type { ActivityBid, ActivityRequest } from '@homeservicemarketplace/contracts';
import { activityLabel } from '../activity-labels';
import { useDetail, useRelated } from './detail-data';
import {
  Amount,
  ChatLink,
  DisputeLink,
  Facts,
  Heading,
  Jump,
  Panel,
  Parties,
  Person,
  RelationStatus,
  RequestActions,
  Stamp,
  State,
} from './DetailPrimitives';
import { BidLink, CompareBids, RequestMap, RequestTimeline } from './RequestViews';

export function AcceptedBid({ bid, link = true }: { bid: ActivityBid; link?: boolean }) {
  const { ar } = useDetail();
  return (
    <div className="ax-award">
      <BadgeCheck aria-hidden size={24} />
      <div>
        <strong>
          {ar ? 'اختار العميل عرض ' : 'The customer chose the bid from '}
          <Person person={bid.provider} /> · <Amount bid={bid} />
        </strong>
        {bid.booking ? (
          <div className="ax-line">
            {ar ? 'الحجز' : 'Booking'}
            <State value={bid.booking.status} /> <Stamp date={bid.booking.createdAt} />
          </div>
        ) : (
          <p>{ar ? 'لا يوجد حجز مرتبط بهذا العرض.' : 'No booking is linked to this bid.'}</p>
        )}
      </div>
      {link && (
        <Jump kind="bids" id={bid.id}>
          {ar ? 'تفاصيل العرض' : 'Bid details'}
        </Jump>
      )}
    </div>
  );
}

export function RequestScreen({
  job,
  map,
  tab,
}: {
  job: ActivityRequest;
  map: boolean;
  tab?: string;
}) {
  const { ar, summary } = useDetail();
  const code = isValidEntityCode(job.publicCode, 'serviceRequest') ? job.publicCode : undefined;
  const bids = useRelated('bids', job.id);
  const chats = useRelated('chats', job.id);
  const cases = useRelated('cases', job.id);
  const labels = {
    bids: ar ? 'العروض' : 'Bids',
    chats: ar ? 'المحادثات' : 'Conversations',
    cases: ar ? 'النزاعات' : 'Disputes',
  };
  const graph = {
    job,
    bids: job.winner
      ? [job.winner, ...bids.items.filter((b) => b.id !== job.winner?.id)]
      : bids.items,
    chats: chats.items,
    cases: cases.items,
  };
  const progress = (
    <>
      <RelationStatus source={bids} label={labels.bids} />
      <RelationStatus source={chats} label={labels.chats} />
      <RelationStatus source={cases} label={labels.cases} />
    </>
  );
  const details = <State value={job.status} />;
  if (map)
    return (
      <>
        <Heading
          publicCode={code}
          title={ar ? 'خريطة الطلب' : 'Request map'}
          actions={<RequestActions id={code ?? job.id} hide="map" />}
        >
          {job.service} {details}
        </Heading>
        <Panel>
          {progress}
          {!bids.pending && !chats.pending && <RequestMap {...graph} />}
        </Panel>
      </>
    );
  const tabs = [
    { key: 'bids', label: labels.bids, count: bids.total ?? job.bidCount },
    ...(job.bidCount > 1 ? [{ key: 'compare', label: ar ? 'مقارنة العروض' : 'Compare bids' }] : []),
    { key: 'chats', label: labels.chats, count: chats.total },
    { key: 'timeline', label: ar ? 'التسلسل الزمني' : 'Timeline' },
    ...(summary.canReadCases ? [{ key: 'cases', label: labels.cases, count: cases.total }] : []),
  ];
  return (
    <>
      <Heading
        publicCode={code}
        title={job.service}
        actions={<RequestActions id={code ?? job.id} hide="requests" />}
      >
        {details}
      </Heading>
      <Panel>
        <Facts
          items={[
            [ar ? 'صاحب الطلب' : 'Requested by', <Person person={job.client} />],
            [ar ? 'المدينة' : 'City', job.city],
            [ar ? 'تاريخ النشر' : 'Published', <Stamp date={job.createdAt} />],
            [
              ar ? 'المهني المختار' : 'Selected professional',
              job.winner ? (
                <Person person={job.winner.provider} />
              ) : ar ? (
                'لم يُختَر مهني'
              ) : (
                'No selection'
              ),
            ],
          ]}
        />
        {job.description && (
          <p className="ax-text" dir="auto">
            {job.description}
          </p>
        )}
        {job.invited && (
          <p>
            {ar ? 'وُجّه الطلب إلى ' : 'Invited professional '}
            <Person person={job.invited} />
          </p>
        )}
        {job.winner && <AcceptedBid bid={job.winner} />}
      </Panel>
      <Tabs.Root
        className="ar-card ax-tabs"
        dir={ar ? 'rtl' : 'ltr'}
        defaultValue={tabs.some((t) => t.key === tab) ? tab : 'bids'}
      >
        <Tabs.List aria-label={ar ? 'سجلات الطلب' : 'Request records'}>
          {tabs.map((t) => (
            <Tabs.Trigger key={t.key} value={t.key}>
              {t.label}
              {t.count != null && <span>{t.count}</span>}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="bids">
          {graph.bids.map((b) => (
            <BidLink key={b.id} bid={b} />
          ))}
          <RelationStatus
            label={labels.bids}
            source={bids}
            empty={
              !job.winner ? (ar ? 'لم يُقدَّم أي عرض بعد.' : 'No bids submitted yet.') : undefined
            }
          />
        </Tabs.Content>
        <Tabs.Content value="compare">
          {progress}
          <CompareBids {...graph} />
        </Tabs.Content>
        <Tabs.Content value="chats">
          {chats.items.map((c) => (
            <ChatLink key={c.id} chat={c} />
          ))}
          <RelationStatus
            label={labels.chats}
            source={chats}
            empty={
              ar ? 'لا توجد محادثات مرتبطة بالطلب.' : 'No conversations linked to this request.'
            }
          />
        </Tabs.Content>
        <Tabs.Content value="timeline">
          {progress}
          <RequestTimeline {...graph} />
        </Tabs.Content>
        {summary.canReadCases && (
          <Tabs.Content value="cases">
            {cases.items.map((d) => (
              <DisputeLink key={d.id} item={d} />
            ))}
            <RelationStatus
              label={labels.cases}
              source={cases}
              empty={ar ? 'لا توجد نزاعات مرتبطة بالطلب.' : 'No disputes linked to this request.'}
            />
          </Tabs.Content>
        )}
      </Tabs.Root>
    </>
  );
}

export function BidScreen({ bid }: { bid: ActivityBid }) {
  const { ar, lang } = useDetail();
  const { provider, request } = bid;
  const chats = useRelated('chats', request.id, provider.providerId);
  const cases = useRelated('cases', request.id, provider.providerId);
  const matching = chats.items.filter(
    (c) =>
      provider.providerId &&
      c.provider.providerId === provider.providerId &&
      (!c.bookingId || c.bookingId === bid.booking?.id),
  );
  return (
    <>
      <Heading
        title={ar ? 'تفاصيل العرض' : 'Bid details'}
        actions={<RequestActions id={request.id} />}
      >
        {request.service}
      </Heading>
      <Panel>
        <Parties client={request.client} provider={provider} />
        <Facts
          items={[
            [ar ? 'القيمة' : 'Amount', <Amount bid={bid} />],
            [ar ? 'التسعير' : 'Pricing', activityLabel(bid.pricingType, lang)],
            [ar ? 'تاريخ التقديم' : 'Submitted', <Stamp date={bid.createdAt} />],
            [ar ? 'حالة العرض' : 'Bid status', <State value={bid.status} />],
          ]}
        />
        {bid.note && (
          <div>
            <h2 className="ar-heading">{ar ? 'نص العرض' : 'Bid note'}</h2>
            <p dir="auto" className="ax-text">
              {bid.note}
            </p>
          </div>
        )}
        {bid.status === 'ACCEPTED' && <AcceptedBid bid={bid} link={false} />}
        {cases.items
          .filter((d) => d.booking.bidId === bid.id)
          .map((d) => (
            <DisputeLink key={d.id} item={d} />
          ))}
        <RelationStatus label={ar ? 'النزاعات' : 'Disputes'} source={cases} />
      </Panel>
      <Panel title={ar ? 'محادثات الطرفين حول الطلب' : 'Conversations between both parties'}>
        {matching.map((c) => (
          <ChatLink key={c.id} chat={c} />
        ))}
        <RelationStatus
          label={ar ? 'المحادثات' : 'Conversations'}
          source={{ ...chats, items: matching }}
          empty={ar ? 'لا توجد محادثة مرتبطة بهذا العرض.' : 'No conversations linked to this bid.'}
        />
      </Panel>
    </>
  );
}
