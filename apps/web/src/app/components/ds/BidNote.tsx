import { MessageSquareText } from 'lucide-react';

const labels = {
  ar: { seeker: 'ملاحظة المهني على العرض', provider: 'ملاحظتك على العرض' },
  en: { seeker: 'Professional’s bid note', provider: 'Your bid note' },
};

/** A provider-authored bid note is always free text, separate from the request. */
export function BidNote({
  note,
  lang,
  viewer,
}: {
  note: string | null;
  lang: 'ar' | 'en';
  viewer: 'seeker' | 'provider';
}) {
  if (!note?.trim()) return null;
  return (
    <dl className="min-w-0 rounded-xl bg-slate-100 px-3 py-2.5 text-start wrap-anywhere dark:bg-slate-700">
      <dt className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
        <MessageSquareText size={16} aria-hidden="true" />
        {labels[lang][viewer]}
      </dt>
      <dd
        dir="auto"
        className="mt-1 whitespace-pre-wrap text-base leading-relaxed text-slate-900 dark:text-slate-50"
      >
        {note}
      </dd>
    </dl>
  );
}
