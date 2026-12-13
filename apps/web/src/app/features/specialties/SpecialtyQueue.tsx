import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ListPendingCategoriesResponse } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';
import { useServiceCategories } from '../../../lib/use-service-categories';
import {
  reviewProviderCategory,
  reviewQueryKey,
  requestStatus,
} from '../admin-provider-review/api';

type Decision = { id: string; providerId: string; action: 'APPROVE' | 'REJECT' };

export function SpecialtyQueue({ lang }: { lang: 'ar' | 'en' }) {
  const ar = lang === 'ar';
  const client = useQueryClient();
  const { user } = useAuth();
  const [mode, setMode] = useState<'pending' | 'ai' | 'declined'>('pending');
  const [cursors, setCursors] = useState<string[]>([]);
  const [selection, setSelection] = useState<Decision>();
  const root = ['admin', 'annual-specialties', user?.id] as const;
  const catalog = useServiceCategories();
  const query = useQuery({
    queryKey: [...root, mode, cursors.at(-1)],
    enabled: !!user?.roles.includes('admin'),
    queryFn: async ({ signal }) =>
      (
        await api.get<ListPendingCategoriesResponse>('/v1/admin/category-applications', {
          signal,
          params: {
            queue: mode === 'ai' ? 'ai' : 'annual',
            status: mode === 'pending' ? 'PENDING' : mode === 'ai' ? 'APPROVED' : 'REJECTED',
            cursor: cursors.at(-1),
            limit: 12,
          },
        })
      ).data,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: mode === 'pending' && !selection ? 30_000 : false,
  });
  const review = useMutation({
    mutationFn: ({ id, action }: Decision) => reviewProviderCategory(id, { action }),
    onSuccess: async (_, { providerId }) => {
      setSelection(undefined);
      setCursors([]);
      await Promise.all([
        client.invalidateQueries({ queryKey: root }),
        client.invalidateQueries({ queryKey: reviewQueryKey(providerId) }),
      ]);
    },
  });
  function reset() {
    setSelection(undefined);
    review.reset();
  }
  const next = query.data?.nextCursor;
  const approve = ar ? 'اعتماد' : 'Approve';
  const reject = ar ? 'رفض' : 'Decline';
  const pending = review.isPending;
  const tabs = [
    ['pending', ar ? 'قيد المراجعة' : 'Pending'],
    ['ai', ar ? 'سجل مراجعات الذكاء الاصطناعي' : 'AI approval history'],
    ['declined', ar ? 'الطلبات المرفوضة' : 'Declined'],
  ] as const;
  return (
    <section className="ap-stack" aria-label={ar ? 'طلبات التخصصات' : 'Specialty requests'}>
      <div className="ap-row">
        <h3>{ar ? 'طلبات تغيير التخصصات' : 'Specialty changes'}</h3>
        <button
          type="button"
          className="ap-button"
          disabled={pending || query.isFetching}
          onClick={() => {
            reset();
            void query.refetch();
          }}
        >
          {ar ? 'تحديث' : 'Refresh'}
        </button>
      </div>
      <div className="ap-tabs">
        {tabs.map(([key, title]) => (
          <button
            key={key}
            type="button"
            disabled={pending}
            aria-pressed={mode === key}
            onClick={() => {
              reset();
              setCursors([]);
              setMode(key);
            }}
          >
            {title}
          </button>
        ))}
      </div>
      {query.isPending ? (
        <p role="status">{ar ? 'جارٍ تحميل الطلبات…' : 'Loading requests…'}</p>
      ) : query.isError ? (
        <p role="alert" className="ap-notice ap-bad">
          {ar ? 'تعذّر تحميل الطلبات. حاول التحديث.' : 'Requests could not load. Try refreshing.'}
        </p>
      ) : (
        !query.data.items.length && (
          <p className="ap-hint">
            {ar ? 'لا توجد طلبات في هذه القائمة.' : 'No applications in this queue.'}
          </p>
        )
      )}
      {review.isError && (
        <p className="ap-notice ap-bad" role="alert">
          {requestStatus(review.error) === 403
            ? ar
              ? 'لا تملك صلاحية اتخاذ هذا القرار.'
              : 'You do not have permission for this decision.'
            : requestStatus(review.error) === 409
              ? ar
                ? 'تغيّرت حالة الطلب أو بلغ المهني حد الباقة. حدّث القائمة قبل المتابعة.'
                : 'Application changed or the plan limit is reached. Refresh before proceeding.'
              : ar
                ? 'تعذّر حفظ القرار.'
                : 'Could not save your decision.'}
        </p>
      )}
      {review.isSuccess && (
        <p role="status" className="ap-notice ap-good">
          {ar ? 'حُفظ القرار.' : 'Decision saved.'}
        </p>
      )}
      {!query.isError &&
        query.data?.items.map((item) => {
          const row = item.specialty;
          const previous = catalog.data?.find(
            (category) => category.id === row?.replacesCategoryId,
          );
          const automatic =
            item.status === 'APPROVED' && row?.approvalMode === 'ai_auto' && !row.reviewedByAdminId;
          return (
            <article className="ap-card ap-stack" key={item.id}>
              <div className="ap-row">
                <h4>
                  <bdi>{item.providerDisplayName}</bdi> ·{' '}
                  {ar ? item.serviceCategoryLabelAr : item.serviceCategoryLabelEn}
                </h4>
                <time className="ap-hint" dateTime={item.createdAt}>
                  {new Date(item.createdAt).toLocaleDateString(lang)}
                </time>
              </div>
              {row?.replacesCategoryId && (
                <p>
                  {ar ? 'يحل محل' : 'Replaces'}{' '}
                  <bdi>
                    {previous ? (ar ? previous.labelAr : previous.labelEn) : row.replacesCategoryId}
                  </bdi>
                </p>
              )}
              <div className="ap-row ap-hint">
                {item.status === 'PENDING' ? (
                  <span>
                    {ar ? 'مراجعة الإدارة · أولوية منخفضة' : 'Admin review · Low priority'}
                  </span>
                ) : (
                  <span>
                    {automatic
                      ? ar
                        ? 'اعتماد تلقائي'
                        : 'AI approved'
                      : item.status === 'REJECTED'
                        ? ar
                          ? 'رفض إداري'
                          : 'Admin declined'
                        : ar
                          ? 'اعتماد إداري'
                          : 'Admin approved'}
                  </span>
                )}
                <bdi>
                  {row?.planKey} · v{row?.planVersion}
                </bdi>
                {row?.aiConfidence != null && (
                  <span>
                    {ar ? 'ثقة النموذج' : 'AI confidence'} {Math.round(row.aiConfidence * 100)}%
                  </span>
                )}
              </div>
              {row?.aiRationale && (
                <p className="ap-hint" dir="auto">
                  {row.aiRationale}
                </p>
              )}
              {item.status === 'PENDING' && (
                <div className="ap-row">
                  {selection?.id === item.id ? (
                    <>
                      <span>
                        {ar ? 'تأكيد القرار' : 'Confirm decision'} ·{' '}
                        {selection.action === 'APPROVE' ? approve : reject}
                      </span>
                      <button
                        type="button"
                        className="ap-button"
                        disabled={pending || query.isFetching || review.isError}
                        onClick={() => review.mutate(selection)}
                      >
                        {ar ? 'تأكيد' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        className="ap-button"
                        disabled={pending}
                        onClick={reset}
                      >
                        {ar ? 'إلغاء' : 'Cancel'}
                      </button>
                    </>
                  ) : (
                    (['APPROVE', 'REJECT'] as const).map((action) => (
                      <button
                        type="button"
                        key={action}
                        className="ap-button"
                        disabled={pending || query.isFetching}
                        onClick={() => {
                          review.reset();
                          setSelection({ id: item.id, providerId: item.providerProfileId, action });
                        }}
                      >
                        {action === 'APPROVE' ? approve : reject}
                      </button>
                    ))
                  )}
                </div>
              )}
            </article>
          );
        })}
      <div className="ap-row">
        {cursors.length > 0 && (
          <button
            className="ap-button"
            type="button"
            disabled={pending}
            onClick={() => {
              reset();
              setCursors(cursors.slice(0, -1));
            }}
          >
            {ar ? 'السابق' : 'Previous'}
          </button>
        )}
        {next && (
          <button
            className="ap-button"
            type="button"
            disabled={pending}
            onClick={() => {
              reset();
              setCursors([...cursors, next]);
            }}
          >
            {ar ? 'التالي' : 'Next'}
          </button>
        )}
      </div>
    </section>
  );
}
