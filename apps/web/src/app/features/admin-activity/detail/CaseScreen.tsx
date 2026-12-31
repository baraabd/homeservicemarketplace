import { useState } from 'react';
import { BookmarkCheck, NotebookPen } from 'lucide-react';
import type { ActivityCase } from '@homeservicemarketplace/contracts';
import { ReviewBanner } from '../../admin-provider-review/components/ReviewPrimitives';
import { requestStatus } from '../../admin-provider-review/api';
import { activityLabel } from '../activity-labels';
import { useRecord, useDetail, useRelated } from './detail-data';
import {
  ChatLink,
  Failed,
  Facts,
  Heading,
  Jump,
  Panel,
  Parties,
  Pending,
  RelationStatus,
  RequestActions,
  Stamp,
  State,
} from './DetailPrimitives';
import { AcceptedBid } from './RequestScreen';
import { useCaseReview } from './use-case-review';

function ReviewNotes({ id }: { id: string }) {
  const { ar, summary } = useDetail();
  const { query, data, write, writing, failed } = useCaseReview(id);
  const [body, setBody] = useState('');
  const [saved, setSaved] = useState(false);
  if (query.isError)
    return <Failed forbidden={requestStatus(query.error) === 403} retry={query.refetch} />;
  if (!data) return <Pending />;
  return (
    <>
      {summary.canReadMessages &&
        data.pins.map((pin) => (
          <Jump key={pin.messageId} kind="chats" id={pin.conversationId} variant="ax-node">
            <BookmarkCheck aria-hidden size={18} />
            <span>
              {ar ? 'مرجع رسالة محمي' : 'Protected message reference'} · <bdi>{pin.messageId}</bdi>
              <small>
                <bdi>{pin.authorName}</bdi> · <Stamp date={pin.createdAt} />
              </small>
              <small>
                {ar
                  ? 'افتح المحادثة واطلب الاطلاع على الرسائل.'
                  : 'Open the conversation and request access to the messages.'}
              </small>
            </span>
          </Jump>
        ))}
      {!data.notesAvailable ? (
        <ReviewBanner tone="warning">
          {ar
            ? 'الملاحظات غير متاحة حتى يُهيّأ تشفير النزاعات على الخادم.'
            : 'Notes require dispute encryption to be configured on the server.'}
        </ReviewBanner>
      ) : (
        data.notes.map((note) => (
          <article key={note.id} className="ax-note">
            <div className="ax-between">
              <bdi>{note.authorName}</bdi>
              <Stamp date={note.createdAt} />
            </div>
            <p className="ax-text" dir="auto">
              {note.body}
            </p>
          </article>
        ))
      )}
      {!data.notes.length && !data.pins.length && data.notesAvailable && (
        <p className="ar-muted">
          {ar ? 'لم تُسجّل ملاحظات أو مراجع بعد.' : 'No review notes or references yet.'}
        </p>
      )}
      {data.canWrite && data.notesAvailable && (
        <form
          className="ax-stack"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!body.trim() || writing) return;
            setSaved(false);
            if (await write({ body: body.trim() })) {
              setBody('');
              setSaved(true);
            }
          }}
        >
          <label className="ax-field">
            <span>{ar ? 'ملاحظة داخلية' : 'Internal note'}</span>
            <textarea
              className="ar-input"
              dir="auto"
              maxLength={1000}
              rows={3}
              required
              value={body}
              disabled={writing}
              placeholder={
                ar
                  ? 'للمراجعين فقط. استخدم التثبيت للإشارة إلى رسالة خاصة.'
                  : 'Reviewers only. Pin a message to reference private content.'
              }
              onChange={(event) => {
                setBody(event.target.value);
                setSaved(false);
              }}
            />
          </label>
          <div className="ax-between">
            <bdi className="ar-muted">{body.length} / 1000</bdi>
            <button
              className="ar-button ar-button-primary"
              type="submit"
              disabled={writing || !body.trim()}
            >
              <NotebookPen size={18} aria-hidden />
              {ar ? 'حفظ الملاحظة' : 'Save note'}
            </button>
          </div>
          {saved && <p role="status">{ar ? 'حُفظت الملاحظة.' : 'Note saved.'}</p>}
        </form>
      )}
      {!data.canWrite && (
        <p className="ar-muted">{ar ? 'هذه المراجعة للقراءة فقط.' : 'This review is read-only.'}</p>
      )}
      {failed && (
        <ReviewBanner role="alert" tone="danger">
          {ar
            ? 'تعذّر حفظ الملاحظة. راجع الصلاحيات وحالة النزاع.'
            : 'Could not save this note. Check your permissions and the dispute status.'}
        </ReviewBanner>
      )}
    </>
  );
}

export function CaseScreen({ item }: { item: ActivityCase }) {
  const { ar, lang } = useDetail();
  const { request, provider, booking } = item;
  const bid = useRecord('bids', booking.bidId);
  const chats = useRelated('chats', request.id, provider.providerId);
  const related = chats.items.filter(
    (c) =>
      provider.providerId &&
      c.provider.providerId === provider.providerId &&
      (!c.bookingId || c.bookingId === booking.id),
  );
  const accepted = bid.data;
  return (
    <>
      <Heading
        id={item.id}
        title={item.reason || (ar ? 'ملف النزاع' : 'Dispute')}
        actions={<RequestActions id={request.id} />}
      >
        <State value={item.status} /> {request.service}
      </Heading>
      <Panel>
        <Parties client={request.client} provider={provider} />
        <Facts
          items={[
            [ar ? 'الأولوية' : 'Priority', activityLabel(item.priority, lang)],
            [ar ? 'تاريخ فتح النزاع' : 'Opened', <Stamp date={item.createdAt} />],
            [ar ? 'الحجز' : 'Booking', <bdi>{booking.id}</bdi>],
          ]}
        />
        {item.description && (
          <p dir="auto" className="ax-text">
            {item.description}
          </p>
        )}
        {bid.isError ? (
          <Failed retry={bid.refetch} />
        ) : !accepted || bid.isFetching ? (
          <Pending />
        ) : accepted.request.id === request.id &&
          accepted.booking?.id === booking.id &&
          accepted.provider.providerId === provider.providerId ? (
          <>
            <AcceptedBid bid={accepted} />
            {accepted.note && (
              <p className="ax-text" dir="auto">
                {accepted.note}
              </p>
            )}
          </>
        ) : (
          <Failed />
        )}
      </Panel>
      <Panel
        title={ar ? 'محادثات طرفي النزاع' : 'Conversations between the parties'}
        action={
          <Jump kind="requests" id={request.id} tab="timeline">
            {ar ? 'التسلسل الزمني' : 'Timeline'}
          </Jump>
        }
      >
        {related.map((c) => (
          <ChatLink key={c.id} chat={c} />
        ))}
        <RelationStatus
          source={{ ...chats, items: related }}
          label={ar ? 'المحادثات' : 'Conversations'}
          empty={
            ar ? 'لا توجد محادثة مرتبطة بالطرفين.' : 'No conversations linked to these parties.'
          }
        />
      </Panel>
      <Panel title={ar ? 'ملاحظات المراجعة والرسائل المثبتة' : 'Review notes and pinned messages'}>
        <ReviewNotes id={item.id} />
      </Panel>
    </>
  );
}
