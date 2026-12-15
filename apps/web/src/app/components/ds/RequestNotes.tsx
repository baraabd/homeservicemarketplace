import { useId, useState } from 'react';
import { ChevronDown, ClipboardList, Info } from 'lucide-react';

import { readPublishedScope } from '../../../lib/request-notes';

interface RequestNotesProps {
  description: string | null | undefined;
  lang: 'ar' | 'en';
  /** Bid lists only mount the full notes when the reader opens them. */
  collapsible?: boolean;
  /** Render inside an existing card without a second panel. */
  compact?: boolean;
}

export function RequestNotes({
  description,
  lang,
  collapsible = false,
  compact = false,
}: RequestNotesProps) {
  const headingId = useId();
  const bodyId = useId();
  const [expanded, setExpanded] = useState(false);
  if (!description?.trim()) return null;

  const heading = (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-200">
        <ClipboardList size={18} aria-hidden="true" />
      </span>
      {lang === 'ar' ? 'ملاحظات الطلب' : 'Request notes'}
    </>
  );
  const visible = !collapsible || expanded;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="request-notes"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className={
        compact
          ? '@container min-w-0 text-start wrap-anywhere'
          : `@container min-w-0 rounded-2xl border border-slate-200 bg-white px-4 text-start wrap-anywhere shadow-sm dark:border-slate-700 dark:bg-slate-900 ${collapsible ? 'mb-3 py-1.5' : 'py-3'}`
      }
    >
      <h2 id={headingId} className="text-base font-bold text-slate-900 dark:text-slate-50">
        {collapsible ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={bodyId}
            data-testid="request-notes-toggle"
            onClick={() => setExpanded(!expanded)}
            className={`flex min-h-11 w-full items-center gap-2 rounded-lg text-start font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${compact ? 'text-pv-body hover:bg-pv-bg' : 'text-base'}`}
          >
            {heading}
            <ChevronDown
              size={18}
              aria-hidden="true"
              className={expanded ? 'ms-auto rotate-180' : 'ms-auto'}
            />
          </button>
        ) : (
          <span className="flex items-center gap-2">{heading}</span>
        )}
      </h2>
      <div id={bodyId} hidden={!visible} className="pt-3">
        {visible && <NotesBody description={description} />}
      </div>
    </section>
  );
}

function NotesBody({ description }: { description: string }) {
  const scope = readPublishedScope(description);
  if (!scope) {
    return (
      <p
        dir="auto"
        className="whitespace-pre-wrap text-base leading-relaxed text-slate-800 dark:text-slate-100"
      >
        {description}
      </p>
    );
  }

  return (
    <div lang={scope.language} dir={scope.language === 'ar' ? 'rtl' : 'ltr'} className="space-y-3">
      <h3 className="text-base font-semibold leading-relaxed text-slate-900 dark:text-slate-50">
        {scope.title}
      </h3>
      {scope.inspection && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm leading-relaxed text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          <Info size={16} aria-hidden="true" className="mt-1 shrink-0" />
          {scope.inspection}
        </p>
      )}
      {scope.narrative && (
        <div className="rounded-xl border-s-4 border-blue-500 bg-blue-50 p-3 dark:bg-blue-950">
          <h4 className="text-sm font-bold text-blue-800 dark:text-blue-200">
            {scope.narrative.label}
          </h4>
          <p
            dir="auto"
            className="mt-1 whitespace-pre-wrap text-base leading-relaxed text-slate-900 dark:text-slate-50"
          >
            {scope.narrative.value}
          </p>
        </div>
      )}
      <div className="grid gap-x-6 text-slate-900 @lg:grid-cols-2 dark:text-slate-100">
        {scope.details.map((detail, index) => {
          if (detail.kind === 'item') {
            return (
              <h4
                key={index}
                className="col-span-full rounded-xl bg-slate-100 px-3 py-2 text-base font-bold dark:bg-slate-800"
              >
                {detail.text}
              </h4>
            );
          }
          if (detail.kind === 'text') {
            return (
              <p
                key={index}
                className="whitespace-pre-wrap border-t border-slate-200 py-3 text-base leading-relaxed dark:border-slate-700"
              >
                {detail.text}
              </p>
            );
          }
          return (
            <dl
              key={index}
              className="min-w-0 border-t border-slate-200 py-3 dark:border-slate-700"
            >
              <dt className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {detail.label}
              </dt>
              <dd className="mt-1 text-base font-semibold leading-relaxed">
                <bdi>{detail.value}</bdi>
              </dd>
            </dl>
          );
        })}
      </div>
    </div>
  );
}
