import { lazy, Suspense, useId, useState } from 'react';
import { Link } from 'react-router';
import type {
  ProviderWorkArea,
  ProviderWorkAreaChangeView,
} from '@homeservicemarketplace/contracts';
import { ArrowLeft, ArrowRight, MapPin, RefreshCw } from 'lucide-react';
import {
  useCancelProviderWorkAreaChange,
  useCreateProviderWorkAreaChange,
  useProviderWorkAreaChange,
} from '../../hooks/provider/useProviderWorkAreaChange';
import { useSupportedMarkets } from '../../hooks/provider/useSupportedMarkets';
import { findWorkAreaCity, useWorkAreaCities } from '../../hooks/provider/useWorkAreaCities';
import { WorkAreaCityField } from './WorkAreaCityField';
import { countryName } from '../provider-onboarding-v2/copy/market-copy';
import type { ServiceAreaPoint } from '../provider-onboarding-v2/components/ServiceAreaMap';
import {
  WORK_AREA_COPY,
  WORK_AREA_STATUS,
  workAreaError,
  workAreaName,
  type WorkAreaLanguage,
} from './copy';

const ServiceAreaMap = lazy(() => import('../provider-onboarding-v2/components/ServiceAreaMap'));
const inputClass =
  'w-full min-h-12 rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white disabled:opacity-60';
const buttonClass =
  'min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50';
const cardClass =
  'rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800';

