import { lazy, Suspense, useState } from 'react';
import { BriefcaseBusiness, House } from 'lucide-react';
import type { ServiceCategorySummary as Service } from '@homeservicemarketplace/contracts';
import { getIntendedApp, setIntendedApp } from '../../../lib/intended-app';
import { useAuth } from '../../../lib/auth-provider';
import { isTechnicalOnlySession } from '../../../lib/technical-access';
import { InteractiveHouse } from './InteractiveHouse';
import { ProfessionalIntro } from './ProfessionalIntro';
import { ServiceSearch } from './ServiceSearch';
import { ResumeRequest } from './ResumeRequest';
import './landing-hero.css';

// A failed optional chunk must never take down the service catalog.
const PersonalizedActivity = lazy(() =>
  import('./PersonalizedActivity').catch(() => ({ default: () => null })),
);
interface Props {
  ar: boolean;
  intro: string;
  services: Service[];
  featured: Service[];
  matches: Service[];
  query: string;
  pending: boolean;
  blocked: boolean;
  loading: boolean;
  onChange: (query: string) => void;
  onChoose: (service: Service) => void;
  onSubmit: () => void;
  professional: boolean;
  onSwitch: (professional: boolean) => void;
  trade?: Service;
  onTrade: (service: Service) => void;
}

export function LandingHero({
  ar,
  intro,
  services,
  featured,
  matches,
  query,
  pending,
  blocked,
  loading,
  onChange,
  onChoose,
  onSubmit,
  professional,
  onSwitch,
  trade,
  onTrade,
}: Props) {
  const { user, isAuthenticated, sessionExpired, isDegraded } = useAuth();
  const active = isAuthenticated && !sessionExpired && !isDegraded && user?.status === 'ACTIVE';
  const heading = professional
    ? ar
      ? ['خبرتك مطلوبة،', 'وسّع شغلك', ' مع بأمرك']
      : ['Your skills,', 'more opportunities', '.']
    : ar
      ? ['صيانة بيتك،', 'بأمرك', ' وعلى أصولها']
      : ['Home repairs,', 'your way', '.'];
  const [picked, setPicked] = useState('');
  const selected = services.find((item) => item.id === picked);
  const restricted = isTechnicalOnlySession(user?.roles);
  const disabled = loading || (professional ? restricted : blocked);
  const switchTo = (pro: boolean) => {
    if (getIntendedApp() !== 'admin') setIntendedApp(pro ? 'provider' : 'seeker');
    onSwitch(pro);
  };
  const highlight = professional
    ? trade
    : (selected ?? (query.trim() && matches.length === 1 ? matches[0] : undefined));
  const role = professional ? 'provider' : 'seeker';
  return (
    <section className="bm-hero" aria-labelledby="bm-title" data-app={role}>
      <div className="bm-wrap bm-stage">
        <div className="bm-intro">
          <div
            className="bm-switch"
            role="group"
            aria-label={ar ? 'طريقة استخدام بأمرك' : 'Choose your experience'}
          >
            <button type="button" aria-pressed={!professional} onClick={() => switchTo(false)}>
              <House size={18} aria-hidden />
              {ar ? 'أحتاج خدمة' : 'I need help'}
            </button>
            <button type="button" aria-pressed={professional} onClick={() => switchTo(true)}>
              <BriefcaseBusiness size={18} aria-hidden />
              {ar ? 'أنا مهني' : 'I’m a pro'}
            </button>
          </div>
          <h1 id="bm-title" tabIndex={-1}>
            {heading[0]}
            <br />
            <em>
              {heading[1]}
              <svg viewBox="0 0 174 14" preserveAspectRatio="none" aria-hidden>
                <path d="M1 12C40 -2 127 -3 173 8C141 6 84 4 25 12L37 9Z" fill="currentColor" />
              </svg>
            </em>
            {heading[2]}
          </h1>
          {active && !disabled && (
            <Suspense fallback={null}>
              <PersonalizedActivity app={role} />
            </Suspense>
          )}
          {!loading && !user && (
            <p>
              {professional
                ? ar
                  ? 'اختر مهنتك ومدينتك لمعاينة طلب. بعد اعتماد ملفك، قدّم عروضك وحدّد أجرتك.'
                  : 'Pick a trade and city to preview a job. Once approved, quote your own price.'
                : intro}
            </p>
          )}
          {professional ? (
            !restricted && (
              <ProfessionalIntro
                ar={ar}
                services={services}
                selected={trade}
                onSelect={onTrade}
                signedIn={!!user}
                loading={loading}
              />
            )
          ) : (
            <>
              {!disabled && (!user || active) && (
                <ResumeRequest services={services} ar={ar} ownerId={user?.id} />
              )}
              <ServiceSearch
                ar={ar}
                query={query}
                disabled={disabled}
                pending={pending}
                selected={selected}
                shortcuts={query.trim() ? matches : featured}
                onChange={onChange}
                onChoose={onChoose}
                onClear={() => setPicked('')}
                onSubmit={() => (selected ? onChoose(selected) : onSubmit())}
              />
              {!user && !disabled && (
                <span className="bm-no-account">
                  {ar ? 'ابدأ طلبك دون تسجيل' : 'Start without signing up'}
                </span>
              )}
            </>
          )}
          {disabled && !loading && (
            <p role="status">
              {ar
                ? 'هذه الخدمة غير متاحة لهذا الحساب.'
                : 'This service is unavailable for this account.'}
            </p>
          )}
        </div>
        <InteractiveHouse
          services={featured}
          ar={ar}
          professional={professional}
          disabled={disabled}
          selectedSlug={highlight?.slug}
          onSelect={(item) => (professional ? onTrade(item) : setPicked(item.id))}
        />
      </div>
    </section>
  );
}
