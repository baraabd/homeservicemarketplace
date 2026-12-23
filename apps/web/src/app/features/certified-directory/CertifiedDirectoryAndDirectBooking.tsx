import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft, BadgeCheck, Clock3, LockKeyhole, MapPin, Search, Star } from 'lucide-react';
import type {
  CertifiedDirectoryPage,
  CertifiedDirectoryProfile,
  CertifiedProvider,
  PublicDirectoryListing,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';
import { publicMediaCrossOrigin, resolveMediaUrl } from '../../../lib/media-url';
import { useLang, LangToggle } from '../../i18n/LanguageContext';
import { PublishedReviews } from '../bid-provider/PublishedReviews';
import { publicDirectoryPath } from './directory-paths';
import { useRootContext } from '../../Root';

type Listing = PublicDirectoryListing | CertifiedProvider;

function useDirectoryAccess() {
  const { user } = useAuth();
  const guest = !user;
  return {
    guest,
    user,
    directory: guest ? publicDirectoryPath : '/home/directory',
    endpoint: guest ? '/v1/directory' : '/v1/me/directory',
    scope: guest ? 'guest' : 'seeker',
  };
}

function PublicImage({
  url,
  alt = '',
  className,
}: {
  url: string;
  alt?: string;
  className: string;
}) {
  const src = resolveMediaUrl(url);
  return (
    <img
      loading="lazy"
      crossOrigin={publicMediaCrossOrigin(src)}
      src={src}
      referrerPolicy="no-referrer"
      alt={alt}
      className={className}
    />
  );
}

const button =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60';
const primary = button + ' bg-amber-400 text-slate-950 hover:bg-amber-300';
const card =
  'space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-800';

function BusyStatus({ item }: { item: Listing }) {
  const ar = useLang().lang === 'ar';
  const label = {
    available: ar ? 'متاح لطلب جديد' : 'Available for new requests',
    queue: ar
      ? 'مشغول الآن، يمكن حجز الدور التالي عند قبول العرض'
      : 'Busy now. Queue for the next slot when you accept the quote.',
    full: ar ? 'مشغول وقائمة الانتظار ممتلئة' : 'Busy with no open queue slots',
  }[item.availability];
  return (
    <p className="flex items-center gap-1 text-xs leading-5 font-semibold">
      <Clock3 size={15} aria-hidden="true" className="shrink-0" />
      {label}
    </p>
  );
}

function Summary({ item }: { item: Listing }) {
  const ar = useLang().lang === 'ar';
  const { profile } = item;
  return (
    <>
      <div className="flex items-start gap-3">
        <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-2xl bg-slate-100 text-lg font-bold text-slate-700">
          {profile.avatarUrl ? (
            <PublicImage url={profile.avatarUrl} className="size-full object-cover" />
          ) : (
            profile.initials
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-1 text-base font-bold">
            <bdi>{profile.displayName}</bdi>
            <BadgeCheck
              aria-label={ar ? 'موثّق' : 'Verified'}
              className="shrink-0 text-emerald-600"
              size={18}
            />
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
            {'planName' in item && (
              <span className="rounded-md bg-amber-100 px-2 py-1 font-bold text-amber-950">
                {item.planName}
              </span>
            )}
            {profile.area.city && (
              <span className="inline-flex items-center gap-1">
                <MapPin aria-hidden="true" size={13} />
                {profile.area.city}
              </span>
            )}
          </p>
        </div>
      </div>
      <p className="text-sm">{profile.about.headline}</p>
      <ul className="flex flex-wrap gap-1">
        {item.specialties.map((s) => (
          <li key={s.id} className="rounded-lg bg-slate-100 px-2 py-1 text-xs dark:bg-slate-700">
            {s.label}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Star aria-hidden="true" className="fill-amber-400 text-amber-500" size={15} />
        {profile.standing.reviewCount > 0 ? (
          <bdi>
            {profile.standing.ratingAvg.toFixed(1)} ({profile.standing.reviewCount})
          </bdi>
        ) : ar ? (
          'لا تقييمات بعد'
        ) : (
          'No ratings yet'
        )}
        <span>
          · {profile.standing.completedJobs} {ar ? 'عمل مكتمل' : 'jobs completed'}
        </span>
      </div>
      {item.directBookingEnabled && <BusyStatus item={item} />}
    </>
  );
}

function Retry({ onClick }: { onClick: () => void }) {
  const ar = useLang().lang === 'ar';
  return (
    <div role="alert" className={card}>
      <p>
        {ar
          ? 'تعذّر تحميل هذه المعلومات. قد يكون الملف غير متاح حاليًا.'
          : 'Unable to load this page. The listing may be unavailable.'}
      </p>
      <button className={primary} type="button" onClick={onClick}>
        {ar ? 'إعادة المحاولة' : 'Try again'}
      </button>
    </div>
  );
}

function DirectoryList() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { user, guest, directory, endpoint, scope } = useDirectoryAccess();
  const [params, setParams] = useSearchParams();
  const group = params.get('group') === 'workshops' ? 'workshops' : 'craftsmen';
  const city = params.get('city')?.trim() || '';
  const [input, setInput] = useState(city);
  const pages = useInfiniteQuery({
    queryKey: [scope, 'certified-directory', user?.id, group, city, lang],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) =>
      (
        await api.get<CertifiedDirectoryPage<Listing>>(endpoint, {
          withCredentials: !guest,
          signal,
          params: { group, locale: lang, city: city || undefined, cursor: pageParam },
        })
      ).data,
    getNextPageParam: (last, _pages, _pageParam, seen) =>
      last.nextCursor && !seen.includes(last.nextCursor) ? last.nextCursor : undefined,
    staleTime: 0,
    refetchInterval: guest ? false : 30000,
    retry: 1,
  });
  const items = new Map(
    (pages.data?.pages ?? []).flatMap((page) =>
      page.items.map((item) => [item.handle, item] as const),
    ),
  );
  const tabs = [
    ['craftsmen', ar ? 'الحرفيون المعتمدون' : 'Certified craftsmen'],
    ['workshops', ar ? 'الورش والشركات المعتمدة' : 'Certified workshops & companies'],
  ] as const;
  return (
    <>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-200 p-1 dark:bg-slate-800">
        {tabs.map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === group}
            onClick={() => setParams({ group: key, ...(city ? { city } : {}) })}
            className={button + (key === group ? ' bg-white text-slate-950 shadow-sm' : '')}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setParams({ group, ...(input.trim() ? { city: input.trim() } : {}) });
        }}
      >
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          maxLength={80}
          type="search"
          aria-label={ar ? 'المدينة' : 'City'}
          placeholder={ar ? 'البحث عن مدينة' : 'Search by city'}
          className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
        />
        <button className={primary} type="submit">
          <Search size={16} aria-hidden="true" />
          {ar ? 'بحث' : 'Search'}
        </button>
      </form>
      {pages.isPending && <p role="status">{ar ? 'جارٍ تحميل الدليل…' : 'Loading directory…'}</p>}
      {pages.isError && (
        <Retry
          onClick={() =>
            void (pages.isFetchNextPageError ? pages.fetchNextPage() : pages.refetch())
          }
        />
      )}
      {pages.isSuccess && !items.size && !pages.hasNextPage && (
        <p role="status" className={card}>
          {ar ? 'لا توجد ملفات معتمدة مطابقة حاليًا.' : 'No matching certified profiles yet.'}
        </p>
      )}
      {[...items.values()].map((item) => (
        <article className={card} key={item.handle}>
          <Summary item={item} />
          <Link
            className={primary + ' w-full'}
            to={directory + '/' + item.handle + '?' + params.toString()}
          >
            {item.directBookingEnabled && !guest
              ? ar
                ? 'عرض الملف والحجز المباشر'
                : 'View profile & request directly'
              : ar
                ? 'عرض الملف'
                : 'View profile'}
          </Link>
        </article>
      ))}
      {pages.hasNextPage && (
        <button
          className={button + ' w-full border'}
          disabled={pages.isFetching}
          onClick={() => void pages.fetchNextPage()}
        >
          {ar ? 'عرض المزيد' : 'Show more'}
        </button>
      )}
    </>
  );
}

function DirectoryProfile({ handle }: { handle: string }) {
  const { lang } = useLang();
  const { user, guest, endpoint, scope } = useDirectoryAccess();
  const { openWizard } = useRootContext();
  const ar = lang === 'ar';
  const [selected, setSelected] = useState('');
  const query = useQuery({
    queryKey: [scope, 'certified-profile', user?.id, handle, lang],
    queryFn: async ({ signal }) =>
      (
        await api.get<CertifiedDirectoryProfile<Listing>>(
          endpoint + '/' + encodeURIComponent(handle),
          {
            withCredentials: !guest,
            signal,
            params: { locale: lang },
          },
        )
      ).data,
    staleTime: 0,
    gcTime: guest ? 0 : undefined,
    refetchInterval: guest ? false : 20000,
    retry: 1,
  });
  if (query.isPending) return <p role="status">{ar ? 'جارٍ تحميل الملف…' : 'Loading profile…'}</p>;
  if (query.isError) return <Retry onClick={() => void query.refetch()} />;
  const item = query.data;
  const { profile } = item;
  const service = item.specialties.find((s) => s.id === selected) ?? item.specialties[0];
  return (
    <>
      <article className={card}>
        <Summary item={item} />
        {profile.about.bio && (
          <p className="text-sm leading-6 whitespace-pre-line">{profile.about.bio}</p>
        )}
      </article>
      {item.directBookingEnabled && user?.customerRoleRevoked !== true && (
        <section className={card}>
          <h2 className="inline-flex items-center gap-2 font-bold">
            <LockKeyhole size={17} aria-hidden="true" />
            {ar ? 'حجز مباشر' : 'Direct booking'}
          </h2>
          <p className="text-sm leading-6">
            {ar
              ? 'يصل طلبك لهذا المهني وحده. تؤكد الحجز بعد مراجعة السعر، وتدفع له نقدًا دون عمولة.'
              : 'Only this provider receives your request. Review their price before confirming. Pay them in cash with no commission.'}
          </p>
          {guest && item.availability !== 'full' && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
              {ar
                ? 'جهّز الطلب الآن. سنطلب تسجيل الدخول قبل إرساله.'
                : 'Prepare a request now. Sign in before sending it.'}
            </p>
          )}
          <label className="block text-sm font-semibold">
            {ar ? 'الخدمة' : 'Service'}
            <select
              className="mt-1 block min-h-11 w-full rounded-xl border bg-white px-3 text-slate-950"
              value={service?.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {item.specialties.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={primary + ' w-full'}
            disabled={!service || item.availability === 'full'}
            onClick={() =>
              openWizard(service.label, service.id, {
                handle: item.handle,
                name: profile.displayName,
                queued: item.availability === 'queue',
              })
            }
          >
            {guest
              ? ar
                ? 'إعداد طلب خاص'
                : 'Prepare private request'
              : item.availability === 'queue'
                ? ar
                  ? 'طلب الدور التالي'
                  : 'Request next slot'
                : ar
                  ? 'طلب حجز مباشر'
                  : 'Request direct booking'}
          </button>
        </section>
      )}
      {!!profile.portfolio.length && (
        <section className={card}>
          <h2 className="font-bold">{ar ? 'معرض الأعمال' : 'Portfolio'}</h2>
          {profile.portfolio.map((image) => (
            <figure key={image.url}>
              <PublicImage
                url={image.url}
                className="w-full rounded-xl"
                alt={image.title ?? (ar ? 'عمل سابق' : 'Previous project')}
              />
              <figcaption className="mt-2 text-sm">
                {image.title} {image.description}
              </figcaption>
            </figure>
          ))}
        </section>
      )}
      {!!item.reviews?.length && (
        <section className={card}>
          <h2 className="font-bold">{ar ? 'أحدث تقييمات العملاء' : 'Recent customer reviews'}</h2>
          <PublishedReviews reviews={item.reviews} lang={lang} />
        </section>
      )}
    </>
  );
}

export default function CertifiedDirectoryAndDirectBooking() {
  const { guest, directory } = useDirectoryAccess();
  const { guestNotice } = useRootContext();
  const { handle } = useParams();
  const [params] = useSearchParams();
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  return (
    <main
      dir={dir}
      lang={lang}
      className="h-dvh space-y-4 overflow-y-auto bg-slate-50 p-4 text-slate-900 [overflow-wrap:anywhere] dark:bg-slate-900 dark:text-slate-100"
    >
      <header className="flex items-center justify-between gap-2">
        <Link
          to={handle ? directory + '?' + params.toString() : guest ? '/explore' : '/home'}
          className={button + ' px-0'}
        >
          <ArrowLeft size={18} aria-hidden="true" className="rtl:rotate-180" />
          {handle ? (ar ? 'الدليل' : 'Directory') : ar ? 'الرئيسية' : 'Home'}
        </Link>
        <LangToggle />
      </header>
      <h1 className="text-xl font-extrabold">
        {handle
          ? ar
            ? 'الملف المهني'
            : 'Professional profile'
          : ar
            ? 'دليل المهنيين في سوريا'
            : 'Syria provider directory'}
      </h1>
      {guest && guestNotice}
      {handle ? <DirectoryProfile key={handle} handle={handle} /> : <DirectoryList />}
    </main>
  );
}
