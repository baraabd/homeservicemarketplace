import type { BidStatus } from '@homeservicemarketplace/contracts';
import { CalendarDays, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';

import { useLang } from '../../../i18n/LanguageContext';
import { ProviderContainer } from '../../../features/provider-ui';
import { BID_DISPLAY, BID_STATUSES, type BidTotals } from './bid-status';

const filterStyle =
  'relative min-h-14 min-w-0 cursor-pointer items-center justify-center rounded-2xl border border-pv-border bg-pv-surface text-pv-text transition-colors hover:bg-pv-surface-sunken aria-pressed:border-pv-accent aria-pressed:bg-pv-accent-subtle aria-pressed:ring-1 aria-pressed:ring-pv-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent motion-reduce:transition-none';

function distribution(totals: BidTotals | undefined, total: number) {
  if (!totals || totals.partial || !total) return 'var(--pv-border-strong)';
  let cumulative = 0;
  const segments = BID_STATUSES.map((status) => {
    const start = cumulative;
    cumulative += (totals.counts[status] / total) * 100;
    return `${BID_DISPLAY[status].color} ${start}% ${cumulative}%`;
  });
  return `conic-gradient(${segments.join(',')})`;
}

interface Props {
  totals?: BidTotals;
  selected?: BidStatus;
  onSelect: (status?: BidStatus) => void;
}

export function BidOverview({ totals, selected, onSelect }: Props) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const total = totals ? BID_STATUSES.reduce((sum, status) => sum + totals.counts[status], 0) : 0;

  function count(n: number) {
    if (!totals) return '—';
    if (!totals.partial) return n;
    return (
      <>
        <bdi dir="ltr" aria-hidden="true">
          {n}+
        </bdi>
        <span className="sr-only">{ar ? `${n} على الأقل` : `at least ${n}`}</span>
      </>
    );
  }

  return (
    <header className="relative isolate shrink-0">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 bottom-14 -z-10 overflow-hidden bg-linear-to-br from-blue-800 via-blue-700 to-indigo-700 dark:from-slate-950 dark:to-indigo-950"
      >
        <svg
          className="absolute inset-0 size-full rtl:-scale-x-100"
          viewBox="0 0 640 160"
          fill="none"
          preserveAspectRatio="none"
          focusable="false"
        >
          {Array.from({ length: 14 }, (_, i) => (
            <path
              key={i}
              d={`M${120 + i * 18} 180 Q${240 + i * 10} ${-100 + i * 9} 680 ${20 + i * 9}`}
              stroke="white"
              strokeOpacity=".115"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      </div>
      <ProviderContainer width="app" className="pt-4">
        <div className="mb-4 flex items-center justify-between gap-3 text-white">
          <h1 className="text-pv-hero font-extrabold">{ar ? 'عروضي' : 'My Bids'}</h1>
          <Link
            to="/provider/bookings"
            data-testid="provider-bids-bookings-link"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/30 bg-black/10 px-3 text-pv-body font-bold hover:bg-black/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <CalendarDays size={17} aria-hidden="true" />
            {ar ? 'الحجوزات' : 'Bookings'}
            <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
          </Link>
        </div>

        <div
          role="group"
          aria-label={ar ? 'تصفية العروض حسب الحالة' : 'Filter bids by status'}
          className="grid grid-cols-3 gap-2 rounded-3xl bg-pv-surface p-2.5 shadow-[0_6px_22px_-8px_rgba(15,35,80,0.25)] ring-1 ring-black/5 min-[760px]:grid-cols-5 sm:gap-3 sm:p-3 dark:ring-white/10"
        >
          <button
            type="button"
            aria-pressed={!selected}
            aria-controls="provider-bid-results"
            data-testid="provider-bids-count-all"
            className={`${filterStyle} row-span-2 flex flex-col gap-1.5 px-1 py-2 min-[760px]:row-span-1 min-[760px]:flex-row min-[760px]:gap-2`}
            onClick={() => onSelect()}
          >
            <span className="relative grid size-16 max-w-full shrink-0 place-items-center min-[760px]:size-12">
              <span
                className="absolute aspect-square w-full rounded-full"
                aria-hidden="true"
                style={{ background: distribution(totals, total) }}
              />
              <span
                className={`relative grid aspect-square w-[82%] place-items-center rounded-full bg-pv-surface font-extrabold tabular-nums ${total > 999 ? 'text-pv-help' : 'text-pv-display min-[760px]:text-pv-title'}`}
              >
                {count(total)}
              </span>
            </span>
            <span className="text-pv-label font-bold">{ar ? 'كل العروض' : 'All bids'}</span>
          </button>

          {BID_STATUSES.map((status) => {
            const { icon: Icon, tint, [lang]: label } = BID_DISPLAY[status];
            const value = totals?.counts[status] ?? 0;
            return (
              <button
                type="button"
                key={status}
                data-testid={`provider-bids-count-${status.toLowerCase()}`}
                aria-pressed={selected === status}
                aria-controls="provider-bid-results"
                onClick={() => onSelect(status)}
                className={`${filterStyle} grid grid-cols-[auto_auto] content-center gap-x-1.5 gap-y-0.5 p-1.5 min-[460px]:gap-x-2.5 min-[460px]:gap-y-0 sm:py-3`}
              >
                <span
                  className={`grid size-7 shrink-0 place-items-center rounded-full min-[460px]:row-span-2 min-[460px]:size-9 ${tint}`}
                >
                  <Icon size={18} aria-hidden="true" strokeWidth={2.25} />
                </span>
                <span className="col-span-2 row-start-2 text-pv-help leading-5 font-semibold text-pv-muted wrap-anywhere min-[460px]:col-span-1 min-[460px]:col-start-2 min-[460px]:text-start md:text-pv-body">
                  {label}
                </span>
                <span
                  className={`col-start-2 row-start-1 text-start leading-6 font-extrabold tabular-nums wrap-anywhere ${value > 999 ? 'text-pv-body' : 'text-pv-display'}`}
                >
                  {count(value)}
                </span>
              </button>
            );
          })}
        </div>
      </ProviderContainer>
    </header>
  );
}
