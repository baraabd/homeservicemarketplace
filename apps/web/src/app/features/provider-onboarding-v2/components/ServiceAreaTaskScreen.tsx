import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { LocateFixed, Star } from 'lucide-react';
import type { ProviderOnboardingDraftView } from '@homeservicemarketplace/contracts';

import { useOnboardingDraft } from '../../../hooks/provider/useProviderOnboarding';
import {
  useOnboardingAutosave,
  useOnboardingStepAutosave,
} from '../autosave/ProviderOnboardingAutosaveProvider';
import { SERVICE_AREA_COPY, type Lang } from '../copy/service-area-copy';
import { ProviderButton, ProviderErrorState, ProviderSkeleton } from '../../provider-ui';
import { marketPrompt, useSupportedMarkets } from '../../../hooks/provider/useSupportedMarkets';
import { findWorkAreaCity, useWorkAreaCities } from '../../../hooks/provider/useWorkAreaCities';
import { WorkAreaCityField } from '../../provider-work-area/WorkAreaCityField';
import { MarketPicker } from './MarketPicker';
import { reverseGeocodeViaNominatim } from '../../../../lib/reverse-geocode';
import type { ServiceAreaPoint } from './ServiceAreaMap';
import { requestServiceAreaPosition } from '../service-area-position';

const ServiceAreaMap = lazy(() => import('./ServiceAreaMap'));

// Sprint 9B.19 — V2 Task 3: where you work.
//
// THE TWO RULES THIS SCREEN IS BUILT AROUND
//
// 1. It must be completable with the device location REFUSED. Geolocation is a
//    convenience that improves one preview; it is never the path. Everything
//    the server needs — city, country, radius — is typed, and the permission
//    prompt is behind a button the provider chooses to press rather than fired
//    on mount at someone who has not been told why.
//
// 2. The provider is being asked where they live. They will only answer
//    honestly if they know what is published, so the privacy statement sits
//    NEXT TO the question rather than in a policy nobody opens.
//
// WHAT IS NOT HERE
//
// The home address from Task 1 — there isn't one, deliberately, and this does
// not introduce one. A base is a city and an optional pin the provider chose;
// a street address is not asked for anywhere in onboarding.
//
// And no radius numbers. "Walking is 3 km" is a market judgement an operator
// tunes per city, so every number on this screen — the suggestion, the floor,
// the ceiling — arrives from the server.

interface ServiceAreaTaskScreenProps {
  view: ProviderOnboardingDraftView;
  lang: Lang;
  editable: boolean;
}

