/** Operating area is an approved provider setting, independent of device GPS. */
export interface ProviderWorkArea {
  countryCode: string | null;
  country: string | null;
  city: string | null;
  cityId?: string | null;
  lat: number | null;
  lng: number | null;
  radiusKm: number | null;
  timezone: string | null;
}

export type ProviderWorkAreaChangeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface ProviderWorkAreaChange {
  id: string;
  providerProfileId: string;
  providerDisplayName: string;
  status: ProviderWorkAreaChangeStatus;
  previous: ProviderWorkArea;
  requested: ProviderWorkArea;
  reason: string;
  decisionReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
  /** Administrator list only; fresh permissions and ownership determine each action. */
  availableActions?: Array<'APPROVE' | 'REJECT'>;
}

/** GET /v1/me/provider/work-area-change. A pending request never changes current. */
export interface ProviderWorkAreaChangeView {
  current: ProviderWorkArea;
  /** Read-only catalog validation. Missing metadata must not imply a verified area. */
  currentValidation?: 'VERIFIED' | 'REVIEW_REQUIRED';
  revision: number;
  canRequestChange: boolean;
  pending: ProviderWorkAreaChange | null;
  latest: ProviderWorkAreaChange | null;
}

/** POST /v1/me/provider/work-area-change. Omitted coordinates clear the old point. */
export interface CreateProviderWorkAreaChangeRequest {
  expectedRevision: number;
  countryCode: string;
  city: string;
  cityId?: string;
  lat?: number | null;
  lng?: number | null;
  radiusKm: number;
  timezone?: string;
  reason: string;
}

export interface ListProviderWorkAreaChangesResponse {
  items: ProviderWorkAreaChange[];
  nextCursor: string | null;
  canDecide: boolean;
}

export interface ListProviderWorkAreaChangesQuery {
  status?: ProviderWorkAreaChangeStatus;
  take?: number;
  cursor?: string;
  /** Scope both pending decisions and their history to one provider dossier. */
  providerProfileId?: string;
}

export interface DecideProviderWorkAreaChangeRequest {
  reason: string;
}

export interface DecideProviderWorkAreaChangeResponse {
  request: ProviderWorkAreaChange;
}
