import { Globe, TriangleAlert } from 'lucide-react';
import type { SupportedMarketView } from '@homeservicemarketplace/contracts';

import { ProviderButton, ProviderField } from '../../provider-ui';
import { MARKET_COPY, countryName, type Lang } from '../copy/market-copy';
import type { MarketPrompt } from '../../../hooks/provider/useSupportedMarkets';
import { OnboardingAlert } from './OnboardingAlert';

// Registration always exposes the country of work, including a saved choice.
// The provider can review it without relying on their phone location or locale.
// Only server-enabled markets are offered; the API validates the write again.

export interface MarketPickerProps {
  prompt: MarketPrompt;
  chosenCountry?: string | null;
  lang: Lang;
  markets: readonly SupportedMarketView[];
  editable: boolean;
  pending: boolean;
  onChoose: (countryCode: string) => void;
  onRetry: () => void;
}

export function MarketPicker({
  prompt,
  chosenCountry,
  lang,
  markets,
  editable,
  pending,
  onChoose,
  onRetry,
}: MarketPickerProps) {
  const copy = MARKET_COPY[lang];

  const timezoneUnavailable =
    prompt.kind === 'CONFIRM_TIMEZONE' && candidateZones(prompt.market).length === 0;

  if (prompt.kind === 'UNAVAILABLE' || timezoneUnavailable) {
    return (
      <div className="grid gap-3" data-testid="market-unavailable">
        <OnboardingAlert
          tone="warning"
          icon={TriangleAlert}
          title={timezoneUnavailable ? copy.timezoneUnavailableTitle : copy.unavailableTitle}
          body={copy.unavailableBody}
          density="compact"
        />
        <ProviderButton
          tone="secondary"
          shape="onboarding"
          size="block"
          onClick={onRetry}
          disabled={pending}
          data-testid="market-retry"
        >
          {copy.retry}
        </ProviderButton>
      </div>
    );
  }

  if (prompt.kind === 'CONFIRM_TIMEZONE') {
    return (
      <TimezoneConfirmation
        key={prompt.market.countryCode}
        market={prompt.market}
        lang={lang}
        editable={editable}
        pending={pending}
        onChoose={onChoose}
      />
    );
  }

  const withdrawn = prompt.kind === 'WITHDRAWN';
  const savedCountry = prompt.kind === 'SETTLED' ? prompt.market.countryCode : '';
  const selectedCountryCode = chosenCountry === undefined ? savedCountry : (chosenCountry ?? '');

  return (
    <div className="grid gap-3" data-testid="market-picker">
      {withdrawn ? (
        // Said BEFORE the picker, because the provider needs to know their
        // answer was not lost before being asked for another one.
        <OnboardingAlert
          tone="warning"
          icon={Globe}
          title={copy.withdrawnTitle}
          body={copy.withdrawnBody(countryName(prompt.previousCountryCode, lang))}
          density="compact"
          data-testid="market-withdrawn"
        />
      ) : (
        <div>
          <h2 className="break-words text-pv-input font-medium text-pv-text">{copy.chooseTitle}</h2>
          <p className="mt-1 break-words text-pv-help leading-pv-help text-pv-muted">
            {copy.chooseBody}
          </p>
        </div>
      )}

      {/* A native `select`. It is the control every mobile platform renders as
          its own scrollable picker, it is keyboard-operable and
          screen-reader-labelled without any work, and the list is short and
          operator-controlled. A custom listbox would be more code and less
          accessible.

          Keep the latest explicit choice visible while an older save finishes. */}
      <ProviderField label={copy.chooseLabel}>
        {({ id, describedBy }) => (
          <select
            id={id}
            aria-describedby={describedBy}
            data-testid="market-select"
            disabled={!editable || pending}
            value={selectedCountryCode}
            onChange={(event) => {
              const code = event.target.value;
              if (editable && !pending && markets.some((market) => market.countryCode === code))
                onChoose(code);
            }}
            className="min-h-12 w-full rounded-pv-control border border-pv-border-strong bg-pv-surface px-[13px] py-3 text-pv-input leading-pv-base text-pv-text disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
          >
            <option value="" disabled>
              {copy.choosePlaceholder}
            </option>
            {markets.map((market) => (
              <option key={market.countryCode} value={market.countryCode}>
                {countryName(market.countryCode, lang)}
              </option>
            ))}
          </select>
        )}
      </ProviderField>
    </div>
  );
}

/**
 * The one case where a country does not settle the timezone.
 *
 * The server answers `ASK` when a market spans several zones or the platform
 * has no mapping for it. Storing working hours against an unconfirmed zone
 * makes every one of them ambiguous, so this asks before that can happen.
 * Choices come from the same server policy that checks the eventual write;
 * the browser's timezone cannot add a choice or answer on the provider's behalf.
 */
function TimezoneConfirmation({
  market,
  lang,
  editable,
  pending,
  onChoose,
}: {
  market: SupportedMarketView;
  lang: Lang;
  editable: boolean;
  pending: boolean;
  onChoose: (timezoneId: string) => void;
}) {
  const copy = MARKET_COPY[lang];
  const zones = candidateZones(market);

  return (
    <div className="grid gap-3" data-testid="market-timezone">
      <div>
        <h2 className="break-words text-pv-input font-medium text-pv-text">{copy.timezoneTitle}</h2>
        <p className="mt-1 break-words text-pv-help leading-pv-help text-pv-muted">
          {copy.timezoneBody}
        </p>
      </div>

      <ProviderField label={copy.timezoneLabel}>
        {({ id, describedBy }) => (
          <select
            id={id}
            aria-describedby={describedBy}
            data-testid="market-timezone-select"
            disabled={!editable || pending}
            defaultValue=""
            onChange={(event) => {
              const zone = event.target.value;
              if (editable && !pending && zones.includes(zone)) onChoose(zone);
            }}
            className="min-h-12 w-full rounded-pv-control border border-pv-border-strong bg-pv-surface px-[13px] py-3 text-pv-input leading-pv-base text-pv-text disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
          >
            <option value="" disabled>
              {copy.timezonePlaceholder}
            </option>
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        )}
      </ProviderField>
      <span className="sr-only">{market.countryCode}</span>
    </div>
  );
}

/**
 * Only zones the server declares for this market, in the server's order.
 * An old or malformed response provides no usable choices. It must never
 * become a browser-derived global list that the market's write policy rejects.
 */
function candidateZones(market: SupportedMarketView): readonly string[] {
  const allowed = market.timezone.kind === 'ASK' ? market.timezone.allowedIds : undefined;
  if (
    !Array.isArray(allowed) ||
    !allowed.every((zone: unknown) => typeof zone === 'string' && zone.length > 0)
  ) {
    return [];
  }
  return [...new Set<string>(allowed)];
}
