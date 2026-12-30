import {
  ArrowLeftRight,
  ClipboardCheck,
  Hammer,
  HardHat,
  Settings2,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type { IntakeWorkType as WorkType } from '@homeservicemarketplace/contracts';
import { useIntakeLang } from './useIntakeLang';
import type { RequestIntakeController } from './useRequestIntake';

const icons = {
  repair: Wrench,
  install: Hammer,
  replace: ArrowLeftRight,
  maintenance: Settings2,
  clean: Sparkles,
  inspect: ClipboardCheck,
  project: HardHat,
} satisfies Record<WorkType, typeof Wrench>;

// Native select menus are painted outside the app on some mobile webviews.
// Keep the full label and radio target inside the dialog at every width.
export function IntakeWorkType({
  intake,
  disabled,
  onChange,
}: {
  intake: RequestIntakeController;
  disabled: boolean;
  onChange: (value: WorkType) => void;
}) {
  const { t, lang } = useIntakeLang();
  const compact = Boolean(intake.session);
  return (
    <fieldset id="intake-work-type" disabled={disabled} className="min-w-0">
      <legend
        className={`max-w-full font-bold text-slate-950 dark:text-slate-50 ${compact ? 'mb-2 text-base' : 'mb-1 text-[1.375rem] leading-snug'}`}
      >
        {t('intakeWorkType')}
      </legend>
      {!compact && (
        <p className="mb-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {t('intakeIntro')}
        </p>
      )}
      <div className="grid min-w-0 grid-cols-2 gap-2">
        {intake.template?.allowedWorkTypes.map((type) => {
          const Icon = icons[type];
          const checked = intake.workType === type;
          return (
            <label
              key={type}
              className={`flex min-w-0 cursor-pointer gap-1.5 border p-2.5 motion-safe:transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-amber-700
              ${compact ? 'min-h-12 items-center rounded-xl' : 'min-h-20 flex-col rounded-2xl'}
              ${checked ? 'border-amber-700 bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-700 dark:bg-amber-950 dark:text-amber-50' : 'border-slate-200 bg-white text-slate-900 hover:border-amber-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50'}`}
            >
              <span className="flex items-center justify-between gap-2">
                {!compact && (
                  <span
                    className={`grid size-8 place-items-center rounded-xl ${checked ? 'bg-amber-700 text-white' : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200'}`}
                  >
                    <Icon aria-hidden size={20} />
                  </span>
                )}
                <input
                  type="radio"
                  name="intake-work-type"
                  value={type}
                  checked={checked}
                  className="size-[18px] shrink-0 accent-amber-700"
                  onChange={() => onChange(type)}
                />
              </span>
              <span className="min-w-0 text-sm font-semibold leading-relaxed [overflow-wrap:anywhere]">
                {intake.catalog.data?.workTypeLabels[type][lang]}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
