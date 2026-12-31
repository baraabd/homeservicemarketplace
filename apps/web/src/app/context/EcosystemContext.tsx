import { createContext, useContext, useCallback } from 'react';
import { useIdentityState } from '../../lib/use-identity-state';

// ─── Types ─────────────────────────────────────────────────────────────────────
export interface Bid {
  id: string;
  requestId: string;
  providerName: string;
  providerAr: string;
  providerRating: number;
  providerJobs: number;
  price: number;
  executionTime: string;
  note: string;
  status: 'pending' | 'accepted' | 'rejected';
  submittedAt: string;
}

export interface ServiceRequest {
  isDirectBooking?: boolean;
  inquiryRequiresNewBid?: boolean;
  id: string;
  /** Currency and scale the server assigned to bids on this request. */
  currency?: string;
  amountScale?: number;
  service: string;
  serviceAr: string;
  categorySlug?: string | null;
  serviceIcon: string;
  description: string;
  descriptionAr: string;
  location: string;
  locationAr: string;
  seekerName: string;
  seekerRating: number;
  distance: number;
  urgency: 'normal' | 'urgent';
  postedAt: string;
  status: 'pending' | 'bidding' | 'assigned' | 'active' | 'completed';
  bids: Bid[];
  /** A feed summary includes only this count, never the individual bids. */
  bidsCount?: number;
  // Real geographic coordinates threaded from the
  // ProviderAvailableRequestSummary.location wire shape. Either may be
  // null when the seeker's address has no captured lat/lng (legacy
  // rows or coarse-city-only addresses) — the map deliberately skips
  // those pins rather than synthesising fake locations.
  lat: number | null;
  lng: number | null;
  // Sprint 7.x — seeker-uploaded photos surfaced on the provider feed
  // so a pro can size up the job before bidding. Mirrored from
  // ProviderAvailableRequestSummary.media. Always an array (never null
  // / undefined) so call sites can safely .map / .length without a
  // guard. Empty when the seeker attached nothing.
  mediaUrls: string[];
  /** Straight-line distance from the saved work pin. Zero is a valid result. */
  distanceKm: number | null;
  /** Display-only estimate from the city centre, never used for matching. */
  estimatedDistanceKm?: number | null;
}

export interface CrossAppNotif {
  id: string;
  app: 'seeker' | 'provider' | 'admin';
  type: 'new_request' | 'new_bid' | 'bid_accepted' | 'job_complete' | 'new_pro';
  msg: string;
  msgAr: string;
  time: string;
  read: boolean;
}

interface EcosystemCtx {
  requests: ServiceRequest[];
  adminNotifs: CrossAppNotif[];
  postRequest: (r: Omit<ServiceRequest, 'id' | 'bids' | 'status' | 'postedAt'>) => string;
  submitBid: (
    requestId: string,
    bid: Omit<Bid, 'id' | 'requestId' | 'status' | 'submittedAt'>,
  ) => void;
  acceptBid: (requestId: string, bidId: string) => void;
  completeJob: (requestId: string) => void;
  markAdminRead: (id: string) => void;
  totalRevenue: number;
  activeUsers: number;
  pendingVerifs: number;
  activeDisputes: number;
  // ── Pricing visibility setting (admin-controlled) ──
  showHourlyRate: boolean;
  setShowHourlyRate: (v: boolean) => void;
}

// ─── New Pro Verifications ─────────────────────────────────────────────────────
export const PRO_VERIFICATIONS = [
  {
    id: 'pv1',
    name: 'Yasser Al-Ahmad',
    nameAr: 'ياسر الأحمد',
    service: 'Plumbing',
    serviceAr: 'سباكة',
    rating: 0,
    jobs: 0,
    appliedAt: 'Today, 9:15 AM',
    status: 'pending',
    city: 'Riyadh',
    idVerified: false,
    bgCheck: false,
  },
  {
    id: 'pv2',
    name: 'Hamza Al-Rashidi',
    nameAr: 'حمزة الراشدي',
    service: 'Electrical',
    serviceAr: 'كهرباء',
    rating: 4.6,
    jobs: 89,
    appliedAt: 'Today, 8:02 AM',
    status: 'pending',
    city: 'Jeddah',
    idVerified: true,
    bgCheck: true,
  },
  {
    id: 'pv3',
    name: 'Noura Al-Ghamdi',
    nameAr: 'نورة الغامدي',
    service: 'Cleaning',
    serviceAr: 'تنظيف',
    rating: 4.9,
    jobs: 201,
    appliedAt: 'Yesterday',
    status: 'approved',
    city: 'Riyadh',
    idVerified: true,
    bgCheck: true,
  },
  {
    id: 'pv4',
    name: 'Tariq Al-Harbi',
    nameAr: 'طارق الحربي',
    service: 'AC Repair',
    serviceAr: 'تكييف',
    rating: 0,
    jobs: 0,
    appliedAt: 'Yesterday',
    status: 'rejected',
    city: 'Dammam',
    idVerified: true,
    bgCheck: false,
  },
  {
    id: 'pv5',
    name: 'Reem Al-Shammari',
    nameAr: 'ريم الشمري',
    service: 'Carpentry',
    serviceAr: 'نجارة',
    rating: 0,
    jobs: 0,
    appliedAt: '2 days ago',
    status: 'pending',
    city: 'Riyadh',
    idVerified: true,
    bgCheck: true,
  },
];

