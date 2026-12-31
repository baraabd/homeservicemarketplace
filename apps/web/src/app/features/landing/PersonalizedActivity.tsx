import { useQuery } from '@tanstack/react-query';
import type { ProviderCapability } from '@homeservicemarketplace/contracts';
import {
  ArrowRight,
  BriefcaseBusiness,
  CalendarClock,
  ClipboardList,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../../lib/auth-provider';
import { isProviderOnboardingV2Enabled } from '../../../lib/feature-flags';
import { setIntendedApp } from '../../../lib/intended-app';
import { getProviderProfile } from '../../../lib/provider/provider-profile-api';
import { getProviderCapabilities } from '../../../lib/provider/provider-verification-api';
import { providerQueryKeys as provider } from '../../../lib/provider/query-keys';
import { seekerQueryKeys as seeker } from '../../../lib/seeker/query-keys';
import { isTechnicalOnlySession } from '../../../lib/technical-access';
import { useLang } from '../../i18n/LanguageContext';
import type { GuestApp } from '../explore/auth-link';
import {
  applicationProgress,
  customerActivity,
  opportunity,
  professionalBooking,
  professionalStep,
  type ActivityBooking,
} from './landing-activity';
import './personalized-activity.css';

// Retain existing realtime invalidation prefixes, but isolate these small
// projections from full workspace records and from other signed-in accounts.
function activityQuery(root: readonly string[], owner: string) {
  return { queryKey: [...root, 'landing', owner], gcTime: 0, staleTime: 0, retry: false };
}

type CardProps = {
  icon?: LucideIcon;
  title: string;
  detail?: string | null;
  action: string;
  to: string;
};

function Card({ icon: Icon = ClipboardList, title, detail, action, to }: CardProps) {
  return (
    <Link
      className="bm-personal-card"
      to={to}
      onClick={() => setIntendedApp(to.startsWith('/provider') ? 'provider' : 'seeker')}
    >
      <Icon aria-hidden size={21} />
      <span>
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
      <span className="bm-personal-action">
        {action}
        <ArrowRight className="bm-arrow" size={16} aria-hidden />
      </span>
    </Link>
  );
}

function BookingCard({ booking, app }: { booking: ActivityBooking; app: GuestApp }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const date = booking.scheduledAt;
  // Keep the public entry independent of the provider app's pricing and
  // marketplace modules. Bookings use Syrian time even when viewed abroad.
  const time =
    date && Number.isFinite(Date.parse(date))
      ? new Intl.DateTimeFormat(ar ? 'ar-EG' : 'en-GB', {
          timeZone: 'Asia/Damascus',
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(date))
      : '';
  const label = ar ? booking.category?.labelAr : booking.category?.labelEn;
  return (
    <Card
      icon={CalendarClock}
      title={
        booking.status === 'IN_PROGRESS'
          ? ar
            ? 'العمل جارٍ'
            : 'Work in progress'
          : ar
            ? 'لديك حجز'
            : 'Your booking'
      }
      detail={[label, time].filter(Boolean).join(' · ')}
      to={(app === 'provider' ? '/provider' : '/home') + '/bookings/' + booking.id}
      action={ar ? 'تفاصيل الحجز' : 'View booking'}
    />
  );
}

function CustomerActivity({ owner }: { owner: string }) {
  const ar = useLang().lang === 'ar';
  const query = useQuery({
    ...activityQuery(seeker.requests.root, owner),
    queryFn: ({ signal }) => customerActivity(signal),
  });
  const row = query.data;
  if (!query.isSuccess || !row) return null;
  if (row.kind === 'booking') return <BookingCard booking={row.booking} app="seeker" />;
  const { id, count } = row;
  const offers = ar
    ? count === 1
      ? 'وصلك عرض'
      : count === 2
        ? 'وصلك عرضان'
        : `عدد العروض الواردة ${count}`
    : count === 1
      ? 'You have an offer'
      : `You have ${count} offers`;
  return (
    <Card
      title={count ? offers : ar ? 'طلبك مفتوح للعروض' : 'Your request is open'}
      detail={ar ? row.category?.labelAr : row.category?.labelEn}
      to={'/home/requests/' + id + (count ? '/bids' : '')}
      action={
        count > 1
          ? ar
            ? 'قارن العروض'
            : 'Compare offers'
          : count
            ? ar
              ? 'شاهد العرض'
              : 'View offer'
            : ar
              ? 'تابع الطلب'
              : 'View request'
      }
    />
  );
}

function ApplicationActivity({ owner }: { owner: string }) {
  const ar = useLang().lang === 'ar';
  const v2 = isProviderOnboardingV2Enabled();
  const progress = useQuery({
    ...activityQuery(provider.onboarding.root, owner),
    queryFn: applicationProgress,
    enabled: v2,
  });
  const step = v2 && progress.isSuccess ? progress.data : null;
  return (
    <Card
      title={ar ? 'أكمل ملفك المهني' : 'Finish your professional profile'}
      detail={
        step &&
        (ar
          ? `أنجزت ${step.complete} من ${step.total} خطوات`
          : `${step.complete} of ${step.total} steps complete`)
      }
      to={v2 ? (step?.to ?? '/provider/onboarding') : '/provider/profile'}
      action={ar ? 'متابعة' : 'Continue'}
    />
  );
}

function WorkActivity({ owner, allowed }: { owner: string; allowed: ProviderCapability[] }) {
  const ar = useLang().lang === 'ar';
  const market = allowed.includes('VIEW_MARKETPLACE');
  const bookings = allowed.includes('MANAGE_BOOKINGS');
  const booking = useQuery({
    ...activityQuery(provider.bookings.root, owner),
    queryFn: ({ signal }) => professionalBooking(signal),
    enabled: bookings,
  });
  const presence = useQuery({
    ...activityQuery(provider.profile.root, owner),
    queryFn: async () => (await getProviderProfile()).profile.availability,
    enabled: market && allowed.includes('VIEW_OWN_PROFILE'),
  });
  const opening = useQuery({
    ...activityQuery(provider.availableRequests.root, owner),
    queryFn: ({ signal }) => opportunity(signal),
    enabled: market && (!bookings || (booking.isSuccess && !booking.data)),
  });
  if (bookings && booking.isPending) return null;
  const state = presence.isSuccess && allowed.includes('VIEW_OWN_PROFILE') && presence.data;
  const label =
    state === 'ONLINE'
      ? ar
        ? 'متاح للعمل'
        : 'Available'
      : state === 'PAUSED'
        ? ar
          ? 'التوفر متوقف مؤقتًا'
          : 'Paused'
        : ar
          ? 'غير متاح للعمل'
          : 'Offline';
  const category = opening.isSuccess && opening.data?.category;
  return (
    <>
      {bookings && booking.isSuccess && booking.data ? (
        <BookingCard booking={booking.data} app="provider" />
      ) : market ? (
        <Card
          icon={BriefcaseBusiness}
          title={
            opening.isSuccess && opening.data
              ? ar
                ? 'طلب متاح لك'
                : 'A request is available'
              : ar
                ? 'خريطة الطلبات'
                : 'Your job map'
          }
          detail={category ? (ar ? category.labelAr : category.labelEn) : null}
          action={ar ? 'شاهد الطلبات' : 'Browse jobs'}
          to="/provider/jobs"
        />
      ) : (
        <Card
          icon={CalendarClock}
          title={ar ? 'حجوزاتك' : 'Your bookings'}
          action={ar ? 'عرض الحجوزات' : 'View bookings'}
          to="/provider/bookings"
        />
      )}
      {market && state && allowed.includes('EDIT_OWN_PROFILE') && (
        <Link
          to="/provider/profile"
          className="bm-personal-availability"
          onClick={() => setIntendedApp('provider')}
        >
          {label} · {ar ? 'تغيير التوفر' : 'Change availability'}
        </Link>
      )}
    </>
  );
}

function ProfessionalActivity({ owner }: { owner: string }) {
  const ar = useLang().lang === 'ar';
  const caps = useQuery({
    ...activityQuery(provider.capabilities.get(), owner),
    queryFn: getProviderCapabilities,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
  // An old ACTIVE profile does not grant work access. Wait for this
  // entry's capability decision and fail closed on a denied refresh.
  if (!caps.isSuccess || !caps.isFetchedAfterMount || !Array.isArray(caps.data?.allowed))
    return null;
  const step = professionalStep(caps.data);
  if (step === 'work') return <WorkActivity owner={owner} allowed={caps.data.allowed} />;
  if (step === 'onboarding') return <ApplicationActivity owner={owner} />;
  if (step === 'verify') {
    return (
      <Card
        title={ar ? 'التحقق من الهوية مطلوب' : 'Identity verification required'}
        action={ar ? 'تابع التحقق' : 'Verify identity'}
        to="/provider/verification"
      />
    );
  }
  return (
    <Card
      title={
        step === 'review'
          ? ar
            ? 'ملفك قيد المراجعة'
            : 'Your application is under review'
          : ar
            ? 'حالة ملفك المهني'
            : 'Your professional status'
      }
      action={ar ? 'عرض الحالة' : 'View status'}
      to="/provider/status"
    />
  );
}

export default function PersonalizedActivity({ app }: { app: GuestApp }) {
  const { user, isLoading, isAuthenticated, isDegraded, sessionExpired } = useAuth();
  if (
    isLoading ||
    !isAuthenticated ||
    isDegraded ||
    sessionExpired ||
    !user?.id ||
    user.status !== 'ACTIVE' ||
    isTechnicalOnlySession(user.roles)
  )
    return null;
  const pro = app === 'provider';
  if (
    pro
      ? !user.roles.includes('provider')
      : !user.roles.includes('customer') || user.customerRoleRevoked
  )
    return null;
  return (
    <div key={user.id} className="bm-personal" data-app={app} aria-live="polite">
      {pro ? <ProfessionalActivity owner={user.id} /> : <CustomerActivity owner={user.id} />}
    </div>
  );
}
