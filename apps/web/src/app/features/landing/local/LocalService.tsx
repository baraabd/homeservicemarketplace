import { ArrowRight } from 'lucide-react';
import { useAuth } from '../../../../lib/auth-provider';
import { isTechnicalOnlySession } from '../../../../lib/technical-access';
import { useServiceCategories } from '../../../../lib/use-service-categories';
import { ServiceArtwork } from '../../../components/home/ServiceArtwork';
import { useLang } from '../../../i18n/LanguageContext';
import { PublicProfessionals } from '../PublicProfessionals';
import { useStartRequest } from '../request-entry';

type Props = { city: string; catalogCity: string; category: string };

export function LocalService({ city, catalogCity, category }: Props) {
  const { user, isLoading } = useAuth();
  const { lang, t } = useLang();
  const ar = lang === 'ar';
  const catalog = useServiceCategories();
  const start = useStartRequest(Boolean(user));
  const blocked = user?.customerRoleRevoked || isTechnicalOnlySession(user?.roles);
  const row = catalog.data?.find((item) => item.isLeaf && item.slug === category);
  if (catalog.isPending)
    return <p role="status">{ar ? 'جارٍ تحميل الخدمة…' : 'Loading service…'}</p>;
  if (catalog.isError)
    return (
      <div role="alert">
        {ar ? 'تعذّر تحميل الخدمة.' : 'Unable to load service.'}{' '}
        <button
          type="button"
          className="min-h-11 font-bold underline"
          onClick={() => void catalog.refetch()}
          disabled={catalog.isFetching}
        >
          {t('retry')}
        </button>
      </div>
    );
  if (!row)
    return (
      <p role="status">
        {ar
          ? 'هذه الخدمة غير متاحة للطلب حاليًا.'
          : 'This service is currently unavailable for requests.'}
      </p>
    );
  const label = ar ? row.labelAr || row.labelEn : row.labelEn || row.labelAr;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4 rounded-3xl bg-amber-50 p-5">
        <ServiceArtwork slug={category} size={52} />
        <div className="min-w-40 flex-1">
          <strong>{label}</strong>
          <p className="text-sm" role="status">
            {blocked
              ? ar
                ? 'طلب الخدمات غير متاح لهذا الحساب.'
                : 'This account cannot request services.'
              : ar
                ? 'حدّد موقع العمل في الطلب لتتحقق من نطاق الخدمة.'
                : 'Set the job location in your request to check coverage.'}
          </p>
        </div>
        <button
          type="button"
          className="bm-button bm-orange"
          disabled={isLoading || blocked}
          onClick={() => start(label, row.id, '')}
        >
          {ar ? 'اطلب الخدمة' : 'Request service'}{' '}
          <ArrowRight className="bm-arrow" aria-hidden size={18} />
        </button>
      </div>
      <PublicProfessionals
        categoryId={row.id}
        lang={lang}
        signedIn={Boolean(user)}
        cityLabel={city}
        city={catalogCity}
      />
    </div>
  );
}
