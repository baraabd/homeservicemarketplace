import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { ProviderActivityRecord } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';
import { ActivityRow } from '../../features/admin-provider-review/components/ProviderActivity';
import { ReviewBanner } from '../../features/admin-provider-review/components/ReviewPrimitives';
import { requestStatus } from '../../features/admin-provider-review/api';
import type { AdminRoute } from './admin-routes';

type Target = Extract<AdminRoute, { kind: 'marketplace' }>;
type RecordDetail = Extract<ProviderActivityRecord, { kind: Target['resource'] }>;

const titles = {
  requests: { ar: 'تفاصيل طلب الخدمة', en: 'Service request details' },
  bids: { ar: 'تفاصيل العرض', en: 'Offer details' },
  bookings: { ar: 'تفاصيل الحجز', en: 'Booking details' },
};

export default function MarketplaceRecord({ route: { resource, id } }: { route: Target }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const query = useQuery({
    queryKey: ['admin', 'marketplace', resource, id],
    queryFn: async ({ signal }) =>
      (
        await api.get<RecordDetail>(`/v1/admin/marketplace/${resource}/${encodeURIComponent(id)}`, {
          signal,
        })
      ).data,
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
  const status = requestStatus(query.error);
  const unavailable = status === 403 || status === 404;
  const item = query.isSuccess && !query.isFetching ? query.data : undefined;

  return (
    <section
      className="admin-review ar-card ar-stack pa-panel mx-auto max-w-2xl"
      aria-busy={query.isFetching}
    >
      <h2 className="ar-heading">{titles[resource][lang]}</h2>
      {query.isFetching ? (
        <p role="status">{ar ? 'جارٍ تحميل التفاصيل…' : 'Loading details…'}</p>
      ) : item ? (
        <ul className="pa-list">
          <ActivityRow item={item} lang={lang} />
        </ul>
      ) : (
        <ReviewBanner role="alert" tone="danger">
          {unavailable
            ? ar
              ? 'السجل غير متاح لهذا الحساب.'
              : 'This record is unavailable to this account.'
            : ar
              ? 'تعذّر تحميل التفاصيل.'
              : 'Unable to load details.'}
          {!unavailable && (
            <button className="ar-button" type="button" onClick={() => void query.refetch()}>
              {ar ? 'حاول مجددًا' : 'Try again'}
            </button>
          )}
        </ReviewBanner>
      )}
      <div className="ar-actions">
        {item && item.kind !== 'requests' && (
          <Link
            className="ar-button ar-button-primary"
            to={`/admin/marketplace/requests/${encodeURIComponent(item.requestCode ?? item.requestId)}`}
          >
            {ar ? 'عرض طلب الخدمة' : 'View service request'}
          </Link>
        )}
        <Link className="ar-button" to="/admin">
          {ar ? 'العودة إلى لوحة الإدارة' : 'Back to dashboard'}
        </Link>
      </div>
    </section>
  );
}
