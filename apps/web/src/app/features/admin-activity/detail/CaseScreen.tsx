import { useState } from 'react';
import { BookmarkCheck, NotebookPen, Plus, RefreshCw } from 'lucide-react';
import type { ActivityCase } from '@homeservicemarketplace/contracts';
import { requestStatus } from '../../admin-provider-review/api';
import { linksConversation } from './request-model';
import { activityLabel } from '../activity-labels';
import { ActivityTable } from '../ActivityTable';
import { Modal, Stamp, Status } from '../primitives';
import { useRecord, useDetail, useRelated } from './detail-data';
import {
  DisplayCode,
  Failed,
  Heading,
  Jump,
  Panel,
  Parties,
  Pending,
  RelationStatus,
  RequestActions,
} from './DetailPrimitives';
import { AcceptedBid } from './RequestScreen';
import { useCaseReview } from './use-case-review';

function ReviewNotes({ id }: { id: string }) {
  const { ar, summary } = useDetail();
  const { query, data, write, writing, failed } = useCaseReview(id);
  const [dialog, setDialog] = useState(false);
  const [body, setBody] = useState('');
  const [saved, setSaved] = useState(false);
  const title = ar ? 'ملاحظات المراجعة والرسائل المثبتة' : 'Review notes and pinned messages';
  if (query.isError)
    return (
      <Panel title={title}>
        <Failed forbidden={requestStatus(query.error) === 403} retry={query.refetch} />
      </Panel>
    );
  if (!data)
    return (
      <Panel title={title}>
        <Pending />
      </Panel>
    );
  const writable = data.canWrite && data.notesAvailable;
  const pins = summary.canReadMessages ? data.pins : [];
  const notes = data.notesAvailable ? data.notes : [];
  const close = () => {
    if (writing) return;
    setBody('');
    setDialog(false);
  };
  return (
    <Panel
      title={title}
      action={
        writable && (
          <button
            className="btn small"
            type="button"
            aria-haspopup="dialog"
            disabled={writing}
            onClick={() => {
              setSaved(false);
              setDialog(true);
            }}
          >
            <Plus size={18} aria-hidden />
            {ar ? 'ملاحظة داخلية' : 'Internal note'}
          </button>
        )
      }
    >
      {pins.length || notes.length ? (
        <div className="pad memos">
          {pins.map((pin) => (
            <Jump
              key={pin.messageId}
              kind="chats"
              id={pin.conversationCode ?? pin.conversationId}
              variant="node evidence"
            >
              <BookmarkCheck aria-hidden size={19} />
              <span className="stack">
                <b>
                  <bdi>{pin.authorName}</bdi> · <Stamp value={pin.createdAt} />
                </b>
                <span>
                  {ar
                    ? 'مرجع محمي · افتح المحادثة لطلب الاطلاع'
                    : 'Protected reference · open the conversation to request access'}
                  {pin.conversationCode && (
                    <>
                      {' '}
                      ·{' '}
                      <bdi className="code" dir="ltr">
                        {pin.conversationCode}
                      </bdi>
                    </>
                  )}
                </span>
              </span>
            </Jump>
          ))}
          {notes.map((note) => (
            <article key={note.id} className="memo">
              <small>
                {ar ? 'ملاحظة داخلية' : 'Internal note'} · <bdi>{note.authorName}</bdi> ·{' '}
                <Stamp value={note.createdAt} />
              </small>
              <p dir="auto">{note.body}</p>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty">
          <span className="stamp gray">
            <NotebookPen size={24} aria-hidden />
          </span>
          <b>
            {data.notesAvailable
              ? ar
                ? 'لا توجد ملاحظات بعد'
                : 'No review notes yet'
              : ar
                ? 'لا توجد رسائل مثبّتة'
                : 'No pinned messages'}
          </b>
          {writable ? (
            <p>
              {ar
                ? 'ثبّت رسالة من محادثة طرفي النزاع أو أضف ملاحظة داخلية.'
                : 'Pin a message from the conversation or add an internal note.'}
            </p>
          ) : (
            <button type="button" className="btn" onClick={() => void query.refetch()}>
              <RefreshCw aria-hidden size={18} />
              {ar ? 'إعادة التحميل' : 'Reload'}
            </button>
          )}
        </div>
      )}
      {!data.notesAvailable ? (
        <div className="banner">
          {ar
            ? 'الملاحظات غير متاحة حتى يُهيّأ تشفير النزاعات على الخادم.'
            : 'Notes require dispute encryption to be configured on the server.'}
        </div>
      ) : (
        !data.canWrite && (
          <div className="banner">
            {ar ? 'هذه المراجعة للقراءة فقط.' : 'This review is read-only.'}
          </div>
        )
      )}
      {dialog && writable && (
        <Modal title={ar ? 'إضافة ملاحظة داخلية' : 'Add an internal note'} onClose={close}>
          <form
            aria-busy={writing}
            onSubmit={async (event) => {
              event.preventDefault();
              if (!body.trim() || writing) return;
              if (await write({ body: body.trim() })) {
                setBody('');
                setSaved(true);
                setDialog(false);
              }
            }}
          >
            <label className="field">
              <span>{ar ? 'ملاحظة المراجعة' : 'Internal note'}</span>
              <textarea
                dir="auto"
                maxLength={1000}
                rows={5}
                required
                value={body}
                disabled={writing}
                placeholder={
                  ar
                    ? 'اكتب خلاصة المراجعة دون معلومات شخصية.'
                    : 'Summarize the review without personal information.'
                }
                onChange={(event) => setBody(event.target.value)}
              />
            </label>
            <p className="formsub">
              {ar
                ? 'للمراجعين فقط. استخدم التثبيت للإشارة إلى رسالة خاصة.'
                : 'For reviewers only. Use pins to refer to private content.'}{' '}
              <bdi>{body.length} / 1000</bdi>
            </p>
            {failed && (
              <div role="alert" className="banner">
                {ar
                  ? 'تعذّر حفظ الملاحظة. راجع الصلاحيات وحالة النزاع.'
                  : 'Could not save this note. Check your permissions and the dispute status.'}
              </div>
            )}
            <div className="formfoot">
              <button type="button" className="btn" disabled={writing} onClick={close}>
                {ar ? 'إلغاء' : 'Cancel'}
              </button>
              <button className="btn primary" type="submit" disabled={writing || !body.trim()}>
                {writing
                  ? ar
                    ? 'جارٍ الحفظ…'
                    : 'Saving…'
                  : failed
                    ? ar
                      ? 'إعادة المحاولة'
                      : 'Try again'
                    : ar
                      ? 'حفظ الملاحظة'
                      : 'Save note'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {saved && (
        <p className="banner" role="status">
          {ar ? 'حُفظت الملاحظة.' : 'Note saved.'}
        </p>
      )}
    </Panel>
  );
}

export function CaseScreen({ item }: { item: ActivityCase }) {
  const { ar, lang } = useDetail();
  const { request, provider, booking } = item;
  const bid = useRecord('bids', booking.bidId);
  const chats = useRelated('chats', request, provider);
  const related = chats.items.filter((room) => linksConversation(room, item));
  const accepted = bid.data;
  return (
    <>
      <Heading
        title={
          <>
            {ar ? 'النزاع' : 'Dispute'} <DisplayCode item={item} />
          </>
        }
        actions={<RequestActions request={request} />}
      >
        {item.reason}
      </Heading>
      <Panel>
        <Parties client={request.client} provider={provider} />
        <div className="pad bodytext">
          <div className="flex wrap">
            <Status value={item.status} />
            <span
              className={'pill ' + (['HIGH', 'URGENT'].includes(item.priority) ? 'red' : 'gray')}
            >
              {ar ? 'أولوية ' : 'Priority '}
              {activityLabel(item.priority, lang)}
            </span>
            <Stamp value={item.createdAt} />
          </div>
          {item.description && <p dir="auto">{item.description}</p>}
        </div>
        {bid.isError ? (
          <Failed retry={bid.refetch} />
        ) : !accepted || bid.isFetching ? (
          <Pending />
        ) : provider.providerId &&
          accepted.request.id === request.id &&
          accepted.booking?.id === booking.id &&
          accepted.booking.bidId === booking.bidId &&
          accepted.provider.id === provider.id &&
          accepted.provider.providerId === provider.providerId ? (
          <AcceptedBid bid={accepted} mode="case" />
        ) : (
          <Failed retry={bid.refetch} />
        )}
      </Panel>
      <Panel
        title={ar ? 'محادثات طرفي النزاع' : 'Conversations between the parties'}
        action={
          <Jump
            kind="requests"
            id={request.publicCode ?? request.id}
            tab="timeline"
            variant="btn small"
          >
            {ar ? 'التسلسل الزمني' : 'Timeline'}
          </Jump>
        }
      >
        {!!related.length && <ActivityTable section="chats" rows={related} />}
        <RelationStatus
          source={{ ...chats, items: related }}
          label={ar ? 'المحادثات' : 'Conversations'}
          empty={
            ar ? 'لا توجد محادثة مرتبطة بالطرفين.' : 'No conversations linked to these parties.'
          }
        />
      </Panel>
      <ReviewNotes id={item.id} />
    </>
  );
}
