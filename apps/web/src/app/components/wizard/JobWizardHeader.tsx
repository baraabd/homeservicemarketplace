import { Check, ChevronLeft, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useIntakeLang } from '../../features/request-intake/useIntakeLang';
import { stageLabels, type WizardStage } from './useWizardStage';

export type { WizardStage } from './useWizardStage';

export function JobWizardHeader({
  stage,
  hasReview,
  direct,
  service,
  icon,
  onBack,
  onClose,
  disabled,
}: {
  stage: Exclude<WizardStage, 'success'> | 'review';
  hasReview: boolean;
  direct: boolean;
  service: string;
  icon: ReactNode;
  onBack: () => void;
  onClose: () => void;
  disabled: boolean;
}) {
  const { t, lang } = useIntakeLang();
  const labels = {
    details: stageLabels.details,
    review: 'wizardReview',
    media: stageLabels.media,
    location: hasReview ? 'wizardLocation' : stageLabels.location,
  };
  const stages = (Object.keys(labels) as Array<keyof typeof labels>).filter(
    (key) => (key !== 'review' || hasReview) && (key !== 'media' || !direct),
  );
  const activeIndex = stages.indexOf(stage);
  const control =
    'grid size-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-700 focus-visible:outline-2 focus-visible:outline-amber-700 disabled:opacity-50 motion-safe:active:scale-95';
  return (
    <header className="shrink-0 px-4 pb-2 pt-2">
      <div className="flex items-center gap-3 pb-2 pt-1">
        {stage === 'details' ? (
          icon
        ) : (
          <button
            type="button"
            onClick={onBack}
            disabled={disabled}
            aria-label={t(direct && !hasReview ? 'intakeEdit' : 'back')}
            className={control}
          >
            <ChevronLeft aria-hidden size={20} className="rtl:rotate-180" />
          </button>
        )}
        <div className="min-w-0 flex-1 text-start">
          <p className="text-base font-bold text-slate-900">{t('postJob')}</p>
          <p className="truncate text-sm text-slate-600">{service}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={disabled}
          aria-label={t('cancel')}
          className={control}
        >
          <X aria-hidden size={18} />
        </button>
      </div>
      <ol aria-label={t('wizardSteps')} className="@container flex gap-1.5">
        {stages.map((key, index) => {
          const done = index < activeIndex;
          const active = key === stage;
          return (
            <li
              key={key}
              aria-current={active ? 'step' : undefined}
              tabIndex={active ? -1 : undefined}
              className={`relative min-w-0 flex-1 rounded-sm pb-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 motion-safe:transition-colors ${done ? 'text-emerald-800' : active ? 'font-bold text-amber-900' : 'text-slate-600'}`}
            >
              <span
                className={`flex h-full flex-wrap items-center justify-center gap-1 text-center [overflow-wrap:anywhere] ${stages.length === 4 ? '@max-[19rem]:flex-col' : ''}`}
              >
                <span
                  aria-hidden
                  className={`grid size-5 shrink-0 place-items-center rounded-full font-bold ${done ? 'bg-emerald-100' : active ? 'bg-amber-100' : 'bg-slate-100'}`}
                >
                  {done ? <Check size={14} /> : (index + 1).toLocaleString(lang)}
                </span>
                <span className="sr-only">
                  {(index + 1).toLocaleString(lang)} {t('intakeOf')}{' '}
                  {stages.length.toLocaleString(lang)} ·{' '}
                </span>
                {t(labels[key])}
              </span>
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-1 overflow-hidden rounded-full bg-slate-200"
              >
                <span
                  className={`block h-full origin-left rtl:origin-right motion-safe:transition-[scale,background-color] motion-safe:duration-200 ${done ? 'bg-emerald-600' : 'bg-amber-500'} ${active || done ? 'scale-x-100' : 'scale-x-0'}`}
                />
              </span>
            </li>
          );
        })}
      </ol>
    </header>
  );
}
