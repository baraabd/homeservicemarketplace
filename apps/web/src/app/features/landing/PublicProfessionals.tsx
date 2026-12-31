import { FounderBadge } from '../programs/FounderBadge';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, BadgeCheck, MapPin, Star, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../../lib/auth-provider';
import { publicMediaCrossOrigin, resolveMediaUrl } from '../../../lib/media-url';
import {
  directoryAccess,
  fetchDirectoryPage,
  type Listing,
} from '../certified-directory/directory-data';
import './public-professionals.css';

type Props = {
  lang: 'ar' | 'en';
  city: string;
  signedIn: boolean;
  cityLabel?: string;
  categoryId?: string;
};

function emptyMessage(ar: boolean, city: string, specialty: boolean, more: boolean) {
  if (specialty)
    return ar
      ? 'لا تظهر ملفات لهذا التخصص ضمن النتائج المعروضة حاليًا.'
      : 'No matching specialty in this directory preview.';
  if (more)
    return ar
      ? 'تصفّح الدليل لرؤية المزيد من المهنيين.'
      : 'Browse the directory for more profiles.';
  if (city)
    return ar ? `لا توجد ملفات معتمدة في ${city} حاليًا.` : `No certified profiles in ${city} yet.`;
  return ar ? 'لا توجد ملفات معتمدة حاليًا.' : 'No certified profiles yet.';
}

function Portrait({ profile }: Pick<Listing, 'profile'>) {
  const src = resolveMediaUrl(profile.avatarUrl);
  const [failed, setFailed] = useState('');
  return (
    <span className="bm-pros-portrait" aria-hidden="true">
      {src && failed !== src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          crossOrigin={publicMediaCrossOrigin(src)}
          onError={() => setFailed(src)}
        />
      ) : (
        profile.initials
      )}
    </span>
  );
}

export function PublicProfessionals({ lang, city, signedIn, cityLabel, categoryId }: Props) {
  const ar = lang === 'ar';
  const { user } = useAuth();
  const access = directoryAccess(signedIn && Boolean(user));
  const location = city.trim();
  const query = location ? '?' + new URLSearchParams({ city: location }) : '';
  const Arrow = ar ? ArrowLeft : ArrowRight;
  const listings = useQuery({
    queryKey: [
      access.scope,
      'landing-professionals',
      access.guest ? null : user?.id,
      location,
      lang,
    ],
    queryFn: ({ signal }) =>
      fetchDirectoryPage(access, { group: 'craftsmen', locale: lang, city: location }, signal),
    staleTime: 60_000,
    retry: false,
  });
  // The endpoint filters by city, not specialty. Never suggest the preview is exhaustive.
  const items = listings.data?.items ?? [];
  const featured = (
    categoryId
      ? items.filter((item) => item.specialties.some((service) => service.id === categoryId))
      : items
  ).slice(0, 4);
  return (
    <section
      id="professionals"
      className="bm-pros"
      aria-labelledby="bm-pros-title"
      dir={ar ? 'rtl' : 'ltr'}
    >
      <div className="bm-pros-header">
        <h2 id="bm-pros-title">{ar ? 'مهنيون معتمدون' : 'Certified professionals'}</h2>
        <Link to={access.directory + query} className="bm-pros-all">
          {categoryId
            ? (ar ? 'كل التخصصات في ' : 'All trades in ') + (cityLabel || location)
            : ar
              ? 'عرض الكل'
              : 'View all'}{' '}
          <Arrow size={17} aria-hidden />
        </Link>
      </div>
      {listings.isPending ? (
        <div
          className="bm-pros-grid"
          role="status"
          aria-label={ar ? 'جارٍ تحميل المهنيين' : 'Loading professionals'}
        >
          {[0, 1, 2, 3].map((index) => (
            <span className="bm-pros-placeholder" key={index} />
          ))}
        </div>
      ) : listings.isError ? (
        <div className="bm-pros-notice" role="alert">
          {ar ? 'تعذّر تحميل ملفات المهنيين.' : 'Could not load professional profiles.'}
          <button
            type="button"
            disabled={listings.isFetching}
            onClick={() => void listings.refetch()}
          >
            {ar ? 'إعادة المحاولة' : 'Try again'}
          </button>
        </div>
      ) : featured.length ? (
        <div className="bm-pros-grid">
          {featured.map(({ handle, profile, specialties }) => (
            <Link
              key={handle}
              className="bm-pros-card"
              to={access.directory + '/' + encodeURIComponent(handle) + query}
            >
              <div className="bm-pros-profile">
                <Portrait profile={profile} />
                <div className="bm-pros-summary">
                  <h3>
                    <bdi>{profile.displayName}</bdi>
                    {profile.standing.verified && (
                      <BadgeCheck aria-label={ar ? 'موثّق' : 'Verified'} size={17} />
                    )}
                  </h3>
                  {profile.standing.founder === true && <FounderBadge ar={ar} />}
                  <p>{specialties.map((item) => item.label).join(ar ? '، ' : ', ')}</p>
                </div>
              </div>
              <div className="bm-pros-details">
                <span>
                  <Star size={15} aria-hidden />
                  {profile.standing.reviewCount > 0 ? (
                    <bdi>
                      {profile.standing.ratingAvg.toFixed(1)} ({profile.standing.reviewCount})
                    </bdi>
                  ) : ar ? (
                    'بلا تقييمات'
                  ) : (
                    'No ratings yet'
                  )}
                </span>
                {profile.area.city && (
                  <span>
                    <MapPin size={14} aria-hidden />
                    <bdi>{profile.area.city}</bdi>
                  </span>
                )}
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <div className="bm-pros-notice" role="status">
          <UsersRound size={22} aria-hidden />
          {emptyMessage(
            ar,
            cityLabel || location,
            Boolean(categoryId),
            Boolean(listings.data?.nextCursor),
          )}
          {location && (
            <Link to={access.directory}>{ar ? 'تصفّح كل المدن' : 'Browse all cities'}</Link>
          )}
        </div>
      )}
    </section>
  );
}
