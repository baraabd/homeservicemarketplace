import { Check, ChevronLeft, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useIntakeLang } from '../../features/request-intake/useIntakeLang';

const stageLabels = {
  details: 'wizardDetails',
  media: 'wizardPhotos',
  location: 'locationAndTime',
} as const;
export type WizardStage = keyof typeof stageLabels | 'success';

export function JobWizardHeader({
  stage,
  direct,
  service,
  icon,
  onBack,
  onClose,
  disabled,
}: {
  stage: Exclude<WizardStage, 'success'>;
  direct: boolean;
  service: string;
  icon: ReactNode;
  onBack: () => void;
  onClose: () => void;
  disabled: boolean;
}) {
  const { t } = useIntakeLang();
  const stages = (Object.keys(stageLabels) as Array<keyof typeof stageLabels>).filter(
    (key) => key !== 'media' || !direct,
  );
  const control =
    'grid size-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-700 focus-visible:outline-2 focus-visible:outline-amber-700 disabled:opacity-50 motion-safe:active:scale-95';
  return (
    <header className="shrink-0 px-4 pb-2">
      <div className="flex items-center gap-3 pb-2 pt-1">
        {stage === 'details' ? (
          icon
        ) : (
          <button
            type="button"
            onClick={onBack}
            disabled={disabled}
            aria-label={t(direct ? 'intakeEdit' : 'back')}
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
      <ol aria-label={t('wizardSteps')} aria-live="polite" className="flex gap-2">
        {stages.map((key, index) => {
          const done = index < stages.indexOf(stage);
          const active = key === stage;
          return (
            <li
              key={key}
              aria-current={active ? 'step' : undefined}
              className={`flex-1 border-b-[3px] pb-2 text-xs motion-safe:transition-colors motion-safe:duration-300 ${done ? 'border-emerald-600 text-emerald-800' : active ? 'border-amber-500 font-bold text-amber-900' : 'border-slate-200 text-slate-600'}`}
            >
              <span className="flex h-full items-center justify-center gap-1">
                <span
                  aria-hidden
                  className={`grid size-5 shrink-0 place-items-center rounded-full font-bold ${done ? 'bg-emerald-100' : active ? 'bg-amber-100' : 'bg-slate-100'}`}
                >
                  {done ? <Check size={14} /> : index + 1}
                </span>
                {t(stageLabels[key])}
              </span>
            </li>
          );
        })}
      </ol>
    </header>
  );
}