// User-approved repair: this private editor now supports touch and explicit GPS.
export function ServiceAreaTaskScreen({ view, lang, editable }: ServiceAreaTaskScreenProps) {
  const copy = SERVICE_AREA_COPY[lang];
  const autosave = useOnboardingStepAutosave('LOCATION');
  const timezoneAutosave = useOnboardingStepAutosave('AVAILABILITY');

  const data = view.data;
  const policy = data.radiusPolicy;
  const expansion = data.serviceAreaExpansion;

  const [city, setCity] = useState(data.serviceAreaCity ?? '');
  const [cityId, setCityId] = useState(data.serviceAreaCityId ?? null);
  const [chosenCountry, setChosenCountry] = useState(data.serviceAreaCountryCode);
  const countryPending = chosenCountry !== data.serviceAreaCountryCode;
  const cityQuery = useWorkAreaCities(chosenCountry);
  const cities = Array.isArray(cityQuery.data?.cities) ? cityQuery.data.cities : [];
  const selectedCity = findWorkAreaCity(cities, cityId, city);
  const citiesUnavailable =
    cityQuery.isError ||
    (cityQuery.isSuccess &&
      (!cityQuery.data.catalogAvailable || !Array.isArray(cityQuery.data.cities)));
  const [point, setPoint] = useState<ServiceAreaPoint | null>(() =>
    data.serviceAreaLat != null && data.serviceAreaLng != null
      ? { lat: data.serviceAreaLat, lng: data.serviceAreaLng }
      : null,
  );
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const request = useRef(0);
  const lookup = useRef<AbortController | null>(null);
  const checkedGrantedLocation = useRef(false);
  const locateRef = useRef<() => void>(() => undefined);
  const { trackExternalWork } = useOnboardingAutosave();
  const marketsQuery = useSupportedMarkets();
  // The envelope of the market the SERVER has on record for this provider.
  const selectedMarket = Array.isArray(marketsQuery.data?.markets)
    ? marketsQuery.data.markets.find((m) => m.countryCode === data.serviceAreaCountryCode)
    : undefined;
  const marketBounds = selectedMarket?.bounds ?? null;
  useEffect(() => setChosenCountry(data.serviceAreaCountryCode), [data.serviceAreaCountryCode]);

  useEffect(() => {
    if (autosave.isDirty) return;
    setCity(data.serviceAreaCity ?? '');
    setCityId(data.serviceAreaCityId ?? null);
    setPoint(
      data.serviceAreaLat != null && data.serviceAreaLng != null
        ? { lat: data.serviceAreaLat, lng: data.serviceAreaLng }
        : null,
    );
  }, [
    data.serviceAreaCity,
    data.serviceAreaCityId,
    data.serviceAreaLat,
    data.serviceAreaLng,
    autosave.isDirty,
  ]);
  useEffect(
    () => () => {
      request.current += 1;
      lookup.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!editable) {
      request.current += 1;
      lookup.current?.abort();
      setLocating(false);
    }
  }, [editable]);

  const cancelLookup = () => {
    request.current += 1;
    lookup.current?.abort();
    setLocating(false);
  };
  /**
   * R09 — is this point in the market the provider chose?
   *
   * Asked of the SERVER's description of the market, never of a client
   * constant, and only to explain: the write is judged again on the server
   * (POINT_OUTSIDE_MARKET). Answering here first means a point the server
   * would refuse is never queued, so it cannot sit in the autosave queue and
   * be re-sent with every later edit of this step.
   */
  const outsideMarket = (next: ServiceAreaPoint) =>
    marketBounds != null &&
    (next.lat < marketBounds.south ||
      next.lat > marketBounds.north ||
      next.lng < marketBounds.west ||
      next.lng > marketBounds.east);

  const selectPoint = (next: ServiceAreaPoint): boolean => {
    if (!editable || countryPending) return false;
    cancelLookup();
    if (outsideMarket(next)) {
      setLocationMessage(copy.pointOutsideMarket);
      return false;
    }
    setPoint(next);
    autosave.save({ serviceAreaLat: next.lat, serviceAreaLng: next.lng });
    setLocationMessage(copy.locationSelectedManually);
    return true;
  };
  const locate = () => {
    if (!editable || locating) return;
    if (!navigator.geolocation) {
      setLocationMessage(copy.permissionUnavailable);
      return;
    }
    const id = ++request.current;
    lookup.current?.abort();
    const controller = new AbortController();
    lookup.current = controller;
    setLocating(true);
    setLocationMessage(copy.locating);
    // Tracked work participates in the existing save-and-exit barrier. The
    // selected pair is queued before the lookup; a vendor outage never loses it.
    const work = requestServiceAreaPosition(controller.signal)
      .then(async (position) => {
        if (id !== request.current) return;
        const next = { lat: position.coords.latitude, lng: position.coords.longitude };
        if (outsideMarket(next)) {
          // The device is somewhere else. Nothing is stored and nothing the
          // provider already entered is changed.
          setLocationMessage(copy.pointOutsideMarket);
          return;
        }
        setPoint(next);
        autosave.save({ serviceAreaLat: next.lat, serviceAreaLng: next.lng });
        // A vendor that never responds cannot trap Save and continue forever.
        const timeout = window.setTimeout(() => controller.abort(), 8000);
        const result = await reverseGeocodeViaNominatim(
          next.lat,
          next.lng,
          lang,
          controller.signal,
        ).finally(() => window.clearTimeout(timeout));
        if (id !== request.current) return;
        const matchedCity =
          result.status === 'ok' ? findWorkAreaCity(cities, null, result.city) : undefined;
        if (matchedCity) {
          setCity(matchedCity.nameEn);
          setCityId(matchedCity.id);
          // An already-running drain may have saved the point before this
          // lookup finished. Changing city clears its old point on the server,
          // so keep the resolved city and this GPS fix in the same write.
          autosave.save({
            serviceAreaCity: matchedCity.nameEn,
            serviceAreaCityId: matchedCity.id,
            serviceAreaLat: next.lat,
            serviceAreaLng: next.lng,
          });
          setLocationMessage(copy.locationSelected);
        } else setLocationMessage(copy.cityLookupFailed);
      })
      .catch((error: { code?: number }) => {
        if (id === request.current)
          setLocationMessage(error.code === 1 ? copy.permissionDenied : copy.permissionUnavailable);
      })
      .finally(() => {
        if (id === request.current) setLocating(false);
      });
    trackExternalWork(work);
  };
  locateRef.current = locate;

  // Auto-fill an empty work area only if the browser reports that permission
  // has ALREADY been granted. Never trigger an unexpected native permission
  // prompt on page load; a new user can still tap the location button, or use
  // the map and city manually. Never replace an entered or saved city.
  // A list of markets is not a selected market:
  // wait for its persisted code and bounds, so an outside device point can
  // never be queued into the same PATCH as the provider's country choice.
  useEffect(() => {
    if (
      !editable ||
      point ||
      city.trim() !== '' ||
      !marketBounds ||
      !cityQuery.isSuccess ||
      !cityQuery.data.catalogAvailable ||
      marketsQuery.isError ||
      checkedGrantedLocation.current
    )
      return;
    if (!navigator.geolocation || !navigator.permissions?.query) return;
    let cancelled = false;
    const requestAtCheck = request.current;
    void navigator.permissions
      .query({ name: 'geolocation' })
      .then((permission) => {
        if (cancelled || checkedGrantedLocation.current) return;
        checkedGrantedLocation.current = true;
        // Manual input or an explicit GPS request wins even when the browser
        // was slow to answer the automatic permission check.
        if (permission.state === 'granted' && request.current === requestAtCheck) {
          locateRef.current();
        }
      })
      .catch(() => {
        // Unsupported permission APIs are not failures: explicit GPS remains.
      });
    return () => {
      cancelled = true;
    };
  }, [
    editable,
    point,
    city,
    marketBounds,
    marketsQuery.isError,
    cityQuery.isSuccess,
    cityQuery.data,
  ]);

  /**
   * The radius in force, and where it comes from now.
   *
   * The approved screen has no slider. It STATES the radius and explains it:
   * "Your current radius is 15 km because you selected a car." That makes the
   * number a consequence of the transport answer rather than a separate
   * decision, which is what the reward sentence beside it already assumed.
   *
   * Read from the draft, falling back to the server's own suggestion — never
   * to a client constant. "Walking is 3 km" is a market judgement an operator
   * tunes per city, and a number invented here would be one the save refuses.
   */
  const radiusKm = data.matchingRadiusKm ?? data.serviceAreaRadiusKm ?? policy?.suggestedKm ?? 0;

  /**
   * Write the server's suggestion once, when nothing is stored.
   *
   * Without a slider there is otherwise no way for `serviceAreaRadiusKm` to
   * ever become non-null, and the completeness policy requires it — so the
   * task would show a radius, look finished, and never complete. This commits
   * the number the SERVER suggested, not one the client chose, and only while
   * the draft is editable and genuinely has none.
   *
   * RECORDED FOR PHASE 5B: the radius stops being provider-adjustable here.
   * The approved design says it follows transport, and nothing on the approved
   * screens offers a different one.
   */
  useEffect(() => {
    if (!editable) return;
    if (data.serviceAreaRadiusKm !== null && data.serviceAreaRadiusKm !== undefined) return;
    const suggested = policy?.suggestedKm;
    if (typeof suggested !== 'number' || suggested <= 0) return;
    autosave.save({ serviceAreaRadiusKm: suggested });
    // `autosave` is stable for the step; re-running on every render would
    // queue the same write repeatedly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable, data.serviceAreaRadiusKm, policy?.suggestedKm]);

  /**
   * The reward sentence, composed from what the SERVER granted and why.
   *
   * Every part is a server fact: the radius in force, the transport it was
   * derived from, the criterion that unlocks the next tier and that tier's
   * ceiling. When the server withholds any of them the sentence simply gets
   * shorter — it never guesses, and with `show: false` there is no card at all.
   */
  // A saved country remains visible so the provider can review both parts of
  // their work area. The registry still decides timezone and withdrawn states.
  const prompt = marketsQuery.isError
    ? ({ kind: 'UNAVAILABLE' } as const)
    : marketPrompt(marketsQuery.data, view);

  /**
   * Record the chosen market, or the confirmed timezone.
   *
   * Through the SAME autosave coordinator every other field on this screen
   * uses, so a market choice is drained by the exit contract like any other
   * unsaved work. The server validates the ISO code and the market's
   * enablement on the write — this is a projection of the operator's list, not
   * a second gate.
   */
  const chooseMarket = (value: string) => {
    cancelLookup();
    if (prompt?.kind === 'CONFIRM_TIMEZONE') {
      timezoneAutosave.save({ timezone: value });
      return;
    }
    setChosenCountry(value);
    if (data.serviceAreaCountryCode && value !== data.serviceAreaCountryCode) {
      checkedGrantedLocation.current = true;
      setCity('');
      setCityId(null);
      setPoint(null);
      autosave.save({
        serviceAreaCountryCode: value,
        serviceAreaCity: null,
        serviceAreaCityId: null,
        serviceAreaLat: null,
        serviceAreaLng: null,
      });
      return;
    }
    autosave.save({ serviceAreaCountryCode: value });
  };

  const rewardSentence = (() => {
    if (!expansion?.show) return null;
    const transport = policy?.basedOn ? copy.transportNames[policy.basedOn] : null;
    if (!transport || radiusKm <= 0) return null;

    const because = copy.rewardBecause(radiusKm, transport);
    const next = expansion.nextTier;
    // The rating criterion is the one the approved sentence names. Its target
    // is published; the anti-abuse thresholds deliberately withhold theirs, so
    // a null target means there is no second half to say.
    const ratings = expansion.progress?.find((c) => c.key === 'RATING_SAMPLE')?.target ?? null;
    if (!next || ratings === null) return because;

    return `${because}${copy.rewardThen(ratings, next.maxKm)}`;
  })();

  return (
    <div className="flex flex-col gap-[18px]" data-testid="work-area-task">
      {/* ── Country of work ────────────────────────────────────────────────
          ABOVE the city field, because a city means something different in a
          different country and answering the second question first would be
          asking somebody to describe a place before saying where it is. */}
      {prompt ? (
        <MarketPicker
          prompt={prompt}
          lang={lang}
          markets={marketsQuery.data?.markets ?? []}
          editable={editable}
          pending={marketsQuery.isFetching}
          onChoose={chooseMarket}
          onRetry={() => void marketsQuery.refetch()}
        />
      ) : null}

      {/* ── The one field the approved screen asks for ──────────────────────
          Its hint is the privacy promise, moved from a card of its own into
          the place the question is actually asked. That is where it does its
          work: a provider decides how honestly to answer while reading the
          field, not while reading a panel above it. */}
      <WorkAreaCityField
        lang={lang}
        label={copy.cityLabel}
        hint={copy.areaHint}
        testId="service-area-city"
        countryCode={chosenCountry}
        cities={cities}
        selectedId={selectedCity?.id ?? null}
        savedName={city}
        loading={cityQuery.isFetching}
        unavailable={citiesUnavailable}
        disabled={!editable || countryPending}
        onRetry={() => void cityQuery.refetch()}
        onChange={(next) => {
          cancelLookup();
          checkedGrantedLocation.current = true;
          setCity(next?.nameEn ?? '');
          setCityId(next?.id ?? null);
          setPoint(null);
          autosave.save({
            serviceAreaCity: next?.nameEn ?? null,
            serviceAreaCityId: next?.id ?? null,
            serviceAreaLat: null,
            serviceAreaLng: null,
          });
        }}
      />

      <div className="flex flex-col gap-2">
        <ProviderButton
          tone="secondary"
          shape="onboarding"
          data-testid="service-area-locate"
          disabled={
            !editable ||
            countryPending ||
            locating ||
            cityQuery.isFetching ||
            citiesUnavailable ||
            !selectedMarket
          }
          onClick={locate}
        >
          <LocateFixed size={18} aria-hidden="true" />
          {locating ? copy.locating : copy.useMyLocation}
        </ProviderButton>
        <p className="text-pv-help text-pv-muted">{copy.locationHelp}</p>
        <p className="text-pv-help text-pv-muted">{copy.locationServiceHint}</p>
        <p
          role="status"
          data-testid="service-area-location-feedback"
          className="text-pv-help text-pv-text"
        >
          {locationMessage}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-pv-help text-pv-muted">{copy.mapInstructions}</p>
        <Suspense fallback={<ProviderSkeleton rows={3} />}>
          <ServiceAreaMap
            point={point}
            radiusKm={radiusKm}
            lang={lang}
            editable={editable && !countryPending}
            bounds={marketBounds}
            onSelect={selectPoint}
          />
        </Suspense>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-pv-body text-pv-text" data-testid="service-area-radius">
            {copy.radiusValue(radiusKm)}
          </strong>
          {point ? (
            <span data-testid="service-area-point" className="text-pv-help text-pv-muted">
              {copy.selectedPoint}:{' '}
              <bdi>
                {point.lat.toFixed(5)}, {point.lng.toFixed(5)}
              </bdi>
            </span>
          ) : null}
        </div>
        <p className="text-pv-help text-pv-muted">{copy.privacyPublic}</p>
        {point && editable ? (
          <ProviderButton
            tone="ghost"
            data-testid="service-area-remove-point"
            onClick={() => {
              cancelLookup();
              setPoint(null);
              setLocationMessage('');
              autosave.save({ serviceAreaLat: null, serviceAreaLng: null });
            }}
          >
            {copy.clearLocation}
          </ProviderButton>
        ) : null}
        {radiusKm <= 0 ? (
          <p role="status" className="text-pv-help text-pv-danger">
            {copy.radiusMissing}
          </p>
        ) : null}
      </div>

      {/* ── Why the radius is what it is ────────────────────────────────────
          `.hsm-reward`. Rendered only when the SERVER says it may be, and
          composed entirely from what the server granted — the radius in
          force, the transport it came from, and the next tier with the
          criterion that unlocks it. The client computes no eligibility of its
          own; a formula in React would be a second copy of a ladder nobody
          could audit and every provider could read. */}
      {rewardSentence ? (
        <div
          className="grid grid-cols-[32px_1fr] gap-2.5 rounded-pv-choice bg-pv-blocked-bg p-3.5 text-pv-blocked"
          data-testid="expansion-reward-card"
        >
          <Star size={16} strokeWidth={1.8} aria-hidden="true" />
          <p className="break-words text-pv-label leading-pv-panel">{rewardSentence}</p>
        </div>
      ) : null}
    </div>
  );
}

// ─── Container ──────────────────────────────────────────────────────────────

/** Loads the draft and renders Task 3. Mirrors BasicsTask and ServicesTask. */
export function ServiceAreaTask({ lang }: { lang: Lang }) {
  const draft = useOnboardingDraft();
  const copy = SERVICE_AREA_COPY[lang];

  if (!draft.isFetched) {
    return <ProviderSkeleton label={copy.heading} />;
  }

  const view = draft.data;
  const usable =
    view && typeof view.version === 'number' && view.data !== undefined && view.data.radiusPolicy;

  if (!usable) {
    return <ProviderErrorState title={copy.heading} testId="service-area-load-failed" />;
  }

  return <ServiceAreaTaskScreen view={view} lang={lang} editable={view.editable} />;
}
