import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Camera,
  Upload,
  MapPin,
  Calendar,
  Clock,
  CheckCircle2,
  Wrench,
  Wind,
  Hammer,
  Sparkles,
  Image as ImageIcon,
  FileText,
  ArrowRight,
  Zap,
  ChevronDown,
  Maximize2,
  PaintBucket,
  Loader2,
  LocateFixed,
} from 'lucide-react';
import { toast } from 'sonner';
import { combineLocalDateTimeToIso, todayLocalDateString } from '../../../lib/schedule-time';
import { Button } from '../ds/Button';
import { iconForCategorySlug } from '../../../lib/provider/available-jobs-adapter';
import { SegmentedTimePicker } from '../ds/SegmentedTimePicker';
import { TextField } from '../ds/TextField';
import { useSwipe } from '../../hooks/useSwipe';
import type { DirectRequestTarget } from '../../Root';
import { useIntakeLang } from '../../features/request-intake/useIntakeLang';
import { useAddresses } from '../../hooks/seeker/useAddresses';
import { useCreateServiceRequest } from '../../hooks/seeker/useCreateServiceRequest';
import { reverseGeocode } from '../../../lib/reverse-geocode';
import { uploadAll } from '../../../lib/media-api';
import { MediaUploadError, mediaUploadErrorMessage } from '../../../lib/request-media/upload-error';
import { formatServiceAddressForDisplay } from '../../../lib/address-display';
import { useServiceCategories } from '../../../lib/use-service-categories';
import { JobServicePicker } from './JobServicePicker';
import {
  useRequestIntake,
  type RequestIntakeRecovery,
} from '../../features/request-intake/useRequestIntake';
import { RequestIntakePanel } from '../../features/request-intake/RequestIntakePanel';
import { IntakeReviewCard } from '../../features/request-intake/IntakeReviewCard';
import { useRequestDialogFocus } from '../../features/request-intake/useRequestDialogFocus';
// Web-safe local constant — NOT imported from contracts. A runtime value
// import from the CJS contracts package would force its dist into the
// browser bundle and throw `exports is not defined`. The backend mirrors
// this cap independently. See lib/request-media/constants.ts.
import { MAX_REQUEST_MEDIA_ITEMS } from '../../../lib/request-media/constants';

// The map is needed only after the customer reviews the detailed work scope.
// Keep its renderer and Leaflet out of the initial question step.
const JobLocationMap = lazy(() => import('./JobLocationMap'));

// ─── Service config ───────────────────────────────────────────────────────────
const SERVICE_CONFIG: Record<string, { icon: React.ReactNode; color: string; bg: string }> = {
  // English keys
  Plumbing: { icon: <Wrench size={20} />, color: 'text-blue-600', bg: 'bg-blue-100' },
  'AC Repair': { icon: <Wind size={20} />, color: 'text-cyan-600', bg: 'bg-cyan-100' },
  Carpentry: { icon: <Hammer size={20} />, color: 'text-orange-700', bg: 'bg-orange-100' },
  Cleaning: { icon: <Sparkles size={20} />, color: 'text-green-600', bg: 'bg-green-100' },
  Electrical: { icon: <Zap size={20} />, color: 'text-amber-600', bg: 'bg-amber-100' },
  Painting: { icon: <PaintBucket size={20} />, color: 'text-purple-600', bg: 'bg-purple-100' },
  General: { icon: <Wrench size={20} />, color: 'text-slate-600', bg: 'bg-slate-100' },
  // Arabic keys
  سباكة: { icon: <Wrench size={20} />, color: 'text-blue-600', bg: 'bg-blue-100' },
  تكييف: { icon: <Wind size={20} />, color: 'text-cyan-600', bg: 'bg-cyan-100' },
  نجارة: { icon: <Hammer size={20} />, color: 'text-orange-700', bg: 'bg-orange-100' },
  تنظيف: { icon: <Sparkles size={20} />, color: 'text-green-600', bg: 'bg-green-100' },
  كهرباء: { icon: <Zap size={20} />, color: 'text-amber-600', bg: 'bg-amber-100' },
  دهانات: { icon: <PaintBucket size={20} />, color: 'text-purple-600', bg: 'bg-purple-100' },
};

// ─── Extracted Components (Moved outside to prevent re-creation during render) ─
const BackChevron = ({ dir }: { dir: string }) =>
  dir === 'rtl' ? (
    <ChevronRight size={20} className="text-slate-700" />
  ) : (
    <ChevronLeft size={20} className="text-slate-700" />
  );

