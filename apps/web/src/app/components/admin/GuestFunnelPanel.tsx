import { useState } from 'react';
import {
  GUEST_FUNNEL_STEPS,
  type AnalyticsDateRangeQuery,
  type GuestFunnelStep,
} from '@homeservicemarketplace/contracts';
import { useAdminGuestFunnel } from '../../hooks/admin/useAdminAnalytics';

const labels: Record<GuestFunnelStep, { ar: string; en: string }> = {
  explore: { ar: 'تصفّح الخدمات', en: 'Explored services' },
  service: { ar: 'اختيار الخدمة', en: 'Selected service' },
  answered: { ar: 'إكمال الأسئلة', en: 'Completed questions' },
  verification: { ar: 'بدء التحقق', en: 'Started verification' },
  verified: { ar: 'نجاح التحقق', en: 'Verified' },
  published: { ar: 'نشر الطلب', en: 'Published request' },
};

type PanelProps = { isAr: boolean; range: AnalyticsDateRangeQuery };

export function GuestFunnelPanel({ range, isAr }: PanelProps) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="rounded-2xl bg-white px-4 shadow-sm dark:bg-slate-800"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="min-h-11 cursor-pointer py-3 font-bold text-slate-900 dark:text-white">
        {isAr ? 'مراحل طلب الخدمة للزوار' : 'Guest request activity'}
      </summary>
      {open && <GuestCounts range={range} isAr={isAr} />}
    </details>
  );
}

function GuestCounts({ range, isAr }: PanelProps) {
  const query = useAdminGuestFunnel(range);
  if (query.isError) {
    return (
      <div role="status" className="pb-3 text-sm text-rose-700 dark:text-rose-300">
        {isAr ? 'تعذّر تحميل الإحصاءات.' : 'Unable to load guest activity.'}{' '}
        <button
          type="button"
          className="min-h-11 px-2 font-bold underline"
          onClick={() => void query.refetch()}
        >
          {isAr ? 'إعادة المحاولة' : 'Retry'}
        </button>
      </div>
    );
  }
  if (!query.data)
    return (
      <p role="status" className="pb-3">
        {isAr ? 'جارٍ التحميل…' : 'Loading…'}
      </p>
    );
  const { counts } = query.data;
  const lang = isAr ? 'ar' : 'en';
  return (
    <div className="pb-4">
      <p className="ar-muted">
        {isAr
          ? 'تعرض الأرقام عدد مرات تنفيذ كل خطوة خلال الفترة المحددة. قد يتكرر الزائر نفسه في الإحصاءات.'
          : 'Counts show actions during the selected period. A visitor may complete a step more than once.'}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {GUEST_FUNNEL_STEPS.map((step) => (
          <div key={step} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
            <dt className="text-sm text-slate-600 dark:text-slate-300">{labels[step][lang]}</dt>
            <dd className="mt-1 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {counts[step].toLocaleString(lang)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
