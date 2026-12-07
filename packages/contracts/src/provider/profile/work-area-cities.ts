/** A source-backed city choice, scoped to the explicitly selected country. */
export interface ProviderWorkAreaCity {
  id: string;
  nameEn: string;
  nameAr: string | null;
  lat: number | null;
  lng: number | null;
}

/** GET /v1/me/provider/work-area-cities?countryCode=SY. */
export interface ProviderWorkAreaCitiesResponse {
  countryCode: string;
  catalogAvailable: boolean;
  cities: ProviderWorkAreaCity[];
}

/** Operating-market defaults. A request's snapshotted currency governs its bids. */
export type ProviderPricingContext =
  | {
      status: 'AVAILABLE';
      countryCode: string;
      currency: 'SAR' | 'SYP' | 'SEK' | 'CAD';
      amountScale: 2;
    }
  | {
      status: 'UNAVAILABLE';
      reason:
        | 'OPERATING_COUNTRY_REQUIRED'
        | 'MARKET_PRICING_UNAVAILABLE'
        | 'WORK_AREA_REVIEW_REQUIRED';
    };
