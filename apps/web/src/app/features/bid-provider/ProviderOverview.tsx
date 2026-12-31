import { FounderBadge } from '../programs/FounderBadge';
import { BadgeCheck, MapPin } from 'lucide-react';
import type { BidProviderResponse } from '@homeservicemarketplace/contracts';
import type { Lang } from '../../i18n/translations';
import { ProviderAvatar } from '../../components/provider/ProviderProfilePreview';
import { ProviderRating } from '../../components/ds/ProviderRating';
import { workDate } from './work-date';

export function ProviderOverview({
  data,
  name,
  lang,
}: {
  data: BidProviderResponse;
  name: string;
  lang: Lang;
}) {
  const { profile, yearsOfExperience, lastCompletedAt } = data;
  const { about, services, area, standing } = profile;
  const ar = lang === 'ar';
  const place = [area.city, area.country].filter(Boolean).join(ar ? '، ' : ', ');
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3">
        <div
          aria-hidden
          className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-amber-100 text-xl font-bold text-amber-900"
        >
          <ProviderAvatar avatarUrl={profile.avatarUrl} displayName={name} />
        </div>
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-1.5 text-xl font-bold">
            <bdi>{name}</bdi>
            {standing.verified && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-800 dark:text-sky-200">
                <BadgeCheck size={17} aria-hidden />
                {ar ? 'موثّق' : 'Verified'}
              </span>
            )}
          </h3>
          {standing.founder === true && <FounderBadge ar={ar} />}
          {about.headline && (
            <p className="text-sm font-medium">
              <bdi>{about.headline}</bdi>
            </p>
          )}
          {place && (
            <p className="mt-1 flex items-center gap-1 text-sm text-slate-600 dark:text-slate-300">
              <MapPin size={14} className="shrink-0" aria-hidden />
              <bdi>{place}</bdi>
            </p>
          )}
        </div>
      </div>
      <ProviderRating
        {...standing}
        lang={lang}
        className="[&>span:last-child]:text-sm [&_svg]:size-4"
      />
      <dl className="flex flex-wrap gap-y-3 rounded-2xl bg-slate-100 px-2 py-3 dark:bg-slate-800">
        <Stat label={ar ? 'أعمال مكتملة' : 'Jobs completed'} value={standing.completedJobs} />
        {yearsOfExperience !== null && (
          <Stat label={ar ? 'سنوات الخبرة' : 'Years of experience'} value={yearsOfExperience} />
        )}
        <Stat
          label={ar ? 'آخر عمل مكتمل' : 'Last job completed'}
          value={
            lastCompletedAt
              ? workDate(lastCompletedAt, lang)
              : ar
                ? 'لا يوجد تاريخ مسجّل'
                : 'No date recorded'
          }
        />
      </dl>
      {about.bio && (
        <p
          className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-700 dark:text-slate-200"
          dir="auto"
        >
          {about.bio}
        </p>
      )}
      {services.length > 0 && (
        <ul aria-label={ar ? 'التخصصات' : 'Specialties'} className="flex flex-wrap gap-1.5">
          {services.map((service) => (
            <li
              key={service}
              className="rounded-lg bg-amber-50 px-2.5 py-1 text-sm font-medium text-amber-950"
            >
              <bdi>{service}</bdi>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex min-w-20 flex-1 flex-col items-center justify-between gap-1 px-1 text-center">
      <dt className="text-xs leading-5 text-slate-600 dark:text-slate-300">{label}</dt>
      <dd className="text-sm font-bold tabular-nums">{value}</dd>
    </div>
  );
}
