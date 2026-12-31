import { useState } from 'react';
import { Bookmark, BookmarkCheck, Image, LockKeyhole, Search, ShieldCheck } from 'lucide-react';
import type {
  ActivityAccessReason,
  ActivityCase,
  ActivityChat,
  ActivityChatRead,
  ActivityDraft,
} from '@homeservicemarketplace/contracts';
import { normalizeDecimalDigits } from '@/lib/normalize-decimal-digits';
import { ReviewBanner } from '../../admin-provider-review/components/ReviewPrimitives';
import { activityLabel } from '../activity-labels';
import { useDetail, useRelated } from './detail-data';
import {
  DisputeLink,
  Facts,
  Heading,
  Panel,
  Parties,
  Person,
  RelationStatus,
  RequestActions,
  Stamp,
  State,
} from './DetailPrimitives';
import { BidLink } from './RequestViews';
import { useProtectedRead } from './use-protected-read';
import { useCaseReview } from './use-case-review';

type Reader = ReturnType<typeof useProtectedRead>;

function ReasonForm({ reader, cases }: { reader: Reader; cases: ActivityCase[] }) {
  const { ar } = useDetail();
  const [reason, setReason] = useState<ActivityAccessReason | ''>('');
  const [reference, setReference] = useState('');
  const dispute = reason === 'DISPUTE';
  const support = reason === 'SUPPORT';
  const clean = normalizeDecimalDigits(reference.trim()).replace(/^#/, '');
  const valid = dispute
    ? cases.some((d) => d.id === clean)
    : /^[a-zA-Z0-9_-]{3,96}$/.test(clean) || (support && /^[1-9]\d?$/.test(clean));
  return (
    <form
      className="ax-reason"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && reason) reader.unlock({ reason, reference: clean });
      }}
    >
      <label className="ax-field">
        {ar ? 'سبب الاطلاع' : 'Reason for access'}
        <select
          required
          disabled={reader.busy}
          className="ar-input"
          value={reason}
          onChange={(event) => {
            const next = event.target.value as ActivityAccessReason;
            setReason(next);
            setReference(next === 'DISPUTE' && cases.length === 1 ? cases[0].id : '');
          }}
        >
          <option value="">{ar ? 'اختر السبب' : 'Select a reason'}</option>
          {cases.length > 0 && (
            <option value="DISPUTE">{ar ? 'مراجعة نزاع' : 'Dispute review'}</option>
          )}
          <option value="SUPPORT">{ar ? 'طلب دعم من أحد الطرفين' : 'Support ticket'}</option>
          <option value="SAFETY">{ar ? 'مراجعة بلاغ سلامة' : 'Safety incident'}</option>
        </select>
      </label>
      {dispute ? (
        <label className="ax-field">
          {ar ? 'النزاع المرتبط بالحجز' : 'Related dispute'}
          <select
            required
            disabled={reader.busy}
            className="ar-input"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          >
            <option value="">{ar ? 'اختر النزاع' : 'Choose dispute'}</option>
            {cases.map((d) => (
              <option key={d.id} value={d.id}>
                {d.reason} · {d.id}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label className="ax-field">
          {support
            ? ar
              ? 'رقم تذكرة الدعم'
              : 'Ticket number'
            : ar
              ? 'مرجع المراجعة'
              : 'Review reference'}
          <input
            className="ar-input"
            dir="ltr"
            type="text"
            disabled={!reason || reader.busy}
            maxLength={96}
            required
            autoComplete="off"
            spellCheck={false}
            placeholder={
              support
                ? ar
                  ? 'رقم تذكرة تخصّ أحد الطرفين'
                  : 'Ticket for one of the parties'
                : ar
                  ? 'معرّف البلاغ فقط'
                  : 'Incident ID only'
            }
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
      )}
      <button
        className="ar-button ar-button-primary"
        type="submit"
        disabled={!valid || !reason || reader.busy}
      >
        <LockKeyhole size={17} aria-hidden />
        {reader.busy ? (ar ? 'جارٍ التحقق…' : 'Checking…') : ar ? 'فتح للقراءة' : 'Open for review'}
      </button>
    </form>
  );
}

function Thread({
  reader,
  chat,
  page,
  query,
  caseId,
}: {
  reader: Reader;
  chat: ActivityChat;
  page: ActivityChatRead;
  query: string;
  caseId?: string;
}) {
  const { ar } = useDetail();
  const [term, setTerm] = useState(query);
  const review = useCaseReview(caseId);
  const pinned = new Set(
    review.data?.pins.filter((p) => p.conversationId === chat.id).map((p) => p.messageId),
  );
  return (
    <>
      <form
        role="search"
        className="ax-search"
        onSubmit={(event) => {
          event.preventDefault();
          reader.search(term.trim());
        }}
      >
        <input
          className="ar-input"
          type="search"
          dir="auto"
          maxLength={120}
          autoComplete="off"
          spellCheck={false}
          aria-label={ar ? 'ابحث في نص هذه المحادثة' : 'Search this conversation'}
          placeholder={ar ? 'ابحث في نص هذه المحادثة' : 'Search this conversation'}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
        <button type="submit" disabled={reader.busy} className="ar-button">
          <Search size={16} aria-hidden />
          {ar ? 'بحث' : 'Search'}
        </button>
        {query && (
          <button
            type="button"
            className="ar-button"
            disabled={reader.busy}
            onClick={() => {
              setTerm('');
              reader.search('');
            }}
          >
            {ar ? 'عرض الكل' : 'Show all'}
          </button>
        )}
      </form>
      {review.query.isError && (
        <ReviewBanner tone="warning" role="alert">
          {ar ? 'تعذّر تحميل مراجع النزاع.' : 'Could not load dispute references.'}
        </ReviewBanner>
      )}
      {review.failed && (
        <ReviewBanner tone="danger" role="alert">
          {ar
            ? 'تعذّر تحديث التثبيت. تحقّق من صلاحية الاطلاع وحالة النزاع.'
            : 'Could not update the pin. Check access and dispute status.'}
        </ReviewBanner>
      )}
      {page.nextCursor && (
        <button
          className="ar-button"
          type="button"
          disabled={reader.busy}
          onClick={() => reader.search(query, true)}
        >
          {ar ? 'عرض الرسائل الأقدم' : 'Show older messages'}
        </button>
      )}
      <div role="status" className="ar-muted">
        {reader.busy
          ? ar
            ? 'جارٍ البحث…'
            : 'Searching…'
          : page.items.length
            ? (ar ? 'الرسائل المعروضة' : 'Messages shown') + ' · ' + page.items.length
            : query
              ? ar
                ? 'لا توجد رسائل مطابقة.'
                : 'No matching messages.'
              : ar
                ? 'لا توجد رسائل.'
                : 'No messages.'}
      </div>
      <ol className="ax-thread" aria-busy={reader.busy}>
        {page.items.map((message) => {
          const pro = message.senderRole === 'PROVIDER';
          const sender =
            message.senderRole === 'SYSTEM'
              ? ar
                ? 'النظام'
                : 'System'
              : pro
                ? chat.provider.name + ' · ' + (ar ? 'المهني' : 'Professional')
                : chat.request.client.name + ' · ' + (ar ? 'العميل' : 'Customer');
          const selected = pinned.has(message.id);
          return (
            <li key={message.id} className={pro ? 'ax-pro' : ''}>
              <div className="ax-between">
                <strong>
                  <bdi>{sender}</bdi>
                </strong>
                <Stamp date={message.createdAt} />
              </div>
              <p className="ax-text" dir="auto">
                {message.body}
              </p>
              {message.hasPhoto && (
                <span className="ax-line ar-muted">
                  <Image size={16} aria-hidden />
                  {ar ? 'مرفق صورة محمي' : 'Protected image attachment'}
                </span>
              )}
              {selected && (
                <small>
                  <bdi>{message.id}</bdi>
                </small>
              )}
              {review.data?.canWrite ? (
                <button
                  type="button"
                  className="ax-person"
                  disabled={review.writing}
                  aria-pressed={selected}
                  onClick={() =>
                    void review.write({
                      grantId: page.grantId,
                      conversationId: chat.id,
                      messageId: message.id,
                      pinned: !selected,
                    })
                  }
                >
                  {selected ? (
                    <BookmarkCheck aria-hidden size={16} />
                  ) : (
                    <Bookmark aria-hidden size={16} />
                  )}
                  {selected
                    ? ar
                      ? 'إلغاء التثبيت'
                      : 'Unpin'
                    : ar
                      ? 'تثبيت في النزاع'
                      : 'Pin to dispute'}
                </button>
              ) : (
                selected && (
                  <span className="ax-line">
                    <BookmarkCheck aria-hidden size={16} />
                    {ar ? 'مثبّتة في النزاع' : 'Pinned to dispute'}
                  </span>
                )
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

const issues = {
  expired: [
    'انتهى إذن الاطلاع. اطلب إذنًا جديدًا لمتابعة القراءة.',
    'Access expired. Request a new review to continue.',
  ],
  denied: [
    'تعذّر منح الإذن. تحقق من صلاحياتك وارتباط المرجع بالسجل.',
    'Access denied. Check your permissions and the link to the reference.',
  ],
  invalid: ['تحقّق من مرجع المراجعة وشروط البحث.', 'Check the review reference and search terms.'],
  unavailable: ['تعذّر تحميل المحتوى. حاول مرة أخرى.', 'Could not load this content. Try again.'],
};

function PrivateReader({
  subject,
  cases = [],
}: {
  subject: ActivityChat | ActivityDraft;
  cases?: ActivityCase[];
}) {
  const { ar } = useDetail();
  const chat = 'messageCount' in subject ? subject : null;
  const reader = useProtectedRead(chat ? 'chats' : 'drafts', subject.id);
  const { opened, problem } = reader;
  return (
    <>
      {problem && (
        <ReviewBanner role="alert" tone="warning">
          {issues[problem][ar ? 0 : 1]}
        </ReviewBanner>
      )}
      {!opened ? (
        <div className="ax-locked ax-stack">
          <h2 className="ar-heading ax-line">
            <LockKeyhole size={20} aria-hidden />
            {chat
              ? ar
                ? 'الرسائل محمية'
                : 'Protected messages'
              : ar
                ? 'نص المسودة محمي'
                : 'Protected draft'}
          </h2>
          <p className="ar-muted">
            {ar
              ? 'حدّد سبب الاطلاع ومرجعه. يُسجَّل الإجراء للإدارة ويُفتح هذا السجل وحده للقراءة لمدة 10 دقائق.'
              : 'Enter a reason and reference. This read-only access is logged and limited to this record for 10 minutes.'}
          </p>
          <ReasonForm reader={reader} cases={cases} />
        </div>
      ) : (
        <>
          <div className="ax-between">
            <div className="ax-line">
              <ShieldCheck size={18} aria-hidden />
              {ar ? 'للقراءة فقط · ينتهي الإذن' : 'Read only · expires'}{' '}
              <Stamp date={opened.data.expiresAt} />
            </div>
            <button className="ar-button" type="button" onClick={() => reader.lock()}>
              <LockKeyhole size={16} aria-hidden />
              {ar ? 'إخفاء المحتوى' : 'Lock content'}
            </button>
          </div>
          {opened.kind === 'drafts' ? (
            <>
              <Facts
                items={[
                  [ar ? 'التخصص' : 'Specialty', opened.data.specialty],
                  [ar ? 'نوع العمل' : 'Work type', opened.data.workType],
                ]}
              />
              <p className="ax-text" dir="auto">
                {opened.data.description || (ar ? 'لا يوجد وصف.' : 'No description.')}
              </p>
            </>
          ) : (
            chat && (
              <Thread
                reader={reader}
                chat={chat}
                page={opened.data}
                query={opened.query}
                caseId={opened.caseId}
              />
            )
          )}
        </>
      )}
    </>
  );
}

function Unavailable() {
  const { ar } = useDetail();
  return (
    <ReviewBanner>
      {ar
        ? 'صلاحية الاطلاع على النص الخاص غير متاحة لهذا الحساب.'
        : 'This account cannot view private content.'}
    </ReviewBanner>
  );
}

export function ChatScreen({ chat }: { chat: ActivityChat }) {
  const { summary, lang, ar, viewer } = useDetail();
  const { provider, request } = chat;
  const cases = useRelated('cases', request.id, provider.providerId);
  const bids = useRelated('bids', request.id, provider.providerId);
  const linked = cases.items.filter(
    (c) =>
      provider.providerId &&
      c.provider.providerId === provider.providerId &&
      c.booking.id === chat.bookingId,
  );
  const offers = bids.items.filter(
    (b) =>
      provider.providerId &&
      b.provider.providerId === provider.providerId &&
      (!chat.bookingId || chat.bookingId === b.booking?.id),
  );
  return (
    <>
      <Heading
        id={chat.id}
        title={ar ? 'سجل المحادثة' : 'Conversation'}
        actions={<RequestActions id={request.id} />}
      >
        {request.service} · {activityLabel(chat.association, lang)}
      </Heading>
      <Panel>
        <Parties client={request.client} provider={provider} />
        {offers.map((b) => (
          <BidLink key={b.id} bid={b} />
        ))}
        {linked.map((d) => (
          <DisputeLink key={d.id} item={d} />
        ))}
        <RelationStatus source={cases} label={ar ? 'النزاعات' : 'Disputes'} />
        <RelationStatus source={bids} label={ar ? 'العروض' : 'Bids'} />
        {summary.canReadMessages && viewer !== request.client.id && viewer !== provider.id ? (
          <PrivateReader subject={chat} cases={linked} />
        ) : (
          <Unavailable />
        )}
      </Panel>
    </>
  );
}

export function DraftScreen({ draft }: { draft: ActivityDraft }) {
  const { summary, ar, viewer } = useDetail();
  return (
    <>
      <Heading id={draft.id} title={ar ? 'طلب غير منشور' : 'Unpublished request'}>
        <State value={draft.status} />
      </Heading>
      <Panel>
        <Facts
          items={[
            [ar ? 'صاحب الطلب' : 'Requested by', <Person person={draft.client} />],
            [ar ? 'الخدمة' : 'Service', draft.service],
            [ar ? 'المدينة' : 'City', draft.city],
            [ar ? 'آخر حفظ' : 'Last saved', <Stamp date={draft.updatedAt} />],
          ]}
        />
        {summary.canReadDrafts && viewer !== draft.client.id ? (
          <PrivateReader subject={draft} />
        ) : (
          <Unavailable />
        )}
      </Panel>
    </>
  );
}
