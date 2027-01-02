import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { parseNeighborhoodRequest } from '../../../../runtime/neighborhood-route';
import { useLang } from '../../../i18n/LanguageContext';
import { useRootContext } from '../../../Root';
import { PublicLayout } from '../PublicDocument';
import { LocalService } from './LocalService';
import { requestArea } from './neighborhoods';

export default function NeighborhoodRequest() {
  const { pathname } = useLocation();
  const { isOffline } = useRootContext();
  const { lang, t } = useLang();
  const ar = lang === 'ar';
  const area = parseNeighborhoodRequest(pathname);
  const query = useQuery({
    queryKey: ['guest', 'request-area', area],
    queryFn: ({ signal }) => area && requestArea(area, signal),
    enabled: Boolean(area) && !isOffline,
    refetchOnWindowFocus: false,
    gcTime: 0,
    retry: false,
  });
  const title = ar ? 'تأكيد منطقة الخدمة' : 'Confirm the service area';
  useEffect(() => {
    const previous = document.title;
    document.title = title + (ar ? ' | بأمرك' : ' | BAmrak');
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex';
    document.head.append(robots);
    return () => {
      document.title = previous;
      robots.remove();
    };
  }, [title, ar]);

  const data = query.data;
  return (
    <PublicLayout>
      <div className="bm-lead mt-6">
        <h1>{title}</h1>
      </div>
      {isOffline || query.isPaused ? (
        <p role="status">
          {ar
            ? 'أنت غير متصل. سنتحقّق من المنطقة عند عودة الاتصال.'
            : 'You’re offline. We’ll check the area when you reconnect.'}
        </p>
      ) : area && (query.isPending || query.isFetching) ? (
        <p role="status">{ar ? 'جارٍ التحقّق من المنطقة…' : 'Checking the service area…'}</p>
      ) : query.isError ? (
        <div role="alert">
          {ar ? 'تعذّر التحقّق من المنطقة.' : 'Unable to check the service area.'}{' '}
          <button
            type="button"
            className="min-h-11 font-bold underline"
            onClick={() => void query.refetch()}
          >
            {t('retry')}
          </button>
        </div>
      ) : !data ? (
        <p role="status">
          {ar
            ? 'الطلب غير متاح عبر هذا الرابط حاليًا.'
            : 'Requests are unavailable through this link.'}
        </p>
      ) : (
        <>
          <h2 className="break-words">
            <bdi>{data.neighborhood[lang]}</bdi>
            {ar ? '، ' : ', '}
            <bdi>{data.city[lang]}</bdi>
          </h2>
          <p className="pb-5 pt-2">
            {ar
              ? 'سنضيف اسم الحي والمدينة إلى ملاحظاتك. يمكنك تعديلهما ومراجعة التفاصيل قبل إرسال الطلب.'
              : 'We’ll add the neighborhood and city to your notes. You can edit them and review the details before sending.'}
          </p>
          <LocalService
            key={pathname}
            city={data.city[lang]}
            neighborhood={data.neighborhood[lang]}
            category={data.service ?? undefined}
          />
        </>
      )}
      <Link className="mt-4 inline-flex min-h-11 items-center font-bold underline" to="/cities">
        {ar ? 'تصفّح أدلّة المدن' : 'Browse city guides'}
      </Link>
    </PublicLayout>
  );
}