export function ProviderWorkAreaSettings({
  lang,
  onBack,
}: {
  lang: WorkAreaLanguage;
  onBack: () => void;
}) {
  const copy = WORK_AREA_COPY[lang];
  const query = useProviderWorkAreaChange();
  const cancel = useCancelProviderWorkAreaChange();
  const data = query.data;
  const currentVerified = data?.currentValidation === 'VERIFIED';
  const currentNeedsReview = data?.currentValidation === 'REVIEW_REQUIRED';
  const currentTitle = currentVerified
    ? copy.current
    : currentNeedsReview
      ? copy.areaNeedsReview
      : copy.savedArea;
  const Back = lang === 'ar' ? ArrowRight : ArrowLeft;
  return (
    <section
      className="absolute inset-0 overflow-y-auto bg-slate-50 p-4 text-slate-900 dark:bg-slate-900 dark:text-white"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      aria-label={copy.title}
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          className={`${buttonClass} inline-flex items-center gap-2`}
          onClick={onBack}
        >
          <Back size={18} aria-hidden />
          {copy.back}
        </button>
        <button
          type="button"
          className={`${buttonClass} inline-flex items-center gap-2`}
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={17} aria-hidden />
          {copy.refresh}
        </button>
      </header>
      <h1 className="mb-4 text-xl font-bold">{copy.title}</h1>
      {query.isPending ? <p role="status">{copy.loading}</p> : null}
      {query.isError ? (
        <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-red-700">
          {workAreaError(query.error, lang, copy.failed)}
        </p>
      ) : null}
      {data && !query.isError ? (
        <div className="grid gap-4">
          <section className={cardClass} aria-label={currentTitle}>
            <h2 className="mb-2 flex items-center gap-2 font-bold">
              <MapPin size={18} aria-hidden />
              {currentTitle}
            </h2>
            {currentVerified ? (
              <>
                <p data-testid="approved-work-area" className="text-lg font-semibold">
                  <bdi>{workAreaName(data.current, lang)}</bdi>
                </p>
                <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                  {copy.currentHint}
                </p>
              </>
            ) : (
              <p role="status" data-testid="saved-work-area-verification" className="text-sm">
                {currentNeedsReview ? copy.areaReviewHint : copy.areaVerificationUnavailable}
              </p>
            )}
            <AreaPolicy area={data.current} lang={lang} />
          </section>
          {data.pending ? (
            <section
              className={`${cardClass} border-amber-300`}
              aria-label={WORK_AREA_STATUS.PENDING[lang]}
            >
              <h2 className="font-bold" aria-live="polite">
                {WORK_AREA_STATUS.PENDING[lang]}
              </h2>
              <p className="mt-2">
                {copy.requested}: <bdi>{workAreaName(data.pending.requested, lang)}</bdi>
              </p>
              <AreaPolicy area={data.pending.requested} lang={lang} />
              <p className="mt-2 text-sm">
                {copy.requestReason}: {data.pending.reason}
              </p>
              <p className="my-3 text-sm text-slate-600 dark:text-slate-300">{copy.approvalHint}</p>
              <button
                type="button"
                className={buttonClass}
                disabled={cancel.isPending || query.isFetching}
                onClick={() => cancel.mutate(data.pending!.id)}
              >
                {cancel.isPending ? copy.cancelling : copy.cancel}
              </button>
              {cancel.isError ? (
                <p role="alert" className="mt-2 text-sm text-red-700">
                  {workAreaError(cancel.error, lang, copy.saveFailed)}
                </p>
              ) : null}
            </section>
          ) : data.latest ? (
            <section className={cardClass} aria-label={copy.status}>
              <h2 className="font-bold" aria-live="polite">
                {WORK_AREA_STATUS[data.latest.status][lang]}
              </h2>
              <p className="mt-2">
                {copy.requested}: <bdi>{workAreaName(data.latest.requested, lang)}</bdi>
              </p>
              <AreaPolicy area={data.latest.requested} lang={lang} />
              {data.latest.decisionReason ? (
                <p className="mt-2 text-sm">
                  {copy.decisionReason}: {data.latest.decisionReason}
                </p>
              ) : null}
            </section>
          ) : null}
          {!data.canRequestChange ? (
            <div className={cardClass}>
              <p>{copy.onboarding}</p>
              <Link className="mt-3 inline-block font-semibold text-blue-700" to="/provider/status">
                {copy.onboardingLink}
              </Link>
            </div>
          ) : !data.pending ? (
            <WorkAreaRequestForm
              key={data.revision}
              view={data}
              lang={lang}
              readOnly={query.isFetching}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function AreaPolicy({ area, lang }: { area: ProviderWorkArea; lang: WorkAreaLanguage }) {
  const copy = WORK_AREA_COPY[lang];
  return (
    <>
      {area.radiusKm !== null ? (
        <p className="mt-2 text-sm">
          {copy.radius}:{' '}
          <bdi>
            {area.radiusKm} {copy.distanceUnit}
          </bdi>
        </p>
      ) : null}
      {area.timezone ? (
        <p className="mt-2 text-sm">
          {copy.timezone}: <bdi>{area.timezone}</bdi>
        </p>
      ) : null}
    </>
  );
}

function WorkAreaRequestForm({
  view,
  lang,
  readOnly,
}: {
  view: ProviderWorkAreaChangeView;
  lang: WorkAreaLanguage;
  readOnly: boolean;
}) {
  const copy = WORK_AREA_COPY[lang];
  const id = useId();
  const markets = useSupportedMarkets();
  const mutation = useCreateProviderWorkAreaChange();
  const [country, setCountry] = useState(view.current.countryCode ?? '');
  const [city, setCity] = useState(view.current.city ?? '');
  const [cityId, setCityId] = useState(view.current.cityId ?? null);
  const cityQuery = useWorkAreaCities(country || null);
  const cities = Array.isArray(cityQuery.data?.cities) ? cityQuery.data.cities : [];
  const selectedCity = findWorkAreaCity(cities, cityId, city);
  const citiesUnavailable =
    cityQuery.isError ||
    (cityQuery.isSuccess &&
      (!cityQuery.data.catalogAvailable || !Array.isArray(cityQuery.data.cities)));
  const [timezone, setTimezone] = useState(view.current.timezone ?? '');
  const [reason, setReason] = useState('');
  const [point, setPoint] = useState<ServiceAreaPoint | null>(
    view.current.lat != null && view.current.lng != null
      ? { lat: view.current.lat, lng: view.current.lng }
      : null,
  );
  const [showMap, setShowMap] = useState(false);
  const [pointError, setPointError] = useState('');
  const available = Array.isArray(markets.data?.markets) ? markets.data.markets : [];
  const selected = available.find((market) => market.countryCode === country);
  const zones =
    selected?.timezone.kind === 'ASK' && Array.isArray(selected.timezone.allowedIds)
      ? selected.timezone.allowedIds
      : [];
  const targetTimezone = selected?.timezone.kind === 'RESOLVED' ? selected.timezone.id : timezone;
  const preferredRadius =
    country === view.current.countryCode && view.current.radiusKm != null
      ? view.current.radiusKm
      : (selected?.radius.defaultKm ?? 0);
  const radiusKm = selected
    ? Math.min(Math.max(preferredRadius, selected.radius.minKm), selected.radius.maxKm)
    : 0;
  const changed =
    country !== view.current.countryCode ||
    (selectedCity?.id ?? null) !== (view.current.cityId ?? null) ||
    city.trim() !== view.current.city ||
    point?.lat !== (view.current.lat ?? undefined) ||
    point?.lng !== (view.current.lng ?? undefined) ||
    targetTimezone !== view.current.timezone;
  const busy = mutation.isPending || readOnly;
  const ready =
    !busy &&
    !markets.isError &&
    !!selected &&
    !!selectedCity &&
    !citiesUnavailable &&
    !cityQuery.isFetching &&
    reason.trim().length >= 3 &&
    Number.isInteger(radiusKm) &&
    radiusKm > 0 &&
    !!targetTimezone &&
    (selected.timezone.kind === 'RESOLVED' || zones.includes(targetTimezone)) &&
    changed;

  return (
    <form
      className={`${cardClass} grid gap-4`}
      aria-label={copy.send}
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        mutation.mutate({
          expectedRevision: view.revision,
          countryCode: country,
          cityId: selectedCity!.id,
          city: selectedCity!.nameEn,
          lat: point?.lat ?? null,
          lng: point?.lng ?? null,
          radiusKm,
          timezone: targetTimezone,
          reason: reason.trim(),
        });
      }}
    >
      <p className="text-sm text-slate-600 dark:text-slate-300">{copy.approvalHint}</p>
      {markets.isError ? (
        <div role="alert">
          <p>{copy.marketsFailed}</p>
          <button
            className={`${buttonClass} mt-2`}
            type="button"
            onClick={() => void markets.refetch()}
            disabled={markets.isFetching}
          >
            {copy.refresh}
          </button>
        </div>
      ) : null}
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-country`} className="font-semibold">
          {copy.country}
        </label>
        <select
          id={`${id}-country`}
          className={inputClass}
          value={country}
          disabled={busy || markets.isFetching || markets.isError}
          required
          onChange={(event) => {
            setCountry(event.target.value);
            setCityId(null);
            setCity('');
            setPoint(null);
            setTimezone('');
            setPointError('');
            mutation.reset();
          }}
        >
          <option value="" disabled>
            {copy.chooseCountry}
          </option>
          {country && !selected ? (
            <option value={country} disabled>
              {countryName(country, lang)}
            </option>
          ) : null}
          {available.map((market) => (
            <option key={market.countryCode} value={market.countryCode}>
              {countryName(market.countryCode, lang)}
            </option>
          ))}
        </select>
      </div>
      <WorkAreaCityField
        lang={lang}
        label={copy.city}
        hint={copy.cityHint}
        className={inputClass}
        countryCode={country || null}
        cities={cities}
        selectedId={selectedCity?.id ?? null}
        savedName={city}
        loading={cityQuery.isFetching}
        unavailable={citiesUnavailable}
        disabled={busy || !selected}
        onRetry={() => void cityQuery.refetch()}
        onChange={(next) => {
          setCity(next?.nameEn ?? '');
          setCityId(next?.id ?? null);
          setPoint(null);
          mutation.reset();
        }}
      />
      {selected?.timezone.kind === 'ASK' ? (
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-timezone`} className="font-semibold">
            {copy.timezone}
          </label>
          <select
            id={`${id}-timezone`}
            className={inputClass}
            value={zones.includes(timezone) ? timezone : ''}
            disabled={busy}
            required
            onChange={(event) => setTimezone(event.target.value)}
          >
            <option value="" disabled>
              {copy.chooseTimezone}
            </option>
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </div>
      ) : selected ? (
        <p className="text-sm">
          {copy.timezone}: <bdi>{targetTimezone}</bdi>
        </p>
      ) : null}
      <p className="text-sm text-slate-500">{copy.timezoneHint}</p>
      {selected ? (
        <div className="grid gap-2">
          <button
            type="button"
            className={buttonClass}
            aria-expanded={showMap}
            onClick={() => setShowMap((open) => !open)}
          >
            {copy.mapTitle}
          </button>
          {showMap ? (
            <>
              <p className="text-sm text-slate-500">{copy.mapHint}</p>
              <Suspense fallback={<p role="status">{copy.loading}</p>}>
                <ServiceAreaMap
                  point={point}
                  radiusKm={radiusKm}
                  editable={!busy}
                  lang={lang}
                  bounds={selected.bounds}
                  onSelect={(next) => {
                    const bounds = selected.bounds;
                    if (
                      bounds &&
                      (next.lat < bounds.south ||
                        next.lat > bounds.north ||
                        next.lng < bounds.west ||
                        next.lng > bounds.east)
                    ) {
                      setPointError(copy.pointOutside);
                      return false;
                    }
                    setPoint(next);
                    setPointError('');
                    return true;
                  }}
                />
              </Suspense>
              {point ? (
                <button
                  className={buttonClass}
                  type="button"
                  disabled={busy}
                  onClick={() => setPoint(null)}
                >
                  {copy.clearPoint}
                </button>
              ) : null}
              {pointError ? <p role="alert">{pointError}</p> : null}
            </>
          ) : null}
          <p className="text-sm">
            {copy.radius}:{' '}
            <bdi>
              {radiusKm} {copy.distanceUnit}
            </bdi>
          </p>
        </div>
      ) : null}
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-reason`} className="font-semibold">
          {copy.reason}
        </label>
        <textarea
          id={`${id}-reason`}
          aria-describedby={`${id}-reason-hint`}
          className={inputClass}
          rows={3}
          value={reason}
          minLength={3}
          maxLength={500}
          required
          disabled={busy}
          onChange={(event) => {
            setReason(event.target.value);
            mutation.reset();
          }}
        />
        <p id={`${id}-reason-hint`} className="text-sm text-slate-500 dark:text-slate-400">
          {copy.reasonHint}
        </p>
      </div>
      {mutation.isError ? (
        <p role="alert" className="text-sm text-red-700">
          {workAreaError(mutation.error, lang, copy.saveFailed)}
        </p>
      ) : null}
      <button
        className={`${buttonClass} border-blue-600 bg-blue-600 text-white`}
        type="submit"
        disabled={!ready}
      >
        {mutation.isPending ? copy.sending : copy.send}
      </button>
    </form>
  );
}
