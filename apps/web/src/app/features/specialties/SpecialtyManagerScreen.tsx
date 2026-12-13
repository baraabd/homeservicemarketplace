import type { ListMyCategoryApplicationsResponse } from '@homeservicemarketplace/contracts';

export function SpecialtyManagerScreen({
  lang,
  history,
  count,
  retry,
  failed,
}: {
  lang: 'ar' | 'en';
  history?: ListMyCategoryApplicationsResponse;
  count: number;
  retry: () => void;
  failed: boolean;
}) {
  const ar = lang === 'ar';
  const rules = history?.rules;
  const labels = {
    pending_ai_evaluation: ar ? 'جارٍ التقييم الآلي' : 'AI review in progress',
    approved_auto_ai: ar ? 'اعتماد تلقائي' : 'AI approved',
    approved_admin: ar ? 'اعتمدته الإدارة' : 'Admin approved',
    pending_admin_low_priority: ar ? 'مراجعة الإدارة' : 'Admin review',
    rejected: ar ? 'مرفوض' : 'Declined',
  };
  if (!rules) {
    return failed ? (
      <button
        type="button"
        className="mb-2 min-h-11 text-sm text-blue-700 dark:text-blue-300"
        onClick={retry}
      >
        {ar ? 'تعذّر تحميل شروط التخصصات. أعد المحاولة' : 'Could not load specialty rules. Retry'}
      </button>
    ) : (
      <p role="status">{ar ? 'جارٍ تحميل شروط التخصصات…' : 'Loading specialty rules…'}</p>
    );
  }
  const max = rules.maxSpecialties;
  const current = history.items.filter((row) => row.specialty && !row.supersededAt).slice(0, 4);
  return (
    <section
      className="mb-3 rounded-2xl bg-slate-50 p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200"
      aria-label={ar ? 'شروط التخصصات' : 'Specialty rules'}
    >
      <div className="flex items-center justify-between gap-3">
        <strong>
          {rules.specialtyApprovalMode === 'ai_auto'
            ? ar
              ? 'موافقة فورية بالذكاء الاصطناعي للتخصصات المتوافقة'
              : 'Instant AI approval for compatible specialties'
            : ar
              ? 'مراجعة الإدارة بأولوية منخفضة'
              : 'Low-priority admin review'}
        </strong>
        <bdi
          dir="ltr"
          className="shrink-0 rounded-full bg-white px-3 py-1 font-bold text-blue-800 dark:bg-slate-900 dark:text-blue-200"
          aria-live="polite"
        >
          {count} / {max ?? '∞'}
        </bdi>
      </div>
      {rules.specialtyApprovalMode === 'ai_auto' && (
        <p className="mt-1">
          {ar
            ? 'تحيل المنصة الطلب إلى الإدارة عند انخفاض الثقة أو الحاجة إلى تحقق إضافي.'
            : 'Uncertain matches and checks requiring evidence go to an administrator.'}
        </p>
      )}
      <p className="mt-2">
        {ar
          ? 'للتبديل، ألغِ اختيار تخصصك الحالي واختر بديله قبل الحفظ. يبقى الحالي فعالًا حتى الموافقة.'
          : 'To switch, deselect a skill and select its replacement before saving. Your current skill stays active until approval.'}
      </p>
      {max !== null && count > max && (
        <p role="alert" className="mt-2 text-orange-800 dark:text-orange-200">
          {ar
            ? 'تجاوزت حد الباقة. قلّل التخصصات قبل إضافة المزيد.'
            : 'Over your plan limit. Reduce your specialties before adding more.'}
        </p>
      )}
      {current.length > 0 && (
        <ul aria-label={ar ? 'آخر الطلبات' : 'Recent applications'} className="mt-3 space-y-2">
          {current.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{ar ? row.category.labelAr : row.category.labelEn}</span>
              <span className="rounded-full border px-2 py-1 text-xs">
                {row.specialty && labels[row.specialty.decision]}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