// ─── Step Progress ────────────────────────────────────────────────────────────
function StepProgress({
  current,
  total,
  labels,
}: {
  current: number;
  total: number;
  labels: string[];
}) {
  return (
    <div className="px-5 py-4">
      <div className="h-1.5 bg-slate-100 rounded-full mb-3 overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-amber-500 to-orange-500 rounded-full transition-all duration-500"
          style={{ width: `${(current / total) * 100}%` }}
        />
      </div>
      <div className="flex items-center justify-between">
        {labels.map((label, i) => (
          <div key={label} className="flex items-center gap-1.5">
            <div
              className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 transition-all ${
                i + 1 < current
                  ? 'bg-amber-500'
                  : i + 1 === current
                    ? 'bg-amber-500 ring-2 ring-amber-200'
                    : 'bg-slate-200'
              }`}
            >
              {i + 1 < current ? (
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="white"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <span
                  className={i + 1 === current ? 'text-white' : 'text-slate-400'}
                  style={{ fontSize: '9px', fontWeight: 800 }}
                >
                  {i + 1}
                </span>
              )}
            </div>
            <span
              style={{
                fontSize: '10px',
                fontWeight: i + 1 === current ? 700 : 500,
                color: i + 1 <= current ? '#F59E0B' : '#94a3b8',
              }}
            >
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
// Comma-split heuristic — same as SavedAddressesPage's. Used when the
// user typed/edited the address text and we cannot use the saved
// addressId path.
function splitFullAddress(full: string): {
  line1: string;
  city: string;
  country: string;
} {
  const parts = full
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length >= 3) {
    const country = parts.pop() as string;
    const city = parts.pop() as string;
    const line1 = parts.join(', ');
    return { line1, city, country };
  }
  if (parts.length === 2) {
    return { line1: parts[0], city: parts[1], country: parts[1] };
  }
  const single = parts[0] ?? full.trim();
  return {
    line1: single,
    city: single,
    country: single.length >= 2 ? single : `${single}.`,
  };
}

// ─── Geolocation state machine ────────────────────────────────────────────────
type GeoState =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'success'; lat: number; lng: number }
  | { status: 'error'; reason: 'denied' | 'unsupported' | 'failed' };

// ─── Phase 3: media upload ────────────────────────────────────────────────────
//
// Each picked file gets an object URL so we can render a thumbnail
// before the actual upload pipeline ships. The URL MUST be revoked
// when the item is removed (and en-masse when the modal closes /
// unmounts) — otherwise every File hangs around in browser memory
// for the lifetime of the document.
//
// `id` is a synthetic key for React reconciliation; File names are
// not unique (a user can pick "IMG_001.jpg" twice from different
// folders) so we don't use them as keys.
interface MediaItem {
  id: string;
  file: File;
  previewUrl: string;
  isVideo: boolean;
}

// Shared cap (single source of truth in @homeservicemarketplace/contracts),
// enforced identically by the backend presign + create-request DTOs.
const MAX_MEDIA_ITEMS = MAX_REQUEST_MEDIA_ITEMS;
const ACCEPTED_MEDIA = 'image/*,video/*';

function makeMediaItem(file: File): MediaItem {
  return {
    // crypto.randomUUID would be cleaner but is gated behind secure
    // contexts in older browsers; this is a fine collision-free key
    // for a per-modal list capped at MAX_MEDIA_ITEMS.
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    file,
    previewUrl: URL.createObjectURL(file),
    isVideo: file.type.startsWith('video/'),
  };
}

// ─── Props ────────────────────────────────────────────────────────────────────
interface JobWizardModalProps {
  target?: DirectRequestTarget;
  onDirectComplete?: () => void;
  service: string;
  // Backend ServiceCategory.id for a category-prefilled entry. Generic and
  // search entries require the user to select an active listed service.
  categoryId?: string | null;
  ownerId?: string;
  recovery?: RequestIntakeRecovery | null;
  onSessionExpired?: (recovery: RequestIntakeRecovery) => void;
  onRecoveryConsumed?: () => void;
  // Display context only. The API derives ownership from the authenticated
  // session; this identity is never included in the publication payload.
  requester: { displayName: string; isProvider: boolean };
  isOpen: boolean;
  onClose: () => void;
}

// ─────────────────────────────────────────────────────────────────────────────
export function JobWizardModal({
  target,
  onDirectComplete,
  service,
  categoryId,
  ownerId,
  recovery,
  onSessionExpired,
  onRecoveryConsumed,
  requester,
  isOpen,
  onClose,
}: JobWizardModalProps) {
  const { t, dir, lang } = useIntakeLang();
  const langKey: 'en' | 'ar' = lang === 'ar' ? 'ar' : 'en';

  const [step, setStep] = useState(1);
  const [notes, setNotes] = useState('');
  const [chosenCategoryId, setChosenCategoryId] = useState('');
  const catalog = useServiceCategories();
  const categories = (catalog.data ?? []).filter((category) => category.isLeaf);
  const chosenCategory = categories.find((category) => category.id === chosenCategoryId);
  const effectiveCategoryId = categoryId ?? chosenCategory?.id ?? null;
  const categoryReady = Boolean(categoryId || (catalog.isSuccess && chosenCategory));
  const activeCategory = categories.find((category) => category.id === effectiveCategoryId);
  const intake = useRequestIntake({
    categoryId: effectiveCategoryId,
    categorySlug: activeCategory?.slug,
    initialDescription: notes,
    enabled: isOpen,
    ownerId,
    recovery,
    onSessionExpired,
    onRecoveryConsumed,
  });
  const [intakeReviewMode, setIntakeReviewMode] = useState(false);
  const intakeCanAdvance = intake.resolved && (!intake.supported || intake.canReview);
  useEffect(() => {
    setIntakeReviewMode(false);
  }, [effectiveCategoryId]);
  const serviceLabel = chosenCategory
    ? lang === 'ar'
      ? chosenCategory.labelAr || chosenCategory.labelEn
      : chosenCategory.labelEn
    : service;

  // Search is a description, not authority to guess a matching category.
  // Keep it when the seeker explicitly selects the listed service below.
  useEffect(() => {
    if (isOpen && !categoryId && service !== 'General') {
      setNotes((current) => current || service);
    }
  }, [isOpen, categoryId, service]);
  // `address` is ALWAYS the full raw string (the geocoder's
  // formattedAddress or the user's typed text). It is what gets
  // submitted as line1 and what the geocoded-city retention check reads,
  // so it stays untouched for DB / provider matching. Only the DISPLAYED
  // value is compacted at rest (see `addressFocused` below) — Sprint 7.14.
  const [address, setAddress] = useState('');
  const [addressFocused, setAddressFocused] = useState(false);
  const [schedule, setSchedule] = useState<'asap' | 'later'>('asap');
  // Slice 4.1 fix (defect: static "Mar 15, 2026" / "10:00 AM"): the
  // user now picks real date + time via HTML5 inputs. The two pieces
  // are stored separately so the inputs are controlled cleanly; we
  // combine them into an ISO string at submit time.
  const [scheduleDate, setScheduleDate] = useState<string>(''); // YYYY-MM-DD
  const [scheduleTime, setScheduleTime] = useState<string>(''); // HH:MM
  // Slice 4.1 fix (defect: synthetic "GPS detected" with no real
  // navigator.geolocation call): real lat/lng is captured only when
  // the user clicks the "Use my current location" button.
  const [geo, setGeo] = useState<GeoState>({ status: 'idle' });
  const [capturedCoords, setCapturedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationCenterRequestId, setLocationCenterRequestId] = useState(0);
  // Sprint 7.x — clean city/country captured from the geocoder.
  //
  // The wizard's address text is a free-form string; without a structured
  // companion, the only way to derive a city for the manualAddress payload
  // was the comma-pop heuristic in `splitFullAddress`. That heuristic is
  // brittle for multi-segment Nominatim/Google display names like
  // "King Fahd Rd, Sheikh Maqsood, Aleppo, Aleppo Governorate, Syria"
  // — pop-from-end picks "Aleppo Governorate" as city when the actual
  // city Google/Nominatim already gave us is "Aleppo". The provider
  // feed then matches on the wrong key and the request is invisible.
  //
  // Fix: persist the geocoder's strict `city` + `country` whenever
  // reverseGeocode resolves with status === 'ok' AND a non-empty city.
  // Stays the source of truth for the manualAddress payload as long as
  // the user keeps the city in the address text. Cleared when the user
  // edits the text past recognition (see `handleAddressChange`) so a
  // fully-retyped "Damascus, Syria" doesn't silently keep routing to
  // the previously-resolved Aleppo.
  const [geocoded, setGeocoded] = useState<{ city: string; country: string } | null>(null);
  // Phase 3 — real native HTML5 media upload. `uploads` was previously a
  // string[] of mock CSS class names; it now holds File objects + their
  // object-URL previews. Object URLs are revoked when an item is removed
  // OR when the modal closes / unmounts so we never leak memory.
  const [uploads, setUploads] = useState<MediaItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // R07 — one logical submit keeps one replay key across HTTP retries.
  const createIdempotencyKeyRef = useRef<string | null>(null);
  const publicationInFlightRef = useRef(false);
  const locationGenerationRef = useRef(0);
  const uploadErrorToastRef = useRef<string | number | null>(null);
  const uploadFeedbackActiveRef = useRef(isOpen);
  const dismissUploadErrorToast = useCallback(() => {
    if (uploadErrorToastRef.current === null) return;
    toast.dismiss(uploadErrorToastRef.current);
    uploadErrorToastRef.current = null;
  }, []);
  useEffect(() => {
    uploadFeedbackActiveRef.current = isOpen;
    return () => {
      uploadFeedbackActiveRef.current = false;
      dismissUploadErrorToast();
    };
  }, [isOpen, dismissUploadErrorToast]);
  const showUploadErrorToast = () => {
    if (!uploadFeedbackActiveRef.current) return;
    // Each attempt owns its returned ID, so a queued dismissal of the old
    // failure cannot remove a new failure or an unrelated notification.
    uploadErrorToastRef.current = toast.error(
      lang === 'ar' ? 'فشل رفع الصور' : 'Photo upload failed',
    );
  };
  const [isPublishing, setIsPublishing] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  // Phase 7 — covers the entire two-stage upload flow (presign +
  // parallel PUTs) so the submit button stays in the loading state
  // for as long as bytes are still in flight. Without this the
  // button's loading visual would flicker off between presign +
  // PUT, and a user could double-tap during the gap.
  const [isUploading, setIsUploading] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const addressesQuery = useAddresses();
  const createMut = useCreateServiceRequest();
  // Phase 7 — loading covers BOTH stages of the submit flow:
  //   stage 1: presign + parallel PUTs (isUploading)
  //   stage 2: POST /v1/me/requests (createMut.isPending)
  // The submit button's `state="loading"` is bound to this so the
  // user sees one continuous busy state rather than a flicker
  // between the two requests.
  const isPosting = isPublishing || isUploading || createMut.isPending;

  // Default the address field to the user's saved default (or first
  // address) on open.
  const defaultAddress = useMemo(() => {
    const list = addressesQuery.data ?? [];
    return list.find((a) => a.isDefault) ?? list[0] ?? null;
  }, [addressesQuery.data]);

  useEffect(() => {
    if (!isOpen) return;
    if (address.trim().length > 0) return;
    if (defaultAddress) {
      const composed = [defaultAddress.line1, defaultAddress.city, defaultAddress.country]
        .filter((p) => p && p.trim().length > 0)
        .join(', ');
      if (composed.length > 0) setAddress(composed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, defaultAddress]);

  const {
    onTouchStart: handleTouchStart,
    onTouchMove: handleTouchMove,
    onTouchEnd: handleTouchEnd,
    dragY,
  } = useSwipe({
    onSwipeUp: () => setExpanded(true),
    onSwipeDown: () => setExpanded(false),
    threshold: 60,
  });

  const serviceStyleKey = activeCategory
    ? (
        {
          plumbing: 'Plumbing',
          electrical: 'Electrical',
          'ac-repair': 'AC Repair',
          cleaning: 'Cleaning',
          carpentry: 'Carpentry',
          painting: 'Painting',
        } as Record<string, string>
      )[activeCategory.slug]
    : serviceLabel;
  const cfg = serviceStyleKey
    ? (SERVICE_CONFIG[serviceStyleKey] ?? SERVICE_CONFIG.General)
    : {
        ...SERVICE_CONFIG.General,
        icon: <span aria-hidden="true">{iconForCategorySlug(activeCategory?.slug ?? null)}</span>,
      };

  // Phase 3 — open the system file picker. The hidden <input> below
  // (in the JSX) carries `accept="image/*,video/*"` + `capture="environment"`
  // so mobile browsers prompt the user to take a photo / record a
  // video OR pick from the gallery. Desktop browsers ignore `capture`
  // and just open the file dialog.
  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleFilesPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    // Snapshot NOW. The FileList is live: resetting the input below empties
    // it, and React may run the updater after that reset when other state
    // updates are pending, which silently dropped the selected files.
    const selected = Array.from(list);
    setUploads((prev) => {
      const remaining = Math.max(0, MAX_MEDIA_ITEMS - prev.length);
      if (remaining === 0) {
        toast.warning(
          lang === 'ar'
            ? `الحد الأقصى ${MAX_MEDIA_ITEMS} ملفات.`
            : `You can attach up to ${MAX_MEDIA_ITEMS} files.`,
        );
        return prev;
      }
      // Truncate to the remaining slots and warn when the picked batch
      // would have exceeded the cap, so the user understands why not
      // every selected file appeared.
      if (selected.length > remaining) {
        toast.warning(
          lang === 'ar'
            ? `الحد الأقصى ${MAX_MEDIA_ITEMS} ملفات.`
            : `You can attach up to ${MAX_MEDIA_ITEMS} files.`,
        );
      }
      const picked = selected.slice(0, remaining).map(makeMediaItem);
      return [...prev, ...picked];
    });
    // Reset the input so picking the same file twice still triggers
    // a change event.
    e.target.value = '';
  };

  const removeUpload = (id: string) => {
    setUploads((prev) => {
      const target = prev.find((m) => m.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((m) => m.id !== id);
    });
  };

  // Memory hygiene: revoke every outstanding object URL when the
  // component unmounts. We deliberately use a ref-style "current
  // uploads" snapshot via the cleanup closure so the effect doesn't
  // need `uploads` in its dep array (which would re-run cleanup on
  // every keystroke and prematurely revoke live URLs).
  useEffect(() => {
    return () => {
      // `uploads` is captured from the latest render via the closure
      // setter trick — we read it imperatively right before unmount.
      setUploads((current) => {
        for (const item of current) URL.revokeObjectURL(item.previewUrl);
        return [];
      });
    };
  }, []);

  // Slice 4.1: real browser geolocation. Triggered by user click on
  // "Use my current location" — never auto-fires because browsers
  // reject silent geolocation prompts and we don't want to ask for
  // permission on modal open.
  //
  // Phase 2 Bug 3: after capturing coords we now reverse-geocode them
  // through the Google Maps Geocoding API and auto-fill the address
  // input. Reverse-geocoding never throws — `reverseGeocode` returns a
  // typed result so a missing API key, network failure, or "no match"
  // simply produces a `partial` outcome (formatted lat/lng) and a
  // toast asking the user to verify.
  // Reverse-geocode the captured coords and update the address field.
  // Shared between the "Use my current location" button (initial
  // capture) and the marker drag-end (subsequent refinement) so the
  // address text stays in sync with whatever the pin is pointing at.
  // Never throws — `reverseGeocode` returns a typed result for every
  // failure path; the worst case is a formatted lat/lng string and a
  // toast asking the user to verify.
  const applyReverseGeocode = async (lat: number, lng: number) => {
    const generation = locationGenerationRef.current;
    const result = await reverseGeocode(lat, lng);
    if (publicationInFlightRef.current || generation !== locationGenerationRef.current) return;
    setAddress(result.formattedAddress);
    if (result.status === 'ok' && result.city.trim().length > 0) {
      // Authoritative city/country from the geocoder. Survives user
      // edits to the address text (line1 / apt number / building name)
      // so the provider feed keeps matching on the right key.
      setGeocoded({ city: result.city, country: result.country });
      return;
    }
    // Partial outcome OR an OK without a city-typed component (rare —
    // remote points that resolve only to a country). Either way we have
    // no trustworthy city, so clear any stale value and let
    // `splitFullAddress` take over at submit.
    setGeocoded(null);
    if (result.status !== 'ok') {
      toast.warning(
        lang === 'ar'
          ? 'تعذّر العثور على عنوان مطابق. تم إدخال الإحداثيات — يرجى التحقق منها.'
          : "Couldn't resolve a street address. Coordinates were filled in — please verify.",
      );
    }
  };

  // Setter passed to the address TextField. The user can freely type
  // street detail / apartment numbers / building names without losing
  // the geocoded city — but if they retype the text past recognition
  // (geocoded city no longer appears in the new value, case-insensitive)
  // we drop the captured city so the manualAddress payload reverts to
  // the comma-split heuristic instead of misrouting the request.
  const handleAddressChange = (next: string) => {
    if (publicationInFlightRef.current) return;
    locationGenerationRef.current += 1;
    setGeo((current) => (current.status === 'pending' ? { status: 'idle' } : current));
    setAddress(next);
    if (geocoded && !next.toLowerCase().includes(geocoded.city.toLowerCase())) {
      setGeocoded(null);
    }
  };

  const handleRequestLocation = () => {
    if (publicationInFlightRef.current) return;
    const generation = ++locationGenerationRef.current;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeo({ status: 'error', reason: 'unsupported' });
      toast.error(
        lang === 'ar'
          ? 'متصفحك لا يدعم تحديد الموقع. اكتب العنوان يدوياً.'
          : 'Your browser does not support geolocation. Type the address manually.',
      );
      return;
    }
    setGeo({ status: 'pending' });
    // Job-creation is a write-once flow — we want the seeker's CURRENT
    // position, not a 60 s-stale fix the UA might have cached from a
    // different floor / building. enableHighAccuracy: true pulls GPS
    // (or multi-WiFi triangulation) instead of the coarse cell-tower
    // fallback. The synchronous `getCurrentPosition` call doesn't
    // throw, but the defensive try/catch wraps any future change in
    // the UA's permission gate that could hypothetically synchronously
    // reject (e.g. Permissions Policy iframe blocks).
    try {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          if (publicationInFlightRef.current || generation !== locationGenerationRef.current)
            return;
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          setGeo({ status: 'success', lat, lng });
          setCapturedCoords({ lat, lng });
          setLocationCenterRequestId((current) => current + 1);
          await applyReverseGeocode(lat, lng);
        },
        (err) => {
          if (publicationInFlightRef.current || generation !== locationGenerationRef.current)
            return;
          // 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT.
          // We collapse 2/3 into "failed" because they're indistinguishable
          // to the user and the recovery path is the same: type the
          // address. A toast surfaces the error so the user notices
          // even when the inline `geo` state is off-screen behind the
          // map preview.
          if (err.code === 1) setGeo({ status: 'error', reason: 'denied' });
          else setGeo({ status: 'error', reason: 'failed' });
          toast.error(
            lang === 'ar'
              ? 'تعذّر تحديد موقعك. تحقق من إذن الموقع وحاول مجدداً.'
              : 'Could not detect location. Please check your permissions.',
          );
        },
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
      );
    } catch {
      setGeo({ status: 'error', reason: 'failed' });
      toast.error(
        lang === 'ar'
          ? 'تعذّر تحديد موقعك. تحقق من إذن الموقع وحاول مجدداً.'
          : 'Could not detect location. Please check your permissions.',
      );
    }
  };

  // When the user drags the map pin to refine its position, capture
  // the new coords AND re-trigger the reverse-geocode so the address
  // input stays bi-directionally synced with the map. Without this,
  // the text input would only auto-update on initial geolocation;
  // subsequent pin drags would leave a stale street name.
  const handleMapCoordsChange = (next: { lat: number; lng: number }) => {
    if (publicationInFlightRef.current) return;
    locationGenerationRef.current += 1;
    setGeo({ status: 'success', lat: next.lat, lng: next.lng });
    setCapturedCoords(next);
    void applyReverseGeocode(next.lat, next.lng);
  };

  // Aleppo fallback used when the user has not (yet) granted geolocation
  // and no coords have been captured. The map still renders so the
  // operator can drop a pin manually instead of seeing a placeholder.
  const ALEPPO_FALLBACK: [number, number] = [36.2012, 37.1612];

  const handlePost = async (): Promise<void> => {
    // Re-entrancy guard: the submit button already disables in
    // loading state, but a tap during the brief presign→PUT gap
    // could still fire twice without this check.
    if (publicationInFlightRef.current || isUploading || createMut.isPending) return;
    dismissUploadErrorToast();

    // A generic/search entry must resolve to an explicitly selected active
    // leaf. Uncategorized requests never enter a provider's matching feed.
    if (!categoryReady || !effectiveCategoryId) {
      setStep(1);
      return;
    }

    if (!intake.resolved || (intake.supported && !intake.reviewed)) {
      setPostError(t('intakeDescriptionReviewNeeded'));
      setStep(1);
      return;
    }

    setPostError(null);
    const trimmedAddress = address.trim();
    if (!trimmedAddress) {
      setPostError(
        lang === 'ar'
          ? 'الرجاء إدخال العنوان أو إضافته من العناوين المحفوظة.'
          : 'Please enter an address (or add one from Saved Addresses).',
      );
      return;
    }

    // Slice 4.1 fix: build a real ISO scheduledAt for LATER. ASAP
    // sends null so the backend accepts the request. The previous
    // build sent neither, and the LATER path silently dropped the
    // user's selection because there wasn't a real one.
    let scheduledAt: string | null = null;
    if (schedule === 'later') {
      if (!scheduleDate || !scheduleTime) {
        setPostError(t('scheduleLaterRequiresDateTime'));
        return;
      }
      const iso = combineLocalDateTimeToIso(scheduleDate, scheduleTime);
      if (!iso) {
        setPostError(t('scheduleLaterRequiresDateTime'));
        return;
      }
      // Reject past selections client-side — the backend rejects them
      // too, but a friendly inline error is faster than a round-trip.
      if (new Date(iso).getTime() <= Date.now()) {
        setPostError(t('scheduleInPast'));
        return;
      }
      scheduledAt = iso;
    }

    // Freeze the confirmed revision and all mutable publication inputs through uploads and create.
    publicationInFlightRef.current = true;
    locationGenerationRef.current += 1;
    setGeo((current) => (current.status === 'pending' ? { status: 'idle' } : current));
    setIsPublishing(true);

    // Phase 7 (frontend wire) — upload binary media BEFORE creating
    // the request. Pipeline:
    //   1. POST /v1/media/presigned-url with one entry per File
    //   2. PUT each File in parallel to its returned uploadUrl
    //   3. POST /v1/media/request-attachments/finalize so the server
    //      verifies what was stored
    //   4. Pass the confirmed asset ids into createServiceRequest as
    //      `mediaAssetIds` (R06: the API accepts ids, never URLs)
    // If ANY upload fails the whole submit aborts — we'd rather
    // show "couldn't upload, please try again" than persist a job
    // with half its photos.
    let mediaAssetIds: string[] = [];
    if (uploads.length > 0) {
      setIsUploading(true);
      try {
        mediaAssetIds = await uploadAll(uploads.map((m) => m.file));
      } catch (err) {
        publicationInFlightRef.current = false;
        setIsPublishing(false);
        const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
        if (err instanceof MediaUploadError) {
          setPostError(mediaUploadErrorMessage(err, langKey));
          showUploadErrorToast();
        } else if (status === 400) setPostError(t('requestPostFailedValidation'));
        else if (status === 401) setPostError(t('requestPostFailedAuth'));
        else {
          setPostError(mediaUploadErrorMessage(err, langKey));
          showUploadErrorToast();
        }
        return;
      } finally {
        setIsUploading(false);
      }
    }

    // If the typed address still matches the default address line
    // exactly, forward addressId so the backend snapshots from the
    // authoritative DB row (which already has lat/lng if present).
    // Otherwise the user typed/edited it, so forward manualAddress —
    // attaching the captured lat/lng when geolocation succeeded.
    const composedDefault = defaultAddress
      ? [defaultAddress.line1, defaultAddress.city, defaultAddress.country]
          .filter((p) => p && p.trim().length > 0)
          .join(', ')
      : '';
    const useDefaultId = defaultAddress !== null && composedDefault === trimmedAddress;
    const split = splitFullAddress(trimmedAddress);
    // Prefer the geocoder's strict city/country when we have them.
    // Falls back to the comma-pop heuristic for the all-manual path
    // (user typed an address without ever using geolocation / drag).
    const cleanCity = geocoded ? geocoded.city : split.city;
    const cleanCountry = geocoded && geocoded.country ? geocoded.country : split.country;
    const lat = capturedCoords?.lat ?? null;
    const lng = capturedCoords?.lng ?? null;

    if (!createIdempotencyKeyRef.current) {
      createIdempotencyKeyRef.current =
        globalThis.crypto?.randomUUID?.() ??
        'req-' +
          Date.now() +
          '-' +
          Math.random().toString(36).slice(2) +
          '-' +
          Math.random().toString(36).slice(2);
    }

    createMut.mutate(
      {
        idempotencyKey: createIdempotencyKeyRef.current,
        ...(target ? { targetProviderHandle: target.handle } : {}),
        categoryId: effectiveCategoryId,
        customServiceText: null,
        description: intake.supported
          ? intake.session?.description || null
          : notes.trim().length > 0
            ? notes.trim()
            : null,
        ...(intake.supported && intake.session
          ? {
              intakeId: intake.session.id,
              intakeRevision: intake.session.revision,
              intakeLocale: langKey,
            }
          : {}),
        // Empty array when the seeker attached nothing — explicit so
        // the backend's `?? []` fallback never matters.
        mediaAssetIds,
        scheduleType: schedule === 'asap' ? 'ASAP' : 'LATER',
        scheduledAt,
        addressId: useDefaultId ? defaultAddress!.id : null,
        manualAddress: useDefaultId
          ? null
          : {
              line1: split.line1,
              city: cleanCity,
              country: cleanCountry,
              ...(lat !== null ? { lat } : {}),
              ...(lng !== null ? { lng } : {}),
            },
      },
      {
        onSuccess: () => {
          publicationInFlightRef.current = false;
          setIsPublishing(false);
          dismissUploadErrorToast();
          setStep(3);
        },
        onError: (err) => {
          publicationInFlightRef.current = false;
          setIsPublishing(false);
          const status =
            (err as { response?: { status?: number } } | undefined)?.response?.status ?? null;
          if (target && (status === 409 || status === 404)) {
            setPostError(
              lang === 'ar'
                ? 'لم يعد المهني متاحًا لهذا الطلب. حدّث ملفه في الدليل وحاول مجددًا.'
                : 'This provider is no longer available for this request. Refresh their profile and try again.',
            );
          } else if (target && status === 400) {
            setPostError(
              lang === 'ar'
                ? 'تحقّق من تفاصيل الطلب وأن العنوان ضمن منطقة عمل المهني.'
                : 'Check your request and make sure the address is in this provider’s work area.',
            );
          } else if (status === 400) setPostError(t('requestPostFailedValidation'));
          else if (status === 401) setPostError(t('requestPostFailedAuth'));
          else setPostError(t('requestPostFailedGeneric'));
        },
      },
    );
  };

  const closeAndReset = () => {
    uploadFeedbackActiveRef.current = false;
    dismissUploadErrorToast();
    locationGenerationRef.current += 1;
    setStep(1);
    setNotes('');
    // Phase 3 — revoke every object URL before clearing the list.
    // Skipping this would leave the picked Files (potentially many MB
    // each) anchored in memory until the document unloads.
    for (const item of uploads) URL.revokeObjectURL(item.previewUrl);
    setUploads([]);
    setSchedule('asap');
    setScheduleDate('');
    setScheduleTime('');
    setGeo({ status: 'idle' });
    setCapturedCoords(null);
    setLocationCenterRequestId(0);
    setAddress('');
    setGeocoded(null);
    setPostError(null);
    setChosenCategoryId('');
    createIdempotencyKeyRef.current = null;
    setIntakeReviewMode(false);
    intake.reset();
    onClose();
    if (target && step === 3) onDirectComplete?.();
  };

  const handleClose = async () => {
    if (publicationInFlightRef.current || isPosting || intake.busy) return;
    if (intake.session && !(await intake.flush())) return;
    closeAndReset();
  };

  const handleCloseWithoutSaving = () => {
    if (publicationInFlightRef.current || isPosting || intake.busy) return;
    closeAndReset();
  };

  const handleCategoryChange = async (id: string) => {
    if (intake.busy || (intake.session && !(await intake.flush()))) return;
    setChosenCategoryId(id);
  };

  const handleFirstNext = async () => {
    if (!intakeCanAdvance) return;
    if (!intake.supported) {
      setStep(2);
      return;
    }
    if (!intakeReviewMode) {
      if (await intake.flush()) setIntakeReviewMode(true);
      return;
    }
    if (await intake.review()) setStep(2);
  };

  const dialogRef = useRequestDialogFocus(isOpen, handleClose, step);

  const stepLabels = [t('mediaAndBrief'), t('locationAndTime'), t('confirm')];

  // Format the user-selected date+time for the success summary so it
  // reflects what they actually picked, not the legacy hardcoded
  // strings.
  const successScheduleLabel = (() => {
    if (schedule === 'asap') return t('asapFull');
    if (!scheduleDate || !scheduleTime) return '';
    const iso = combineLocalDateTimeToIso(scheduleDate, scheduleTime);
    if (!iso) return '';
    const d = new Date(iso);
    const dateStr = d.toLocaleDateString(langKey === 'ar' ? 'ar-SA' : 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timeStr = d.toLocaleTimeString(langKey === 'ar' ? 'ar-SA' : 'en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
    return `${dateStr} · ${timeStr}`;
  })();

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-hidden={!isOpen}
      aria-label={t('postJob')}
      dir={dir}
      className={`absolute inset-0 z-50 flex flex-col justify-end transition-all duration-300 ${
        isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
    >
      {/* Backdrop */}
      {step < 3 && (
        <div
          className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
          onClick={expanded ? undefined : handleClose}
        />
      )}

      {/* Sheet */}
      <div
        className={`relative bg-white flex flex-col transition-all duration-400 ease-[cubic-bezier(0.32,0.72,0,1)] ${
          step === 3 ? 'rounded-none h-full' : expanded ? 'rounded-none h-full' : 'rounded-t-3xl'
        } ${isOpen ? 'translate-y-0' : 'translate-y-full'}`}
        style={{
          maxHeight: step === 3 || expanded ? '100%' : '90vh',
          transform: isOpen ? `translateY(${Math.min(dragY * 0.15, 0)}px)` : 'translateY(100%)',
        }}
      >
        {step < 3 && (
          <div
            className="flex flex-col items-center pt-3 pb-0 flex-shrink-0 cursor-grab active:cursor-grabbing"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <div className="w-12 h-1.5 rounded-full bg-slate-200 mb-1" />
            <div className="flex items-center gap-1 text-slate-400 pb-1">
              {expanded ? (
                <>
                  <ChevronDown size={12} />
                  <span style={{ fontSize: '10px' }}>{t('swipeDown')}</span>
                  <ChevronDown size={12} />
                </>
              ) : (
                <>
                  <Maximize2 size={10} />
                  <span style={{ fontSize: '10px' }}>{t('swipeUp')}</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* ── STEP 1: MEDIA & BRIEF ────────────────────────────────────────── */}
        {step === 1 && (
          <>
            <div className="flex items-center justify-between px-5 pt-4 pb-3 flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${cfg.bg}`}>
                  <span className={cfg.color}>{cfg.icon}</span>
                </div>
                <div>
                  <p className="text-slate-900" style={{ fontSize: '16px', fontWeight: 800 }}>
                    {t('postJob')}
                  </p>
                  <p className="text-slate-400" style={{ fontSize: '12px' }}>
                    {serviceLabel}
                  </p>
                </div>
              </div>
              <button
                onClick={handleClose}
                aria-label={t('cancel')}
                className="min-w-11 min-h-11 rounded-full bg-slate-100 flex items-center justify-center active:scale-90 focus-visible:outline-2 focus-visible:outline-amber-700"
              >
                <X size={16} className="text-slate-600" />
              </button>
            </div>

            <StepProgress current={1} total={3} labels={stepLabels} />

            <div className="flex-1 overflow-y-auto px-5" style={{ scrollbarWidth: 'none' }}>
              {!categoryId && (
                <JobServicePicker
                  categories={categories}
                  value={chosenCategoryId}
                  onChange={(id) => void handleCategoryChange(id)}
                  loading={catalog.isPending}
                  failed={catalog.isError}
                  onRetry={() => void catalog.refetch()}
                  lang={langKey}
                />
              )}
              {effectiveCategoryId && (
                <RequestIntakePanel
                  key={intake.session?.id ?? effectiveCategoryId}
                  controller={intake}
                  reviewMode={intakeReviewMode}
                  onEdit={() => setIntakeReviewMode(false)}
                  onCloseWithoutSaving={handleCloseWithoutSaving}
                />
              )}
              {target ? (
                <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-950">
                  {lang === 'ar' ? 'طلب خاص إلى ' : 'Private request to '}
                  <bdi>{target.name}</bdi>
                  {target.queued &&
                    (lang === 'ar' ? ' · انتظار الدور التالي' : ' · Next available slot')}
                </p>
              ) : (
                <>
                  {/* Phase 3 — hidden native file picker. `capture="environment"`
                  hints to mobile browsers that the rear camera is the
                  preferred source, but every modern mobile browser
                  honours this as a HINT, still surfacing the
                  "Take Photo / Record Video / Photo Library" sheet so
                  the user can choose. Desktop browsers ignore `capture`
                  and open the file dialog. The input stays in the DOM
                  (display:none) so React can manage focus + onChange. */}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPTED_MEDIA}
                    capture="environment"
                    multiple
                    onChange={handleFilesPicked}
                    style={{ display: 'none' }}
                    aria-hidden="true"
                    tabIndex={-1}
                    data-testid="job-wizard-media-input"
                  />

                  {/* Upload zone */}
                  <p
                    className="text-slate-700 mb-2.5"
                    style={{ fontSize: '13px', fontWeight: 600 }}
                  >
                    {t('uploadPhotos')}
                  </p>
                  <button
                    type="button"
                    onClick={openFilePicker}
                    disabled={uploads.length >= MAX_MEDIA_ITEMS}
                    className="w-full rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50/50 p-6 flex flex-col items-center gap-3 text-center active:bg-amber-50 transition-all mb-3 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <div className="w-14 h-14 rounded-2xl bg-amber-100 flex items-center justify-center">
                      <Camera size={24} className="text-amber-500" />
                    </div>
                    <div>
                      <p className="text-slate-700" style={{ fontSize: '13px', fontWeight: 600 }}>
                        {t('tapToUpload')}
                      </p>
                      <p className="text-slate-400 mt-0.5" style={{ fontSize: '11px' }}>
                        {t('uploadTypes')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500 text-white">
                      <Upload size={13} />
                      <span style={{ fontSize: '12px', fontWeight: 600 }}>{t('browseFiles')}</span>
                    </div>
                  </button>

                  {uploads.length > 0 && (
                    <div className="flex gap-2 mb-4 flex-wrap">
                      {uploads.map((item) => (
                        <div
                          key={item.id}
                          className="w-16 h-16 rounded-xl bg-slate-100 overflow-hidden relative"
                        >
                          {item.isVideo ? (
                            <>
                              {/* Video thumbnail: muted/playsInline so iOS
                              doesn't auto-pause + a play-icon overlay
                              so the visual rhythm stays clear at the
                              16x16 thumbnail size. */}
                              <video
                                src={item.previewUrl}
                                className="w-full h-full object-cover"
                                muted
                                playsInline
                                preload="metadata"
                              />
                              <div className="absolute inset-0 bg-black/30 flex items-center justify-center pointer-events-none">
                                <ImageIcon size={20} className="text-white opacity-90" />
                              </div>
                            </>
                          ) : (
                            <img
                              src={item.previewUrl}
                              alt={item.file.name}
                              className="w-full h-full object-cover"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => removeUpload(item.id)}
                            aria-label={lang === 'ar' ? 'حذف' : 'Remove'}
                            className="absolute -top-1.5 -end-1.5 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center shadow-sm"
                          >
                            <X size={9} />
                          </button>
                        </div>
                      ))}
                      {uploads.length < MAX_MEDIA_ITEMS && (
                        <button
                          type="button"
                          onClick={openFilePicker}
                          className="w-16 h-16 rounded-xl border-2 border-dashed border-slate-200 flex items-center justify-center active:bg-slate-50"
                          aria-label={lang === 'ar' ? 'إضافة' : 'Add more'}
                        >
                          <span
                            className="text-slate-400"
                            style={{ fontSize: '22px', lineHeight: 1 }}
                          >
                            +
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
              {!intake.supported && intake.resolved && (
                <div className="mb-4">
                  <p
                    className="text-slate-700 mb-2.5"
                    style={{ fontSize: '13px', fontWeight: 600 }}
                  >
                    {t('describeTheProblem')}
                  </p>
                  <TextField
                    label={t('additionalNotes')}
                    value={notes}
                    onChange={setNotes}
                    leadingIcon={<FileText size={16} />}
                    hint={t('notesHint')}
                    // Phase 1 Bug 2 — autosizing textarea so the seeker
                    // can describe the issue without being constrained
                    // to a single line. Starts at 3 visible rows and
                    // grows up to 10 before the field internally scrolls.
                    multiline
                    minRows={3}
                    maxRows={10}
                  />
                </div>
              )}
              <div className="h-2" />
            </div>

            <div className="flex-shrink-0 border-t border-slate-100 px-5 py-4 bg-white">
              <Button
                variant="primary"
                fullWidth
                state={categoryReady && intakeCanAdvance ? 'default' : 'disabled'}
                onClick={() => void handleFirstNext()}
                leadingIcon={<ArrowRight size={16} />}
              >
                {intake.supported
                  ? t(intakeReviewMode ? 'intakeReviewConfirm' : 'intakeReview')
                  : t('nextStep')}
              </Button>
            </div>
          </>
        )}

        {/* ── STEP 2: LOCATION & TIME ──────────────────────────────────────── */}
        {step === 2 && (
          <>
            <div className="flex items-center justify-between px-5 pt-4 pb-3 flex-shrink-0">
              <button
                onClick={() => {
                  if (!publicationInFlightRef.current) {
                    setIntakeReviewMode(false);
                    setStep(1);
                  }
                }}
                disabled={isPosting}
                aria-label={t('intakeEdit')}
                className="min-w-11 min-h-11 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center active:scale-90 focus-visible:outline-2 focus-visible:outline-amber-700 disabled:opacity-50"
              >
                <BackChevron dir={dir} />
              </button>
              <p className="text-slate-900" style={{ fontSize: '16px', fontWeight: 800 }}>
                {t('locationAndTime')}
              </p>
              <button
                onClick={handleClose}
                disabled={isPosting}
                aria-label={t('cancel')}
                className="min-w-11 min-h-11 rounded-full bg-slate-100 flex items-center justify-center active:scale-90 focus-visible:outline-2 focus-visible:outline-amber-700 disabled:opacity-50"
              >
                <X size={16} className="text-slate-600" />
              </button>
            </div>

            <StepProgress current={2} total={3} labels={stepLabels} />

            <div className="flex-1 overflow-y-auto px-5" style={{ scrollbarWidth: 'none' }}>
              <fieldset
                disabled={isPosting}
                aria-label={t('locationAndTime')}
                className="min-w-0 border-0 p-0"
              >
                {intake.supported && intake.session && (
                  <IntakeReviewCard session={intake.session} compact />
                )}
                <p className="text-slate-700 mb-2.5" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {t('serviceLocation')}
                </p>
                {/* Phase 4 Feature 4 (refined) — interactive map.
                  The map now ALWAYS renders: real captured coords win,
                  otherwise the Aleppo fallback so the user can drop
                  a pin manually even when geolocation is denied. The
                  category-specific divIcon makes the pin visually
                  match the requested service. Drag-end fires
                  handleMapCoordsChange which BOTH captures the new
                  lat/lng AND re-runs reverse-geocode so the address
                  text input below stays bi-directionally synced.
                  The floating "Locate Me" button (LocateFixed icon,
                  z-[1000] over the Leaflet panes) is the in-map
                  shortcut for triggering geolocation. */}
                <div
                  className={`relative ${isPosting ? 'pointer-events-none' : ''}`}
                  ref={(element) => {
                    if (element) element.inert = isPosting;
                  }}
                >
                  <Suspense
                    fallback={
                      <div
                        role="status"
                        className="flex h-[250px] items-center justify-center rounded-2xl bg-slate-100 text-sm text-slate-600"
                      >
                        {t('loading')}
                      </div>
                    }
                  >
                    <JobLocationMap
                      categorySlug={activeCategory?.slug ?? null}
                      lat={capturedCoords?.lat ?? null}
                      lng={capturedCoords?.lng ?? null}
                      centerRequestId={locationCenterRequestId}
                      onCoordsChange={isPosting ? undefined : handleMapCoordsChange}
                      ariaLabel={t('serviceLocation')}
                      placeholderLabel={
                        geo.status === 'success' ? t('locationCaptured') : t('gpsDetected')
                      }
                      centerFallback={ALEPPO_FALLBACK}
                      height={250}
                    />
                  </Suspense>
                  <button
                    type="button"
                    onClick={handleRequestLocation}
                    disabled={isPosting || geo.status === 'pending'}
                    aria-label={
                      geo.status === 'success'
                        ? t('locationCaptured')
                        : geo.status === 'pending'
                          ? t('detectingLocation')
                          : t('useMyCurrentLocation')
                    }
                    data-testid="job-wizard-locate-me"
                    className="absolute top-3 end-3 z-[1000] w-10 h-10 rounded-full bg-white shadow-lg border border-slate-200 flex items-center justify-center active:scale-90 transition-all disabled:opacity-60"
                  >
                    {geo.status === 'pending' ? (
                      <Loader2 size={16} className="animate-spin text-amber-600" />
                    ) : (
                      <LocateFixed
                        size={16}
                        className={geo.status === 'success' ? 'text-amber-600' : 'text-slate-600'}
                      />
                    )}
                  </button>
                </div>

                {geo.status === 'error' && (
                  <p
                    className="mt-3 px-3 py-2 rounded-xl bg-red-50 border border-red-100 text-red-700"
                    style={{ fontSize: '12px', fontWeight: 600 }}
                    role="alert"
                  >
                    {geo.reason === 'denied'
                      ? t('locationDenied')
                      : geo.reason === 'unsupported'
                        ? t('locationUnsupported')
                        : t('locationFailed')}
                  </p>
                )}

                <div className="mt-3 mb-4">
                  <TextField
                    label={t('address')}
                    // Compact display at rest — ONLY for geocoder-sourced
                    // addresses (the verbose "…حلب, محافظة حلب, سوريا"
                    // chains). Strips country/governorate/region/nahia/city
                    // using the geocoder's authoritative city/country. The
                    // raw `address` is revealed while editing so the user
                    // edits the real string and the geocoded-city retention
                    // check stays intact; the submitted value is always the
                    // raw `address`. Saved/typed addresses (geocoded=null)
                    // render verbatim.
                    value={
                      !addressFocused && geocoded
                        ? formatServiceAddressForDisplay({
                            line1: address,
                            city: geocoded.city,
                            country: geocoded.country,
                          }) || address
                        : address
                    }
                    onChange={handleAddressChange}
                    onFocus={() => setAddressFocused(true)}
                    onBlur={() => setAddressFocused(false)}
                    leadingIcon={<MapPin size={16} />}
                    hint={t('addressHint')}
                  />
                </div>

                <p className="text-slate-700 mb-2.5" style={{ fontSize: '13px', fontWeight: 600 }}>
                  {t('whenDoYouNeed')}
                </p>
                <div className="flex gap-2 mb-4">
                  {(['asap', 'later'] as const).map((opt) => (
                    <button
                      key={opt}
                      onClick={() => setSchedule(opt)}
                      className={`flex-1 py-3 rounded-2xl border-2 flex items-center justify-center gap-2 transition-all active:scale-95 ${
                        schedule === opt
                          ? 'border-amber-500 bg-amber-50'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${schedule === opt ? 'border-amber-500' : 'border-slate-300'}`}
                      >
                        {schedule === opt && <div className="w-2 h-2 rounded-full bg-amber-500" />}
                      </div>
                      {opt === 'asap' ? (
                        <Clock
                          size={14}
                          className={schedule === opt ? 'text-amber-600' : 'text-slate-400'}
                        />
                      ) : (
                        <Calendar
                          size={14}
                          className={schedule === opt ? 'text-amber-600' : 'text-slate-400'}
                        />
                      )}
                      <span
                        style={{ fontSize: '13px', fontWeight: 700 }}
                        className={schedule === opt ? 'text-amber-700' : 'text-slate-500'}
                      >
                        {opt === 'asap' ? t('asap') : t('scheduleLater')}
                      </span>
                    </button>
                  ))}
                </div>

                {schedule === 'later' && (
                  <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 mb-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p
                          className="text-slate-500 mb-2"
                          style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            textTransform: 'uppercase',
                            letterSpacing: '0.05em',
                          }}
                        >
                          {t('date')}
                        </p>
                        <label className="flex items-center gap-2 bg-white rounded-xl border border-slate-200 px-3 py-2.5 cursor-pointer">
                          <Calendar size={14} className="text-amber-500 flex-shrink-0" />
                          {/* Native HTML5 date picker. The visual frame is
                            unchanged from the slice-2 placeholder card. */}
                          <input
                            type="date"
                            value={scheduleDate}
                            min={todayLocalDateString()}
                            onChange={(e) => setScheduleDate(e.target.value)}
                            className="bg-transparent outline-none text-slate-700 w-full"
                            style={{ fontSize: '13px', fontWeight: 500 }}
                            aria-label={t('date')}
                          />
                        </label>
                      </div>
                    </div>
                    {/* Phase 4 Feature 3 — accessible time picker.
                      Native <input type="time"> was dropped: tap
                      target was tiny on Android and the platform UI
                      was inconsistent across iOS/Android/desktop.
                      The segmented picker (Morning/Afternoon/Evening
                      → 15-min pills) emits the same HH:MM string so
                      the rest of the post pipeline is unchanged. */}
                    <div className="mt-3">
                      <SegmentedTimePicker
                        value={scheduleTime}
                        onChange={setScheduleTime}
                        labels={{
                          timeOfDay: t('timeOfDay'),
                          morning: t('morning'),
                          afternoon: t('afternoon'),
                          evening: t('evening'),
                        }}
                      />
                    </div>
                  </div>
                )}

                {!target && schedule === 'asap' && (
                  <div className="flex items-start gap-2 bg-green-50 border border-green-200 rounded-2xl px-4 py-3 mb-4">
                    <div className="w-1.5 h-1.5 rounded-full bg-green-500 mt-1.5 flex-shrink-0 animate-pulse" />
                    <p className="text-green-700" style={{ fontSize: '12px', lineHeight: '1.5' }}>
                      {t('asapContext')}
                    </p>
                  </div>
                )}
                <div className="h-2" />
              </fieldset>
            </div>

            <div className="flex-shrink-0 border-t border-slate-100 px-5 py-4 bg-white">
              <div
                className="mb-3 rounded-xl bg-slate-50 p-3 text-start text-xs leading-relaxed text-slate-600"
                data-testid="request-publication-account"
              >
                <p>
                  {lang === 'ar'
                    ? 'تنشر هذا الطلب كعميل من حساب: '
                    : 'Posting as a customer from: '}
                  <bdi dir="auto" className="font-semibold text-slate-900">
                    {requester.displayName ||
                      (lang === 'ar' ? 'حسابك الحالي' : 'Your current account')}
                  </bdi>
                </p>
                {target && (
                  <p className="mt-1 font-bold">
                    {lang === 'ar'
                      ? 'يصل الطلب إلى هذا المهني وحده، '
                      : 'Only this provider receives the request, '}
                    <bdi>{target.name}</bdi>
                  </p>
                )}
                {!target && !requester.isProvider && (
                  <p className="mt-1">
                    {lang === 'ar'
                      ? 'يمكن لجميع المهنيين المؤهلين في منطقتك رؤية هذا الطلب وتقديم عروضهم.'
                      : 'Eligible professionals in your area can see this request and send offers.'}
                  </p>
                )}
                {requester.isProvider && !target && (
                  <p className="mt-1">
                    {lang === 'ar'
                      ? 'يمكن للمهنيين الآخرين المؤهلين رؤية طلبك. لن يظهر ضمن فرص العمل الخاصة بك في تطبيق المهني.'
                      : 'Other eligible professionals can see your request. It will not appear among your own job opportunities in the provider app.'}
                  </p>
                )}
              </div>
              {postError && (
                <p
                  className="mb-3 text-red-600"
                  style={{ fontSize: '12px', fontWeight: 600 }}
                  role="alert"
                >
                  {postError}
                </p>
              )}
              <Button
                variant="primary"
                state={
                  isPosting
                    ? 'loading'
                    : categoryReady && intake.resolved && (!intake.supported || intake.reviewed)
                      ? 'default'
                      : 'disabled'
                }
                fullWidth
                onClick={handlePost}
              >
                {target
                  ? lang === 'ar'
                    ? 'إرسال طلب خاص'
                    : 'Send private request'
                  : t('confirmJob')}
              </Button>
            </div>
          </>
        )}

        {/* ── STEP 3: SUCCESS ───────────────────────────────────────────────── */}
        {step === 3 && (
          <div className="flex-1 flex flex-col bg-white" style={{ minHeight: '100svh' }}>
            <div className="flex-1 flex flex-col items-center justify-center px-6 py-8 text-center">
              {/* Success icon */}
              <div className="relative mb-6">
                <div className="w-28 h-28 rounded-full bg-green-100 flex items-center justify-center">
                  <CheckCircle2 size={56} className="text-green-500" />
                </div>
                {[
                  { top: '0%', left: '15%', color: 'bg-amber-500', size: 'w-3 h-3' },
                  { top: '10%', left: '80%', color: 'bg-blue-500', size: 'w-2 h-2' },
                  { top: '75%', left: '5%', color: 'bg-green-400', size: 'w-2 h-2' },
                  { top: '85%', left: '78%', color: 'bg-orange-500', size: 'w-3 h-3' },
                  { top: '50%', left: '96%', color: 'bg-purple-500', size: 'w-2 h-2' },
                  { top: '20%', left: '95%', color: 'bg-amber-400', size: 'w-1.5 h-1.5' },
                ].map((dot, i) => (
                  <div
                    key={i}
                    className={`absolute rounded-full ${dot.color} ${dot.size}`}
                    style={{ top: dot.top, left: dot.left }}
                  />
                ))}
              </div>

              <h1 className="text-slate-900 mb-2" style={{ fontSize: '26px', fontWeight: 800 }}>
                {target
                  ? lang === 'ar'
                    ? 'أُرسل طلبك الخاص'
                    : 'Private request sent'
                  : t('jobPosted')}
              </h1>
              <p
                className="text-slate-400 mb-8 max-w-[260px]"
                style={{ fontSize: '14px', lineHeight: '1.7' }}
              >
                {target ? <bdi>{target.name}</bdi> : t('jobPosted').replace('! 🎉', '')} ·{' '}
                {serviceLabel}
              </p>

              {/* Summary */}
              <div className="w-full bg-slate-50 rounded-3xl border border-slate-200 p-4 mb-8 text-start">
                <p
                  className="text-slate-500 mb-3"
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.06em',
                  }}
                >
                  {t('jobSummary')}
                </p>
                {[
                  { label: t('serviceLabel'), val: serviceLabel },
                  {
                    label: t('locationLabel'),
                    // Compact, display-only confirmation of the entered
                    // address. Raw `address` string is still submitted.
                    val:
                      formatServiceAddressForDisplay({
                        line1: address,
                        city: geocoded?.city ?? defaultAddress?.city ?? null,
                        country: geocoded?.country ?? defaultAddress?.country ?? null,
                      }) || address,
                  },
                  // Slice 4.1: success summary now uses the user's
                  // actual schedule selection, not the legacy hardcoded
                  // strings.
                  { label: t('scheduleLabel'), val: successScheduleLabel },
                  {
                    label: t('statusLabel'),
                    val: t('postedAndLive'),
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex justify-between py-2 border-b border-slate-100 last:border-0"
                  >
                    <span className="text-slate-400" style={{ fontSize: '12px' }}>
                      {row.label}
                    </span>
                    <span className="text-slate-900" style={{ fontSize: '12px', fontWeight: 600 }}>
                      {row.val}
                    </span>
                  </div>
                ))}
              </div>

              <div className="w-full flex flex-col gap-3">
                <Button variant="primary" fullWidth onClick={handleClose}>
                  {t('backToHome')}
                </Button>
                <Button variant="secondary" fullWidth onClick={handleClose}>
                  {t('viewMyJobs')}
                </Button>
              </div>

              <div
                role="status"
                className="flex items-center gap-2 mt-6 bg-amber-50 border border-amber-100 rounded-2xl px-4 py-3"
              >
                <Clock size={14} className="text-amber-600 flex-shrink-0" aria-hidden="true" />
                <p className="text-amber-700" style={{ fontSize: '12px', lineHeight: '1.4' }}>
                  {target
                    ? lang === 'ar'
                      ? 'راجع العرض عند وصوله لتأكيد الحجز.'
                      : 'Review the quote when it arrives to confirm your booking.'
                    : t('bidsEta')}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