// ─── Transactions ──────────────────────────────────────────────────────────────
export const WALLET_TRANSACTIONS = [
  {
    id: 't1',
    type: 'earning',
    desc: 'AC Repair – Nora S.',
    descAr: 'صيانة تكييف – نورة',
    amount: +68,
    date: 'Today',
    status: 'done',
  },
  {
    id: 't2',
    type: 'earning',
    desc: 'Plumbing – Ahmed K.',
    descAr: 'سباكة – أحمد خ.',
    amount: +35,
    date: 'Yesterday',
    status: 'done',
  },
  {
    id: 't3',
    type: 'payout',
    desc: 'Bank Withdrawal',
    descAr: 'سحب للبنك',
    amount: -200,
    date: 'Dec 10',
    status: 'done',
  },
  {
    id: 't4',
    type: 'earning',
    desc: 'Cleaning – Omar H.',
    descAr: 'تنظيف – عمر ح.',
    amount: +80,
    date: 'Dec 9',
    status: 'done',
  },
  {
    id: 't5',
    type: 'pending',
    desc: 'Carpentry – Laila F.',
    descAr: 'نجارة – ليلى ف.',
    amount: +45,
    date: 'Dec 8',
    status: 'pending',
  },
  {
    id: 't6',
    type: 'earning',
    desc: 'Electrical – Sara R.',
    descAr: 'كهرباء – سارة ر.',
    amount: +55,
    date: 'Dec 8',
    status: 'done',
  },
];

export const EARNINGS_CHART_DATA = [
  { day: 'Mon', earn: 120 },
  { day: 'Tue', earn: 85 },
  { day: 'Wed', earn: 200 },
  { day: 'Thu', earn: 145 },
  { day: 'Fri', earn: 220 },
  { day: 'Sat', earn: 310 },
  { day: 'Sun', earn: 180 },
];

// ─── Context ───────────────────────────────────────────────────────────────────
const EcosystemContext = createContext<EcosystemCtx>({
  requests: [],
  adminNotifs: [],
  postRequest: () => '',
  submitBid: () => {},
  acceptBid: () => {},
  completeJob: () => {},
  markAdminRead: () => {},
  totalRevenue: 0,
  activeUsers: 0,
  pendingVerifs: 0,
  activeDisputes: 0,
  showHourlyRate: true,
  setShowHourlyRate: () => {},
});

export function EcosystemProvider({
  children,
  identityKey = 'signed-out',
}: {
  children: React.ReactNode;
  identityKey?: string;
}) {
  const [requests, setRequests] = useIdentityState<ServiceRequest[]>(identityKey, []);
  const [adminNotifs, setAdminNotifs] = useIdentityState<CrossAppNotif[]>(identityKey, []);
  const [showHourlyRate, setShowHourlyRate] = useIdentityState(identityKey, true);

  const postRequest = useCallback(
    (r: Omit<ServiceRequest, 'id' | 'bids' | 'status' | 'postedAt'>) => {
      const id = `r${Date.now()}`;
      const newReq: ServiceRequest = {
        ...r,
        id,
        bids: [],
        status: 'pending',
        postedAt: 'just now',
      };
      setRequests((prev) => [newReq, ...prev]);
      setAdminNotifs((prev) => [
        {
          id: `an${Date.now()}`,
          app: 'admin',
          type: 'new_request',
          msg: `New ${r.service} request in ${r.location}`,
          msgAr: `طلب ${r.serviceAr} جديد في ${r.locationAr}`,
          time: 'just now',
          read: false,
        },
        ...prev,
      ]);
      return id;
    },
    [setRequests, setAdminNotifs],
  );

  const submitBid = useCallback(
    (requestId: string, bid: Omit<Bid, 'id' | 'requestId' | 'status' | 'submittedAt'>) => {
      const newBid: Bid = {
        ...bid,
        id: `b${Date.now()}`,
        requestId,
        status: 'pending',
        submittedAt: 'just now',
      };
      setRequests((prev) =>
        prev.map((r) =>
          r.id === requestId ? { ...r, status: 'bidding' as const, bids: [...r.bids, newBid] } : r,
        ),
      );
      setAdminNotifs((prev) => [
        {
          id: `an${Date.now()}`,
          app: 'admin',
          type: 'new_bid',
          msg: `New bid on request #${requestId} by ${bid.providerName}`,
          msgAr: `عرض جديد على الطلب من ${bid.providerAr}`,
          time: 'just now',
          read: false,
        },
        ...prev,
      ]);
    },
    [setRequests, setAdminNotifs],
  );

  const acceptBid = useCallback(
    (requestId: string, bidId: string) => {
      setRequests((prev) =>
        prev.map((r) =>
          r.id === requestId
            ? {
                ...r,
                status: 'assigned' as const,
                bids: r.bids.map((b) => ({
                  ...b,
                  status: b.id === bidId ? ('accepted' as const) : ('rejected' as const),
                })),
              }
            : r,
        ),
      );
    },
    [setRequests],
  );

  const completeJob = useCallback(
    (requestId: string) => {
      setRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status: 'completed' as const } : r)),
      );
    },
    [setRequests],
  );

  const markAdminRead = useCallback(
    (id: string) => {
      setAdminNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    },
    [setAdminNotifs],
  );

  return (
    <EcosystemContext.Provider
      value={{
        requests,
        adminNotifs,
        postRequest,
        submitBid,
        acceptBid,
        completeJob,
        markAdminRead,
        totalRevenue: 14820,
        activeUsers: 3241,
        pendingVerifs: 7,
        activeDisputes: 3,
        showHourlyRate,
        setShowHourlyRate,
      }}
    >
      {children}
    </EcosystemContext.Provider>
  );
}

export function useEcosystem() {
  return useContext(EcosystemContext);
}
