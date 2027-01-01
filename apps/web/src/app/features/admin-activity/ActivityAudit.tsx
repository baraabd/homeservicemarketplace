import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import type {
  ActivityAccessAuditItem,
  ActivityAccessReason,
} from '@homeservicemarketplace/contracts';
import { ShieldCheck } from 'lucide-react';
import {
  DirectoryError,
  DirectoryPagination,
} from '../admin-directory/components/DirectoryPrimitives';
import { useCursorHistory } from '../admin-directory/hooks/useCursorHistory';
import { useActivityAudit } from './activity-api';
import { Pending, Stamp } from './detail/DetailPrimitives';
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
    <section className="ar-card ad-results">
      {!source.data.items.length && (
        <p className="ad-empty">{ar ? 'لا توجد إجراءات مسجّلة.' : 'No recorded actions.'}</p>
      )}
      <ol className="activity-audit">
        {source.data.items.map((entry) => (
          <li key={entry.id}>
            <ShieldCheck size={21} aria-hidden />
            <div>
              <strong>{actions[entry.action][lang]}</strong>
              <p>
                <bdi>{entry.actorName || '—'}</bdi>
              </p>
            </div>
            <div>{targets[entry.targetType][lang]}</div>
            <div>
              {entry.reason ? reasons[entry.reason][lang] : '—'}
              {isValidEntityCode(entry.reference) && (
                <p>
                  <bdi dir="ltr">{entry.reference}</bdi>
                </p>
              )}
            </div>
            <Stamp date={entry.createdAt} />
          </li>
        ))}
      </ol>
      <DirectoryPagination
        isAr={ar}
        count={source.data.items.length}
        pending={source.isFetching}
        hasPrevious={history.hasPrevious}
        onNext={history.nextPage}
        onPrevious={history.previousPage}
        nextCursor={source.data.nextCursor}
      />
    </section>
  );
}
