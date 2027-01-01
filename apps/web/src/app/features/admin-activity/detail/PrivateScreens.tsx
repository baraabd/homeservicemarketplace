import { useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import type { ActivityCase, ActivityChat, ActivityDraft } from '@homeservicemarketplace/contracts';
import { useActivityNavigation } from '../navigation';
import { linksConversation } from './request-model';
import { activityLabel } from '../activity-labels';
import { Modal, Status } from '../primitives';
import { useDetail, useRelated } from './detail-data';
import {
  DisputeLink,
  DisplayCode,
  Heading,
  Jump,
  Panel,
  Parties,
  RelationStatus,
  RequestActions,
} from './DetailPrimitives';
import { AccessProblem, ReasonForm } from './ReasonForm';
import { RequestFacts } from './RequestScreen';
import { Thread } from './Thread';
import { useProtectedRead } from './use-protected-read';

interface ProtectedSubject {
  subject: ActivityChat | ActivityDraft;
  cases?: ActivityCase[];
}

function Locked({
  reader,
  subject,
  cases = [],
}: ProtectedSubject & { reader: ReturnType<typeof useProtectedRead> }) {
  const { ar } = useDetail();
  const [dialog, setDialog] = useState(false);
  const close = () => {
    reader.lock();
    setDialog(false);
  };
  return (
    <>
      <div className="empty">
        <span className="stamp gray">
          <LockKeyhole size={24} aria-hidden />
        </span>
        <b>
          {'messageCount' in subject
            ? ar
              ? 'الرسائل محمية'
              : 'Protected messages'
            : ar
              ? 'نص المسودة محمي'
              : 'Protected draft'}
        </b>
        <p>
          {ar
            ? 'حدّد سبب الاطلاع لفتح المحتوى للقراءة فقط لمدة 10 دقائق. سيظهر الإجراء في سجل الاطلاع.'
            : 'Provide a reason for 10 minutes of read-only access. This action is recorded in the access log.'}
        </p>
        {!dialog && <AccessProblem problem={reader.problem} />}
        <button
          className="btn primary"
          type="button"
          aria-haspopup="dialog"
          disabled={reader.busy}
          onClick={() => setDialog(true)}
        >
          <LockKeyhole size={18} aria-hidden />
          {ar ? 'تحديد سبب الاطلاع' : 'Request access'}
        </button>
      </div>
      {dialog && (
        <Modal title={ar ? 'تسجيل سبب الاطلاع' : 'Record reason for access'} onClose={close}>
          <ReasonForm reader={reader} subject={subject} cases={cases} cancel={close} />
        </Modal>
      )}
    </>
  );
}

function PrivateReader({ subject, cases }: ProtectedSubject) {
  const { ar } = useDetail();
  const chat = 'messageCount' in subject ? subject : null;
  const reader = useProtectedRead(chat ? 'chats' : 'drafts', subject.id);
  const { opened } = reader;
  if (!opened) return <Locked subject={subject} reader={reader} cases={cases} />;
  if (opened.kind === 'drafts')
    return (
      <div className="pad bodytext">
        <h2>{[opened.data.specialty, opened.data.workType].filter(Boolean).join(' · ')}</h2>
        <p dir="auto">{opened.data.description || (ar ? 'لا يوجد وصف.' : 'No description.')}</p>
        <button className="btn" type="button" onClick={() => reader.lock()}>
          <LockKeyhole size={18} aria-hidden />
          {ar ? 'إخفاء النص' : 'Lock content'}
        </button>
      </div>
    );
  return (
    chat && (
      <Thread
        reader={reader}
        chat={chat}
        page={opened.data}
        query={opened.query}
        caseId={opened.caseId}
      />
    )
  );
}

function Unavailable() {
  const { ar } = useDetail();
  const { back } = useActivityNavigation();
  return (
    <div className="empty">
      <span className="stamp gray">
        <LockKeyhole size={24} aria-hidden />
      </span>
      <b>{ar ? 'صلاحية الاطلاع غير متاحة' : 'Private content unavailable'}</b>
      <p>
        {ar
          ? 'صلاحية الاطلاع على النص الخاص غير متاحة لهذا الحساب.'
          : 'This account cannot view private content.'}
      </p>
      <button type="button" className="btn" onClick={back}>
        {ar ? 'العودة إلى القائمة السابقة' : 'Return to previous view'}
      </button>
    </div>
  );
}

export function ChatScreen({ chat }: { chat: ActivityChat }) {
  const { summary, lang, ar, viewer } = useDetail();
  const { provider, request } = chat;
  const cases = useRelated('cases', request, provider);
  const bids = useRelated('bids', request, provider);
  const linked = cases.items.filter((item) => chat.bookingId && linksConversation(chat, item));
  const offers = bids.items.filter((offer) => linksConversation(chat, offer));
  const association =
    chat.association === 'ACCEPTED'
      ? ar
        ? 'عرض مقبول'
        : 'Accepted bid'
      : chat.association === 'BID'
        ? ar
          ? 'عرض آخر'
          : 'Other bid'
        : activityLabel(chat.association, lang);
  return (
    <>
      <Heading
        title={
          <>
            {ar ? 'المحادثة' : 'Conversation'} <DisplayCode item={chat} />
          </>
        }
        actions={
          <>
            <RequestActions request={request} hide="map" />
            {offers.map((offer) => (
              <Jump key={offer.id} kind="bids" id={offer.publicCode ?? offer.id}>
                {ar ? 'العرض' : 'Bid'} <DisplayCode item={offer} />
              </Jump>
            ))}
            {linked.map((item) => (
              <DisputeLink item={item} key={item.id} />
            ))}
          </>
        }
      >
        {request.title || request.service} · {association}
      </Heading>
      <Panel>
        <Parties client={request.client} provider={provider} />
        <RelationStatus source={cases} label={ar ? 'النزاعات' : 'Disputes'} />
        <RelationStatus source={bids} label={ar ? 'العروض' : 'Bids'} />
        {summary.canReadMessages && viewer !== request.client.id && viewer !== provider.id ? (
          <PrivateReader
            key={summary.canReadCases ? 'review' : 'read'}
            subject={chat}
            cases={linked}
          />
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
      <Heading
        title={(ar ? 'مسودة · ' : 'Draft · ') + draft.service}
        actions={<Status value={draft.status} />}
      >
        <DisplayCode item={draft} />
      </Heading>
      <Panel>
        <RequestFacts job={draft} />
        {summary.canReadDrafts && viewer !== draft.client.id ? (
          <PrivateReader subject={draft} />
        ) : (
          <Unavailable />
        )}
      </Panel>
    </>
  );
}
