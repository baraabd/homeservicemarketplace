import * as Tabs from '@radix-ui/react-tabs';
import { BadgeCheck } from 'lucide-react';
import { useLocation, useSearchParams } from 'react-router';
import type {
  ActivityBid,
  ActivityRequest,
  ActivityDraft,
  ActivityCase,
} from '@homeservicemarketplace/contracts';
import { linksConversation } from './request-model';
import { activityLabel } from '../activity-labels';
import { ActivityTable } from '../ActivityTable';
import { PersonLink, Stamp, Status } from '../primitives';
import { useDetail, useRelated } from './detail-data';
import {
  Amount,
  DisputeLink,
  DisplayCode,
  Facts,
  Heading,
  Jump,
  Panel,
  Parties,
  RelationStatus,
  RequestActions,
} from './DetailPrimitives';
import { CompareBids, RequestMap, RequestTimeline } from './RequestViews';

export function AcceptedBid({
  bid,
  mode,
  disputes = [],
}: {
  bid: ActivityBid;
  mode: 'request' | 'bid' | 'case';
  disputes?: ActivityCase[];
}) {
  const { ar } = useDetail();
  const booking = bid.booking?.bidId === bid.id ? bid.booking : null;
  const acceptedAt = bid.acceptedAt ?? booking?.createdAt;
  const icon = <BadgeCheck aria-hidden size={23} />;
  return (
    <div className="award">
      {mode === 'request' ? <span className="stamp green">{icon}</span> : icon}
      <div className="stack">
        <b>
          {mode === 'case' ? (
            <>
              {ar ? 'العرض المقبول' : 'Accepted bid'} · <Amount bid={bid} />
            </>
          ) : mode === 'bid' ? (
            ar ? (
              'وافق العميل على هذا العرض'
            ) : (
              'The customer accepted this bid'
            )
          ) : (
            <>
              {ar ? 'اختار العميل عرض ' : 'The customer chose the bid from '}
              <bdi>{bid.provider.name}</bdi>
              {ar ? ' بمبلغ ' : ' for '}
              <Amount bid={bid} />
            </>
          )}
        </b>
        {mode === 'case' ? (
          <p dir="auto">{bid.note || '—'}</p>
        ) : (
          <small>
            {acceptedAt && (
              <>
                <Stamp value={acceptedAt} full={mode === 'bid'} /> ·{' '}
              </>
            )}
            {booking ? (
              <>
                {ar ? 'الحجز' : 'Booking'} <DisplayCode item={booking} />
              </>
            ) : ar ? (
              'بانتظار إنشاء الحجز'
            ) : (
              'Awaiting booking'
            )}
          </small>
        )}
      </div>
      {mode === 'bid' ? (
        disputes.map((item) => <DisputeLink item={item} key={item.id} />)
      ) : (
        <Jump kind="bids" id={bid.publicCode ?? bid.id} variant="btn small">
          {ar ? 'تفاصيل العرض' : 'Bid details'}
        </Jump>
      )}
    </div>
  );
}

