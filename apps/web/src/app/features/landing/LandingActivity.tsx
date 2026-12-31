import { useQuery } from '@tanstack/react-query';
import type { PublicServiceActivity } from '@homeservicemarketplace/contracts';
import { Activity, BadgeCheck, ClipboardList, MessagesSquare } from 'lucide-react';
import { api } from '../../../lib/api';
import './landingActivity.css';

const REFRESH_MS = 5 * 60_000;
const metrics = [
  { key: 'requests', icon: ClipboardList, ar: 'طلبات منشورة', en: 'Requests posted' },
  { key: 'offers', icon: MessagesSquare, ar: 'عروض مقدّمة', en: 'Offers submitted' },
  { key: 'completed', icon: BadgeCheck, ar: 'خدمات مكتملة', en: 'Jobs completed' },
] as const;

async function getActivity(signal: AbortSignal) {
  const { data } = await api.get<PublicServiceActivity>('/v1/services/activity', {
    withCredentials: false,
    signal,
  });
  // A stale HTML fallback or an unrecognised response must never produce
  // a number, a label, or user-supplied content on the public landing page.
  if (!Number.isFinite(Date.parse(data?.asOf))) return null;
  return data;
}

export function LandingActivity({ lang }: { lang: 'ar' | 'en' }) {
  const query = useQuery({
    queryKey: ['guest', 'landing-activity'],
    queryFn: ({ signal }) => getActivity(signal),
    retry: false,
    staleTime: REFRESH_MS,
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });
  const { data } = query;
  if (!data || query.isError || query.isPaused) return null;
  const visible = metrics.flatMap(({ key, icon, ...labels }) => {
    const count = data[key];
    return count !== null && Number.isSafeInteger(count) && count >= 5 && count % 5 === 0
      ? [{ key, icon, label: labels[lang], count }]
      : [];
  });
  if (!visible.length) return null;

  const ar = lang === 'ar';
  const heading = ar ? 'نشاط بأمرك في سوريا' : 'BAmrak activity in Syria';
  const numbers = new Intl.NumberFormat(ar ? 'ar-SY' : 'en');
  return (
    <section className="bm-wrap bm-activity" dir={ar ? 'rtl' : 'ltr'} aria-label={heading}>
      <div className="bm-activity-heading">
        <Activity size={21} aria-hidden />
        <div>
          <strong>{heading}</strong>
          <small>{ar ? 'خلال آخر ٢٤ ساعة' : 'In the last 24 hours'}</small>
        </div>
      </div>
      <dl aria-live="polite">
        {visible.map(({ key, icon: Icon, label, count }) => (
          <div key={key}>
            <dt>
              <Icon size={16} aria-hidden />
              {label}
            </dt>
            <dd>
              <bdi dir="ltr">{numbers.format(count)}+</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
