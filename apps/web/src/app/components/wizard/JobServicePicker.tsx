import type { ServiceCategorySummary } from '@homeservicemarketplace/contracts';

interface JobServicePickerProps {
  categories: ServiceCategorySummary[];
  value: string;
  onChange: (id: string) => void;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  lang: 'ar' | 'en';
}

/** An explicit listed service makes a generic/search request discoverable. */
export function JobServicePicker({
  categories,
  value,
  onChange,
  loading,
  failed,
  onRetry,
  lang,
}: JobServicePickerProps) {
  const ar = lang === 'ar';
  return (
    <div className="mb-5">
      <label
        htmlFor="job-service-category"
        className="mb-2 block text-sm font-semibold text-slate-700"
      >
        {ar ? 'اختر نوع الخدمة' : 'Choose a service'}
      </label>
      <select
        id="job-service-category"
        data-testid="job-service-category"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={loading || failed || categories.length === 0}
        aria-describedby="job-service-category-help"
        className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500 disabled:opacity-60"
      >
        <option value="">{ar ? 'اختر خدمة من القائمة' : 'Select a listed service'}</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {ar ? category.labelAr || category.labelEn : category.labelEn}
          </option>
        ))}
      </select>
      <p id="job-service-category-help" className="mt-2 text-xs text-slate-600">
        {ar
          ? 'اختر الخدمة المناسبة ليظهر طلبك لمقدميها في منطقتك.'
          : 'Choose the matching service so providers in your area can see your request.'}
      </p>
      {loading && <p role="status">{ar ? 'جارٍ تحميل الخدمات…' : 'Loading services…'}</p>}
      {failed && (
        <div role="alert" className="mt-2 text-sm text-red-700">
          <p>
            {ar
              ? 'تعذّر تحميل الخدمات. أعد المحاولة.'
              : 'Services could not be loaded. Please retry.'}
          </p>
          <button type="button" onClick={onRetry} className="min-h-11 font-semibold underline">
            {ar ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      )}
      {!loading && !failed && categories.length === 0 && (
        <p role="status" className="mt-2 text-sm text-slate-600">
          {ar
            ? 'لا توجد خدمات متاحة للنشر حالياً. يرجى المحاولة لاحقاً.'
            : 'No services are available for posting right now. Please try again later.'}
        </p>
      )}
    </div>
  );
}
