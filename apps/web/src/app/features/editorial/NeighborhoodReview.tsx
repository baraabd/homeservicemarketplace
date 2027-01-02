import { useEffect, useId, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, MapPin } from 'lucide-react';
import { api } from '../../../lib/api';
import { useReportText } from '../admin-tracking/tracking-copy';

interface ReviewPage {
  id: string;
  path: string;
  titleAr: string;
  contentAr: string;
  descriptionAr: string;
  requestMessageAr: string | null;
  updatedAt: string;
  isActive: boolean;
  isPublished: boolean;
  acceptsRequests: boolean;
  hasVerifiedCoverage: boolean;
  manualNoIndex: boolean;
  isIndexable: boolean;
  allowZeroProviderIndexing: boolean;
  reviewed: boolean;
  validContent: boolean;
  guidanceAr?: string | null;
  guidanceSource?: string | null;
  guidanceAt?: string | null;
}

type Action =
  | 'approve-content'
  | 'allow-without-provider'
  | 'revoke-exception'
  | 'hold'
  | 'release';
type Decision = { id: string; updatedAt: string; action: Action; reason?: string };
const endpoint = '/v1/admin/neighborhoods';

export default function NeighborhoodReview({ actorId }: { actorId: string }) {
  const panel = useId();
  const { t } = useReportText();
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState('');
  const list = useQuery({
    queryKey: ['neighborhood-review', actorId],
    queryFn: async ({ signal }) =>
      (await api.get<{ enabled: boolean; pages: ReviewPage[] }>(endpoint, { signal })).data,
    enabled: expanded,
    gcTime: 0,
    retry: false,
  });
  const decision = useMutation({
    mutationFn: async ({ id, ...body }: Decision) => {
      await api.post(endpoint + '/' + encodeURIComponent(id) + '/decision', body);
    },
    gcTime: 0,
    retry: false,
    onSuccess: async () => {
      await list.refetch();
    },
  });
  const page = list.data?.pages.find((item) => item.id === selected);
  const conflict = isAxiosError(decision.error) && decision.error.response?.status === 409;
  const busy = list.isFetching || decision.isPending;

  return (
    <section className="bm-guide-import">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panel}
        disabled={decision.isPending}
        onClick={() => {
          setExpanded(!expanded);
          setSelected('');
          decision.reset();
        }}
      >
        <MapPin aria-hidden size={18} />
        {t('Neighborhood indexing', 'فهرسة صفحات الأحياء')}
        {expanded ? <ChevronUp aria-hidden size={16} /> : <ChevronDown aria-hidden size={16} />}
      </button>
      <div hidden={!expanded} id={panel}>
        {expanded && (
          <fieldset disabled={busy} aria-busy={busy}>
            {list.data && !list.isError && !conflict && (
              <>
                {!list.data.enabled && (
                  <p className="bm-editor-note">
                    {t(
                      'Neighborhood pages are disabled sitewide.',
                      'صفحات الأحياء معطّلة على مستوى الموقع.',
                    )}
                  </p>
                )}
                {list.data.pages.length ? (
                  <label>
                    {t('Review a neighborhood page', 'اختر صفحة حي لمراجعتها')}
                    <select
                      value={selected}
                      onChange={(event) => {
                        setSelected(event.target.value);
                        decision.reset();
                      }}
                    >
                      <option value="">{t('Select a page', 'اختر صفحة')}</option>
                      {list.data.pages.map((item) => (
                        <option key={item.id} value={item.id} lang="ar" dir="rtl">
                          {item.titleAr}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p>{t('No neighborhood pages yet.', 'لا توجد صفحات أحياء بعد.')}</p>
                )}
                {page && (
                  <Review
                    key={page.id + ':' + page.updatedAt}
                    page={page}
                    submit={decision.mutate}
                  />
                )}
              </>
            )}
            {(list.isError || conflict) && (
              <>
                <p role="alert">
                  {conflict
                    ? t(
                        'This page changed. Reload and review it again.',
                        'تغيّرت الصفحة. أعد تحميلها ومراجعتها.',
                      )
                    : t('Could not load neighborhood pages.', 'تعذّر تحميل صفحات الأحياء.')}
                </p>
                <div className="bm-editor-actions">
                  <button
                    type="button"
                    onClick={() => {
                      decision.reset();
                      void list.refetch();
                    }}
                  >
                    {t('Reload pages', 'إعادة تحميل الصفحات')}
                  </button>
                </div>
              </>
            )}
            {decision.isError && !conflict && (
              <p role="alert">
                {t(
                  'Could not save this decision. Check permissions and try again.',
                  'تعذّر حفظ القرار. تحقّق من الصلاحيات وحاول من جديد.',
                )}
              </p>
            )}
          </fieldset>
        )}
        <div role="status">
          {busy
            ? t('Working…', 'جارٍ التنفيذ…')
            : decision.isSuccess && t('Decision saved.', 'حُفظ القرار.')}
        </div>
      </div>
    </section>
  );
}

function Review({ page, submit }: { page: ReviewPage; submit: (value: Decision) => void }) {
  const { t, stamp } = useReportText();
  const [action, setAction] = useState<Action>();
  const [reason, setReason] = useState('');
  const canAllow =
    page.reviewed &&
    page.validContent &&
    page.isActive &&
    page.isPublished &&
    page.acceptsRequests &&
    !!page.requestMessageAr?.trim() &&
    !page.manualNoIndex &&
    !page.hasVerifiedCoverage;
  const labels = {
    'approve-content': t('Approve local content', 'اعتماد المحتوى المحلي'),
    'allow-without-provider': t(
      'Allow indexing without a verified provider',
      'السماح بالفهرسة دون مهني معتمد',
    ),
    'revoke-exception': t('Revoke exception', 'إلغاء الاستثناء'),
    hold: t('Pause indexing', 'إيقاف الفهرسة'),
    release: t('Lift indexing hold', 'رفع إيقاف الفهرسة'),
  };
  const actions: Action[] = [page.manualNoIndex ? 'release' : 'hold'];
  if (!page.reviewed && page.isPublished && page.validContent) {
    actions.unshift('approve-content');
  }
  if (page.allowZeroProviderIndexing) actions.push('revoke-exception');
  else if (canAllow) actions.push('allow-without-provider');
  // A background coverage refresh can invalidate a pending exception without a content edit.
  const confirm = action && actions.includes(action) ? action : undefined;
  const exception = confirm === 'allow-without-provider';
  const prompt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (confirm) prompt.current?.focus();
  }, [confirm]);

  return (
    <>
      <div className="bm-editor-actions">
        <span className="bm-stage" data-stage={page.isIndexable ? 'published' : 'review'}>
          {page.isIndexable
            ? t('Eligible for indexing', 'مؤهلة للفهرسة')
            : t('Excluded from indexing', 'مستبعدة من الفهرسة')}
        </span>
        <span>
          {page.reviewed
            ? t('Content approved', 'المحتوى معتمد')
            : t('Pending review', 'بانتظار المراجعة')}
        </span>
        <span>
          {page.hasVerifiedCoverage
            ? t('Verified coverage', 'تغطية معتمدة')
            : t('No verified coverage', 'لا توجد تغطية معتمدة')}
        </span>
        <small>
          <time dateTime={page.updatedAt}>{stamp(page.updatedAt)}</time>
        </small>
      </div>
      {(!page.isActive || !page.isPublished || !page.acceptsRequests) && (
        <p>
          {t(
            'Indexing requires an active, published page that accepts requests.',
            'تتطلب الفهرسة صفحة نشطة ومنشورة تستقبل الطلبات.',
          )}
        </p>
      )}
      {!page.validContent && (
        <p>
          {t(
            'Check that the local text is unique and at least 180 characters long, with a description of at least 40 characters.',
            'تأكّد من وجود نص محلي فريد لا يقلّ عن 180 حرفًا ووصف لا يقلّ عن 40 حرفًا.',
          )}
        </p>
      )}
      <div className="bm-editor-note bm-preview" lang="ar" dir="rtl">
        <bdi dir="ltr">{page.path}</bdi>
        <h3>{page.titleAr}</h3>
        <p className="bm-preview-summary">{page.descriptionAr}</p>
        <p>{page.contentAr}</p>
        {page.requestMessageAr && <p>{page.requestMessageAr}</p>}
      </div>
      {page.guidanceAr && (
        <div className="bm-editor-note">
          <strong>{t('Indicative pricing', 'التكلفة الاسترشادية')}</strong>
          <p lang="ar" dir="rtl">
            {page.guidanceAr}
          </p>
          <small>
            {page.guidanceSource && page.guidanceAt ? (
              <>
                <bdi>{page.guidanceSource}</bdi> ·{' '}
                <time dateTime={page.guidanceAt}>{stamp(page.guidanceAt)}</time>
              </>
            ) : (
              t(
                'Hidden until the source and date are available.',
                'تُخفى حتى يتوفر المصدر والتاريخ.',
              )
            )}
          </small>
        </div>
      )}
      {!confirm ? (
        <div className="bm-editor-actions">
          {actions.map((item) => (
            <button key={item} type="button" onClick={() => setAction(item)}>
              {labels[item]}
            </button>
          ))}
        </div>
      ) : (
        <div
          ref={prompt}
          tabIndex={-1}
          className="bm-editor-confirm"
          role="group"
          aria-label={labels[confirm]}
        >
          <strong>{labels[confirm]}</strong>
          <p>
            {t(
              'Apply only to this revision of this page?',
              'تطبيق القرار على هذه النسخة من الصفحة وحدها؟',
            )}
          </p>
          {exception && (
            <label>
              {t(
                'Reason for this exception (10–350 characters)',
                'سبب هذا الاستثناء (10–350 حرفًا)',
              )}
              <textarea
                required
                minLength={10}
                maxLength={350}
                dir="auto"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          )}
          <div className="bm-editor-actions">
            <button
              type="button"
              className="primary"
              disabled={exception && (reason.trim().length < 10 || reason.length > 350)}
              onClick={() =>
                submit({
                  id: page.id,
                  updatedAt: page.updatedAt,
                  action: confirm,
                  ...(exception ? { reason: reason.trim() } : {}),
                })
              }
            >
              {t('Confirm decision', 'تأكيد القرار')}
            </button>
            <button
              type="button"
              onClick={() => {
                setAction(undefined);
                setReason('');
              }}
            >
              {t('Cancel', 'إلغاء')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