export function RequestFacts({ job }: { job: ActivityRequest | ActivityDraft }) {
  const { ar } = useDetail();
  const isDraft = 'updatedAt' in job;
  return (
    <Facts
      items={[
        [ar ? 'صاحب الطلب' : 'Requested by', <PersonLink person={job.client} />],
        [
          ar ? 'الخدمة والمدينة' : 'Service and city',
          [job.service, job.city].filter(Boolean).join(' · '),
        ],
        isDraft
          ? [ar ? 'حفظ المسودة' : 'Draft saved', <Stamp value={job.updatedAt} />]
          : [ar ? 'تاريخ النشر' : 'Published', <Stamp value={job.createdAt} />],
        isDraft
          ? [ar ? 'حالة النشر' : 'Publication', ar ? 'غير منشور' : 'Not published']
          : [
              ar ? 'المهني المختار' : 'Selected professional',
              job.winner ? (
                <PersonLink person={job.winner.provider} sub={<DisplayCode item={job.winner} />} />
              ) : ar ? (
                'لم يُختَر مهني بعد'
              ) : (
                'No selection yet'
              ),
            ],
      ]}
    />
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
  const [, setParams] = useSearchParams();
  const location = useLocation();
  const bids = useRelated('bids', job);
  const chats = useRelated('chats', job);
  const cases = useRelated('cases', job);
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
  const title = job.title || job.service;
  if (map)
    return (
      <>
        <Heading
          title={ar ? 'خريطة الطلب' : 'Request map'}
          actions={<RequestActions request={job} hide="map" />}
        >
          {title} · <DisplayCode item={job} />
        </Heading>
        <Panel>
          {progress}
          {!bids.pending && !chats.pending && !bids.failed && !chats.failed && (
            <RequestMap {...graph} />
          )}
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
  const requested = new URLSearchParams(location.search).get('tab') ?? tab;
  const active = tabs.find((t) => t.key === requested)?.key ?? 'bids';
  return (
    <>
      <Heading
        title={title}
        actions={
          <>
            {cases.items.map((item) => (
              <DisputeLink key={item.id} item={item} />
            ))}
            <RequestActions request={job} hide="requests" />
          </>
        }
      >
        <DisplayCode item={job} /> · <Status value={job.status} />
      </Heading>
      <Panel>
        <RequestFacts job={job} />
        <div className="summary">
          {job.description && <p dir="auto">{job.description}</p>}
          {job.invited && (
            <div>
              {ar ? 'وُجّه الطلب إلى ' : 'Invited professional '}
              <PersonLink person={job.invited} size="sm" sub={null} />
            </div>
          )}
        </div>
        {job.winner && <AcceptedBid bid={job.winner} mode="request" />}
      </Panel>
      <Tabs.Root
        className="panel"
        dir={ar ? 'rtl' : 'ltr'}
        value={active}
        onValueChange={(selected) => {
          const params = new URLSearchParams(location.search);
          params.set('tab', selected);
          setParams(params, { replace: true, state: location.state, preventScrollReset: true });
        }}
      >
        <Tabs.List className="tabs" aria-label={ar ? 'سجلات الطلب' : 'Request records'}>
          {tabs.map((t) => (
            <Tabs.Trigger key={t.key} value={t.key} className={t.key === active ? 'btn on' : 'btn'}>
              {t.label}
              {t.count != null && <span>{t.count}</span>}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="bids">
          {!!graph.bids.length && <ActivityTable section="bids" rows={graph.bids} />}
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
          {!!chats.items.length && <ActivityTable section="chats" rows={chats.items} />}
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
            {!!cases.items.length && <ActivityTable section="cases" rows={cases.items} />}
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
  const chats = useRelated('chats', request, provider);
  const cases = useRelated('cases', request, provider);
  const matching = chats.items.filter((room) => linksConversation(room, bid));
  const disputes = cases.items.filter(
    (d) => d.booking.bidId === bid.id && d.booking.id === bid.booking?.id,
  );
  return (
    <>
      <Heading
        title={
          <>
            {ar ? 'تفاصيل العرض' : 'Bid details'} <DisplayCode item={bid} />
          </>
        }
        actions={<RequestActions request={request} />}
      >
        {request.title || request.service}
      </Heading>
      <Panel>
        <Parties client={request.client} provider={provider} />
        <Facts
          items={[
            [
              ar ? 'قيمة العرض' : 'Amount',
              <b>
                <Amount bid={bid} />
              </b>,
            ],
            [ar ? 'طريقة التسعير' : 'Pricing', activityLabel(bid.pricingType, lang)],
            [ar ? 'تقديم العرض' : 'Submitted', <Stamp value={bid.createdAt} />],
            [ar ? 'قرار العرض' : 'Bid status', <Status value={bid.status} />],
          ]}
        />
        <div className="pad bodytext">
          <h2>{ar ? 'نص العرض' : 'Bid note'}</h2>
          <p dir="auto">{bid.note || '—'}</p>
        </div>
        {(bid.status === 'ACCEPTED' || bid.booking?.bidId === bid.id) && (
          <AcceptedBid bid={bid} mode="bid" disputes={disputes} />
        )}
        <RelationStatus label={ar ? 'النزاعات' : 'Disputes'} source={cases} />
      </Panel>
      <Panel title={ar ? 'محادثات الطرفين حول الطلب' : 'Conversations between both parties'}>
        {!!matching.length && <ActivityTable section="chats" rows={matching} />}
        <RelationStatus
          label={ar ? 'المحادثات' : 'Conversations'}
          source={{ ...chats, items: matching }}
          empty={ar ? 'لا توجد محادثة مرتبطة بهذا العرض.' : 'No conversations linked to this bid.'}
        />
      </Panel>
    </>
  );
}
