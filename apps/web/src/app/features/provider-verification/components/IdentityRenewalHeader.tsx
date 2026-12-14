import { Check, IdCard, LockKeyhole } from 'lucide-react';

import { useLang } from '../../../i18n/LanguageContext';
import { RENEWAL_COPY, type StateCopy } from '../copy/provider-verification-copy';
import { RENEWAL_STEPS, type RenewalStep } from '../verification-view-state';

interface IdentityRenewalHeaderProps {
  step: RenewalStep;
  copy: StateCopy;
  suspended: boolean;
  submittedAt: string | null;
}

export function IdentityRenewalHeader({
  step,
  copy,
  suspended,
  submittedAt,
}: IdentityRenewalHeaderProps) {
  const { lang } = useLang();
  const t = RENEWAL_COPY[lang];
  const current = RENEWAL_STEPS.indexOf(step);
  const sent = step === 'review' && submittedAt ? new Date(submittedAt) : null;

  return (
    <header className="space-y-4 text-pv-text">
      <div className="flex items-center gap-2 text-sm font-bold text-pv-accent-hover">
        <IdCard size={20} aria-hidden="true" />
        {t.heading}
      </div>
      <ol aria-label={t.heading} className="grid grid-cols-4">
        {RENEWAL_STEPS.map((item, index) => {
          const done = index < current;
          const active = step === item;
          return (
            <li
              key={item}
              aria-current={active ? 'step' : undefined}
              className="relative flex min-w-0 flex-col items-center gap-1 text-center"
            >
              {index > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute -start-1/2 top-3.5 h-0.5 w-full ${index <= current ? 'bg-pv-accent' : 'bg-pv-border'}`}
                />
              )}
              <span
                aria-hidden="true"
                className={`relative z-10 grid size-7 place-items-center rounded-full text-sm font-bold ring-4 ring-pv-surface ${
                  active
                    ? 'bg-blue-700 text-white'
                    : done
                      ? 'bg-pv-accent-subtle text-pv-accent-hover'
                      : 'bg-pv-surface-sunken text-pv-muted'
                }`}
              >
                {done ? <Check size={16} /> : (index + 1).toLocaleString(lang)}
              </span>
              <span
                className={`text-xs leading-5 ${active ? 'font-bold text-pv-accent-hover' : 'text-pv-muted'}`}
              >
                {t.steps[item]}
                {done && <span className="sr-only"> {t.complete}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      <div
        className="space-y-1.5 rounded-2xl bg-pv-accent-subtle p-4"
        aria-live="polite"
        aria-atomic="true"
      >
        <h2 className="text-lg font-bold leading-7">{copy.title}</h2>
        <p className="text-sm leading-6 text-pv-muted">{copy.body}</p>
        {sent && Number.isFinite(sent.getTime()) && (
          <p className="text-xs font-semibold leading-5">
            {t.submittedAt}{' '}
            <time dateTime={sent.toISOString()}>
              {sent.toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })}
            </time>
          </p>
        )}
      </div>
      {suspended && (
        <p className="flex items-start gap-2 text-xs leading-5 text-pv-muted">
          <LockKeyhole className="mt-0.5 shrink-0" size={15} aria-hidden="true" />
          {t.suspended}
        </p>
      )}
    </header>
  );
}
