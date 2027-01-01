import type {
  ActivityAccessAuditItem,
  ActivityAccessReason,
} from '@homeservicemarketplace/contracts';
import { ShieldCheck, History } from 'lucide-react';
import {
  DirectoryError,
  DirectoryPagination,
} from '../admin-directory/components/DirectoryPrimitives';
import { useCursorHistory } from '../admin-directory/hooks/useCursorHistory';
import { useActivityAudit } from './activity-api';
import { Stamp } from './primitives';
import { Pending, Jump } from './detail/DetailPrimitives';
import { useDetail } from './detail/detail-data';

type Label = { ar: string; en: string };
const actions: Record<ActivityAccessAuditItem['action'], Label> = {
  OPEN: { ar: 'فتح سجل محمي', en: 'Opened protected record' },
  READ: { ar: 'قراءة رسائل', en: 'Read messages' },
  CLOSE: { ar: 'إغلاق الاطلاع', en: 'Closed access' },
  PIN: { ar: 'تثبيت رسالة', en: 'Pinned message' },
  UNPIN: { ar: 'إزالة تثبيت رسالة', en: 'Unpinned message' },
  NOTE: { ar: 'إضافة ملاحظة', en: 'Added note' },
  REVIEW: { ar: 'مراجعة نزاع', en: 'Reviewed dispute' },
};
const reasons: Record<ActivityAccessReason, Label> = {
  DISPUTE: { ar: 'مراجعة نزاع', en: 'Dispute review' },
  SUPPORT: { ar: 'طلب دعم', en: 'Support request' },
  SAFETY: { ar: 'بلاغ سلامة', en: 'Safety report' },
};
const targets: Record<ActivityAccessAuditItem['targetType'], Label> = {
  CHAT: { ar: 'محادثة', en: 'Conversation' },
  DRAFT: { ar: 'مسودة', en: 'Draft' },
  DISPUTE: { ar: 'نزاع', en: 'Dispute' },
};

export function ActivityAudit() {
  const { lang, ar } = useDetail();
  const history = useCursorHistory();
  const source = useActivityAudit(history.cursor);
  if (source.isError)
    return <DirectoryError isAr={ar} error={source.error} onRetry={() => void source.refetch()} />;
  if (!source.isSuccess) return <Pending />;
  return (
    <>
      <div className="titlebar">
        <div>
          <h1>{ar ? 'سجل الاطلاع' : 'Access log'}</h1>
          <p>
            {ar
              ? 'بتوقيت دمشق. لا يحتوي السجل على نصوص المراسلات أو المسودات.'
              : 'Damascus time. The log excludes messages and draft content.'}
          </p>
        </div>
      </div>
      <section className="panel" aria-busy={source.isFetching}>
        {!source.data.items.length && (
          <div className="empty" role="status">
            <span className="stamp gray">
              <History />
            </span>
            <b>{ar ? 'لم يُسجَّل أي إجراء بعد' : 'No recorded actions.'}</b>
            <p>
              {ar
                ? 'تظهر هنا عمليات فتح المحتوى المحمي وتثبيت الرسائل وإغلاق الصلاحيات.'
                : 'Access, pinning and closure events appear here.'}
            </p>
            <button
              type="button"
              className="btn"
              disabled={source.isFetching}
              onClick={() => source.refetch()}
            >
              {ar ? 'إعادة التحميل' : 'Reload'}
            </button>
          </div>
        )}
        <ol className="activity-audit">
          {source.data.items.map((entry) => (
            <li key={entry.id} className="auditrow">
              <ShieldCheck size={21} aria-hidden />
              <div>
                <strong>{actions[entry.action][lang]}</strong>
                <p>
                  <bdi>{entry.actorName || '—'}</bdi>
                </p>
              </div>
              <div>
                {targets[entry.targetType][lang]}
                <p className="ar-muted">
                  {entry.targetCode && (
                    <Jump
                      variant="link"
                      kind={
                        entry.targetType === 'CHAT'
                          ? 'chats'
                          : entry.targetType === 'DRAFT'
                            ? 'drafts'
                            : 'cases'
                      }
                      id={entry.targetCode}
                    >
                      <bdi>{entry.targetCode}</bdi>
                    </Jump>
                  )}
                </p>
              </div>
              <div>
                {entry.reason ? reasons[entry.reason][lang] : '—'}
                <p>
                  <bdi>{entry.reference}</bdi>
                </p>
              </div>
              <Stamp full value={entry.createdAt} />
            </li>
          ))}
        </ol>
        {(history.hasPrevious || source.data.nextCursor) && (
          <DirectoryPagination
            isAr={ar}
            count={source.data.items.length}
            pending={source.isFetching}
            hasPrevious={history.hasPrevious}
            onNext={history.nextPage}
            onPrevious={history.previousPage}
            nextCursor={source.data.nextCursor}
          />
        )}
      </section>
    </>
  );
}
