import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Globe2, ChevronDown, ExternalLink } from 'lucide-react';
import { api } from '../../../lib/api';

const path = '/v1/me/provider/public-profile/consent';
// Deliberately pinned to the text shown below. Never accept a newer policy
// from a response until the user can read its updated wording.
const wordingVersion = 'directory-search-v1';
type Preference = {
  eligible: boolean;
  granted: boolean;
  version: string;
  revision: number;
  url: string | null;
  preview: { name: string; city: string; services: string[] } | null;
};

function PreferenceControls({ ar, profileId }: { ar: boolean; profileId: string }) {
  const [checked, setChecked] = useState<number | null>(null);
  const preference = useQuery({
    queryKey: ['provider', 'search-consent', profileId],
    queryFn: async ({ signal }) => (await api.get<Preference>(path, { signal })).data,
    retry: false,
    gcTime: 0,
  });
  const decision = useMutation({
    mutationFn: async (revision: number | null) => {
      if (revision === null) await api.delete(path);
      else await api.put(path, { accepted: true, version: wordingVersion, revision });
    },
    retry: false,
    onSettled: async () => {
      setChecked(null);
      await preference.refetch();
    },
  });
  const data = preference.data;
  if (preference.isPending)
    return <p role="status">{ar ? 'نحمّل حالة النشر…' : 'Checking publication…'}</p>;
  if (preference.isError || !data)
    return (
      <button
        type="button"
        className="min-h-11 underline"
        onClick={() => void preference.refetch()}
      >
        {ar ? 'تعذّر تحميل الحالة. أعد المحاولة' : 'Unable to check status. Try again'}
      </button>
    );

  const currentVersion = data.version === wordingVersion;
  const canGrant = currentVersion && checked === data.revision;
  return (
    <div className="space-y-3 text-sm leading-6">
      <p role="status" className="font-bold">
        {data.granted
          ? data.eligible
            ? ar
              ? 'صفحتك منشورة'
              : 'Your page is published'
            : ar
              ? 'النشر متوقف مؤقتًا. ستعود الصفحة عند استعادة الأهلية ما لم تسحب موافقتك.'
              : 'Publication paused. Your page returns when eligible unless you withdraw consent.'
          : ar
            ? 'صفحة البحث غير منشورة'
            : 'Your search page is not published'}
      </p>
      {data.preview && (
        <p className="rounded-xl bg-slate-100 p-3 break-words dark:bg-slate-700">
          <bdi>{data.preview.name}</bdi> · {data.preview.city}
          <br />
          {data.preview.services.join(ar ? '، ' : ', ')}
        </p>
      )}
      <p>
        {ar
          ? 'تعرض الصفحة للجميع اسم العرض والمدينة والتخصصات المعتمدة وحالة التوثيق وعدد الأعمال ومؤشرات التقييم، وتتحدّث مع ملفك. لا تتضمن رقمك أو موقعك الدقيق.'
          : 'The page publicly shows your display name, city, approved trades, verification status, completed job count and rating summary. It updates with your profile and excludes your phone and exact location.'}
      </p>
      <p>
        {ar
          ? 'يمكنك سحب موافقتك في أي وقت. يختفي الرابط من الموقع فورًا وقد يستغرق اختفاؤه من نتائج البحث وقتًا. يبقى دليل المنصة منفصلًا.'
          : 'Withdraw at any time. The page disappears from the site immediately, but search results can take longer. The platform directory is separate.'}
      </p>
      {data.granted ? (
        <>
          {data.eligible && data.url && (
            <a
              className="flex items-center gap-2 min-h-11 font-bold underline"
              target="_blank"
              rel="noopener noreferrer"
              href={data.url}
            >
              <ExternalLink size={16} aria-hidden />
              {ar ? 'فتح صفحتي المنشورة' : 'Open published page'}
            </a>
          )}
          <button
            type="button"
            disabled={decision.isPending}
            onClick={() => decision.mutate(null)}
            className="min-h-11 rounded-xl border border-red-600 px-4 font-bold text-red-800 dark:text-red-200"
          >
            {ar ? 'سحب الموافقة وإلغاء النشر' : 'Withdraw consent and unpublish'}
          </button>
        </>
      ) : !currentVersion ? (
        <p>
          {ar
            ? 'حدّث التطبيق لقراءة شروط النشر الجديدة.'
            : 'Update the app to review the new publication terms.'}
        </p>
      ) : !data.eligible ? (
        <p>
          {ar
            ? 'يتطلب النشر هوية موثّقة ومدينة معتمدة وتخصصًا مؤهلاً للظهور في الدليل وفق باقتك وصلاحية العمل.'
            : 'Publication requires a verified identity, a listed city, approved services, directory access under your plan and permission to work.'}
        </p>
      ) : (
        <>
          <label className="flex min-h-11 items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-5 shrink-0"
              checked={canGrant}
              disabled={decision.isPending}
              onChange={(e) => setChecked(e.currentTarget.checked ? data.revision : null)}
            />
            {ar
              ? 'أوافق على نشر هذه البيانات في صفحة عامة يمكن لمحركات البحث فهرستها.'
              : 'I agree to publish these details on a public page that search engines can index.'}
          </label>
          <button
            type="button"
            className="min-h-11 w-full rounded-xl bg-indigo-800 px-4 font-bold text-white disabled:bg-slate-600"
            disabled={!canGrant || decision.isPending}
            onClick={() => decision.mutate(data.revision)}
          >
            {ar ? 'نشر صفحة البحث' : 'Publish search page'}
          </button>
        </>
      )}
      {decision.isPending && <p role="status">{ar ? 'جارٍ تحديث الحالة…' : 'Updating…'}</p>}
      {decision.isError && (
        <p role="alert">
          {ar
            ? 'تعذّر تأكيد التغيير. راجع الحالة الحالية قبل المحاولة مجددًا.'
            : 'Could not confirm the change. Review the current status before trying again.'}
        </p>
      )}
    </div>
  );
}

export function ProfileSearchSettings({ ar, profileId }: { ar: boolean; profileId: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section
      className="mb-4 rounded-3xl border border-slate-200 bg-white p-4 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
      dir={ar ? 'rtl' : 'ltr'}
    >
      <button
        className="flex w-full min-h-11 items-center gap-3 text-start font-bold"
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Globe2 size={19} aria-hidden />
        {ar ? 'ظهور ملفي في محركات البحث' : 'My profile in search engines'}
        <ChevronDown size={18} className={'ms-auto ' + (open ? 'rotate-180' : '')} aria-hidden />
      </button>
      <div hidden={!open} id={id}>
        {open && <PreferenceControls key={profileId} profileId={profileId} ar={ar} />}
      </div>
    </section>
  );
}
