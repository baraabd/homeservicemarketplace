import { ArrowRight } from 'lucide-react';
import type { ServiceCategorySummary } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../../lib/auth-provider';
import { marketplaceEntry } from '../app-entry';
import { useIdentityState } from '../../../../lib/use-identity-state';
import { useServiceCategories } from '../../../../lib/use-service-categories';
import { ServiceArtwork } from '../../../components/home/ServiceArtwork';
import { useLang } from '../../../i18n/LanguageContext';
import { PublicProfessionals } from '../PublicProfessionals';
import { useStartRequest } from '../request-entry';
import { serviceLabel } from '../service-examples';

type Props = { city: string; category?: string } & (
  | { catalogCity: string; neighborhood?: never }
  | { catalogCity?: never; neighborhood: string }
);

type RequestPanelProps = {
  city: string;
  neighborhood?: string;
  fixed: boolean;
  services: ServiceCategorySummary[];
  row?: ServiceCategorySummary;
  select: (id: string) => void;
};

function RequestPanel({ city, neighborhood, fixed, services, row, select }: RequestPanelProps) {
  const { user, isLoading } = useAuth();
  const ar = useLang().lang === 'ar';
  const start = useStartRequest(Boolean(user));
  const blocked = !!user && !marketplaceEntry(user).customer;
  const label = row ? serviceLabel(row, ar) : '';
  // Only an editable hint. The wizard still requires the customer to supply
  // the actual job location. No trusted neighborhood ID is inferred here.
  const notes = neighborhood
    ? ar
      ? 'الحي: ' + neighborhood + '، ' + city
      : 'Neighborhood: ' + neighborhood + ', ' + city
    : '';
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-3xl bg-amber-50 p-5">
      {fixed && row && <ServiceArtwork slug={row.slug} size={52} />}
      <div className="min-w-0 flex-[1_1_15rem]">
        {fixed ? (
          <strong>{label}</strong>
        ) : (
          <label className="block font-bold">
            {ar
              ? 'ما الخدمة التي تحتاجها في ' + (neighborhood ?? city) + '؟'
              : 'Which service do you need in ' + (neighborhood ?? city) + '?'}
            <select
              className="mt-2 block min-h-12 w-full rounded-xl border border-slate-500 bg-white px-3 text-base"
              value={row?.id ?? ''}
              onChange={(event) => select(event.target.value)}
              disabled={isLoading || blocked}
            >
              <option value="">{ar ? 'اختر الخدمة' : 'Choose a service'}</option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {serviceLabel(service, ar)}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="mt-2 text-sm" role="status">
          {blocked
            ? ar
              ? 'طلب الخدمات غير متاح لهذا الحساب.'
              : 'This account cannot request services.'
            : ar
              ? 'حدّد موقع العمل في الطلب. تختلف التغطية والمواعيد حسب المهني.'
              : 'Set the job location in your request. Coverage and times vary by professional.'}
        </p>
      </div>
      <button
        type="button"
        className="bm-button bm-orange disabled:opacity-60"
        disabled={isLoading || blocked || !row}
        onClick={() => row && start(label, row.id, notes)}
      >
        {neighborhood
          ? ar
            ? 'تابع إلى تفاصيل الطلب'
            : 'Continue to request details'
          : ar
            ? 'اطلب الخدمة'
            : 'Request service'}{' '}
        <ArrowRight className="bm-arrow" aria-hidden size={18} />
      </button>
    </div>
  );
}

export function LocalService({ city, catalogCity, neighborhood, category }: Props) {
  const { user } = useAuth();
  const { lang, t } = useLang();
  const ar = lang === 'ar';
  const catalog = useServiceCategories();
  const [selected, select] = useIdentityState(
    [user?.id ?? 'guest', catalogCity, category].join('/'),
    '',
  );
  const services = (catalog.data ?? []).filter((item) => item.isLeaf);
  const row = services.find((item) => (category ? item.slug === category : item.id === selected));
  const available = category ? Boolean(row) : services.length > 0;
  // A city directory remains useful even if the category catalogue is unavailable.
  // Never fall back to showing unrelated trades on a fixed specialty page.
  const showDirectory = !category || (catalog.isSuccess && !!row);
  return (
    <div className="space-y-6">
      {catalog.isPending ? (
        <p role="status">{ar ? 'جارٍ تحميل الخدمة…' : 'Loading service…'}</p>
      ) : catalog.isError ? (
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
      ) : available ? (
        <RequestPanel
          city={city}
          neighborhood={neighborhood}
          row={row}
          services={services}
          select={select}
          fixed={!!category}
        />
      ) : (
        <p role="status">
          {ar
            ? 'هذه الخدمة غير متاحة للطلب حاليًا.'
            : 'This service is currently unavailable for requests.'}
        </p>
      )}
      {catalogCity && showDirectory && (
        <PublicProfessionals
          categoryId={catalog.isSuccess ? row?.id : undefined}
          lang={lang}
          signedIn={Boolean(user)}
          cityLabel={city}
          city={catalogCity}
        />
      )}
    </div>
  );
}
