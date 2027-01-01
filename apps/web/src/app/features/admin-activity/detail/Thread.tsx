import { useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Image,
  LockKeyhole,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type {
  ActivityChat,
  ActivityChatRead,
  ActivityChatMessage,
} from '@homeservicemarketplace/contracts';
import { Stamp } from '../primitives';
import { useDetail } from './detail-data';
import { Failed } from './DetailPrimitives';
import { AccessProblem } from './ReasonForm';
import { useCaseReview } from './use-case-review';
import type { useProtectedRead } from './use-protected-read';

interface ThreadProps {
  reader: ReturnType<typeof useProtectedRead>;
  chat: ActivityChat;
  page: ActivityChatRead;
  query: string;
  caseId?: string;
}
const expires = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Damascus',
  hour: '2-digit',
  minute: '2-digit',
});

export function Thread({ reader, chat, page, query, caseId }: ThreadProps) {
  const { ar } = useDetail();
  const [term, setTerm] = useState(query);
  const [older, setOlder] = useState(false);
  const review = useCaseReview(caseId, () => reader.lock('denied'));
  const pinned = new Set(
    review.data?.pins.filter((p) => p.conversationId === chat.id).map((p) => p.messageId),
  );
  const search = (value: string, previous = false) => {
    setOlder(previous);
    reader.search(value, previous);
  };
  const clear = () => {
    setTerm('');
    search('');
  };
  return (
    <>
      <form
        role="search"
        className="chattools"
        aria-busy={reader.busy}
        onSubmit={(event) => {
          event.preventDefault();
          search(term.trim());
        }}
      >
        <div className="search">
          <button type="submit" disabled={reader.busy} aria-label={ar ? 'بحث' : 'Search'}>
            <Search size={20} aria-hidden />
          </button>
          <input
            type="search"
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            aria-label={ar ? 'ابحث في نص هذه المحادثة' : 'Search this conversation'}
            placeholder={ar ? 'ابحث في نص هذه المحادثة' : 'Search this conversation'}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </div>
        {query && (
          <button type="button" className="btn" disabled={reader.busy} onClick={clear}>
            {ar ? 'عرض الكل' : 'Show all'}
          </button>
        )}
        <button className="btn" type="button" onClick={() => reader.lock()}>
          <LockKeyhole size={18} aria-hidden />
          {ar ? 'إخفاء الرسائل' : 'Lock content'}
        </button>
      </form>
      <div className="privacyline">
        <ShieldCheck size={17} aria-hidden />
        {ar ? 'للقراءة فقط · ينتهي الإذن الساعة' : 'Read only · expires at'}{' '}
        {expires.format(new Date(page.expiresAt))} {ar ? 'بتوقيت دمشق' : 'Damascus time'}
      </div>
      <AccessProblem problem={reader.problem} />
      {reader.problem === 'unavailable' && (
        <button
          type="button"
          className="btn"
          disabled={reader.busy}
          onClick={() => search(older ? query : term.trim(), older)}
        >
          <RefreshCw size={18} aria-hidden />
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
      )}
      {review.query.isError && <Failed retry={review.query.refetch} />}
      {review.failed && (
        <div className="banner" role="alert">
          {ar
            ? 'تعذّر تحديث التثبيت. تحقّق من صلاحية الاطلاع وحالة النزاع.'
            : 'Could not update the pin. Check access and dispute status.'}
        </div>
      )}
      <div id="thread" aria-busy={reader.busy}>
        {page.nextCursor && (
          <button
            type="button"
            className="btn"
            disabled={reader.busy}
            onClick={() => search(query, true)}
          >
            {ar ? 'عرض الرسائل الأقدم' : 'Show older messages'}
          </button>
        )}
        <div role="status" className={reader.busy ? 'detail-pending' : 'sr'}>
          {reader.busy
            ? ar
              ? 'جارٍ البحث…'
              : 'Searching…'
            : (ar ? 'الرسائل المعروضة' : 'Messages shown') + ' · ' + page.items.length}
        </div>
        {!page.items.length && !reader.busy && (
          <div className="empty">
            <b>
              {query
                ? ar
                  ? 'لا توجد رسائل مطابقة.'
                  : 'No matching messages.'
                : ar
                  ? 'لا توجد رسائل.'
                  : 'No messages.'}
            </b>
            <button type="button" className="btn" onClick={clear}>
              {query ? (ar ? 'مسح البحث' : 'Clear search') : ar ? 'إعادة التحميل' : 'Reload'}
            </button>
          </div>
        )}
        {page.items.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            chat={chat}
            selected={pinned.has(message.id)}
            onPin={
              review.data?.canWrite
                ? () =>
                    void review.write({
                      grantId: page.grantId,
                      conversationId: chat.id,
                      messageId: message.id,
                      pinned: !pinned.has(message.id),
                    })
                : undefined
            }
            busy={review.writing || reader.busy}
          />
        ))}
      </div>
    </>
  );
}

function MessageBubble({
  message,
  chat,
  selected,
  onPin,
  busy,
}: {
  message: ActivityChatMessage;
  chat: ActivityChat;
  selected: boolean;
  onPin?: () => void;
  busy: boolean;
}) {
  const { ar } = useDetail();
  const pro = message.senderRole === 'PROVIDER';
  const sender =
    message.senderRole === 'SYSTEM'
      ? ar
        ? 'النظام'
        : 'System'
      : pro
        ? chat.provider.name + ' · ' + (ar ? 'المهني' : 'Professional')
        : chat.request.client.name + ' · ' + (ar ? 'العميل' : 'Customer');
  return (
    <article className={pro ? 'message pro' : 'message'}>
      <div className="bubble">
        <div className="between">
          <b>
            <bdi>{sender}</bdi>
          </b>
          <small>
            <Stamp value={message.createdAt} />
          </small>
        </div>
        <p dir="auto">{message.body}</p>
        {message.hasPhoto && (
          <span className="flex muted">
            <Image size={16} aria-hidden />
            {ar ? 'مرفق صورة محمي' : 'Protected image attachment'}
          </span>
        )}
        {onPin ? (
          <button
            type="button"
            className="btn plain small"
            disabled={busy}
            aria-pressed={selected}
            onClick={onPin}
          >
            {selected ? (
              <BookmarkCheck aria-hidden size={18} />
            ) : (
              <Bookmark aria-hidden size={18} />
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
            <span className="flex">
              <BookmarkCheck aria-hidden size={16} />
              {ar ? 'مثبّتة في النزاع' : 'Pinned to dispute'}
            </span>
          )
        )}
      </div>
    </article>
  );
}
