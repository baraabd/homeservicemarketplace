import { useRef } from 'react';
import { ArrowRight, Minus, Plus } from 'lucide-react';
import type { IntakeAnswerValue, IntakeQuestion } from '@homeservicemarketplace/contracts';
import { useIntakeLang } from './useIntakeLang';

const control =
  'min-h-12 min-w-0 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export function IntakeQuestionField({
  question,
  value,
  disabled,
  invalid,
  direction,
  autoAdvance,
  onChange,
}: {
  question: IntakeQuestion;
  value: IntakeAnswerValue | undefined;
  disabled: boolean;
  invalid: boolean;
  direction?: 'back' | 'forward';
  autoAdvance?: boolean;
  onChange: (value: IntakeAnswerValue, commit?: boolean) => void;
}) {
  // Arrow keys explore a native radio group. Space, Enter or a tap commits.
  const exploring = useRef(false);
  const { t, lang } = useIntakeLang();
  const helpId = `intake-${question.id}-help`;
  const errorId = `intake-${question.id}-error`;
  const options = question.options ?? [];
  const knownOptions = options.filter((option) => option.value !== 'unknown');
  const stacked = direction && knownOptions.length <= 4;
  const unknown = value === 'unknown';
  const multiple = question.kind === 'multi_choice';
  const hintId = `intake-${question.id}-hint`;
  const selected = Array.isArray(value)
    ? value
    : multiple && typeof value === 'string' && !unknown
      ? [value]
      : [];
  const toggleOption = (option: (typeof options)[number]) => {
    if (!multiple) return onChange(option.value, !exploring.current);
    if (selected.includes(option.value)) {
      const remaining = selected.filter((item) => item !== option.value);
      return onChange(remaining.length ? remaining : null);
    }
    const next = option.exclusive
      ? []
      : selected.filter(
          (item) => !options.find((candidate) => candidate.value === item)?.exclusive,
        );
    onChange([...next, option.value]);
  };
  const count = typeof value === 'number' ? value : null;
  const stepper = direction && question.kind === 'number' && question.integer;
  const min = question.min ?? 1;
  const stepButton =
    'grid size-12 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-800 disabled:bg-slate-100 disabled:text-slate-400 dark:bg-amber-950 dark:text-amber-200 dark:disabled:bg-slate-800';
  const textValue = typeof value === 'string' && !unknown ? value : '';
  const describedBy =
    [
      question.help ? helpId : null,
      multiple || autoAdvance ? hintId : null,
      invalid ? errorId : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <fieldset
      disabled={disabled}
      className={`min-w-0 space-y-3 ${direction ? 'motion-safe:animate-in motion-safe:fade-in motion-safe:duration-[420ms] motion-safe:ease-out' : ''} ${direction === 'back' ? 'motion-safe:slide-in-from-top-6' : direction === 'forward' ? 'motion-safe:slide-in-from-bottom-10' : ''}`}
      data-question-id={question.id}
    >
      <legend
        id={`intake-${question.id}-label`}
        className={`mb-3 max-w-full font-bold leading-relaxed text-slate-950 dark:text-slate-100 ${direction ? 'text-[1.375rem]' : 'text-lg'}`}
      >
        {question.label[lang]}
        <span className="ms-2 inline-block rounded-md bg-slate-100 px-2 py-0.5 align-middle text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {t(question.required ? 'intakeRequired' : 'wizardOptional')}
        </span>
      </legend>
      {question.help && (
        <p id={helpId} className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {question.help[lang]}
        </p>
      )}
      {autoAdvance && (
        <p
          id={hintId}
          className="flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300"
        >
          <ArrowRight
            size={16}
            aria-hidden
            className="shrink-0 text-amber-700 rtl:rotate-180 dark:text-amber-300"
          />
          {t('intakeSingleHint')}
        </p>
      )}
      {multiple && (
        <div className="flex items-center justify-between gap-2 text-sm text-slate-600 dark:text-slate-300">
          <p id={hintId}>{t(direction ? 'intakeMultiNextHint' : 'intakeMultiChoiceHint')}</p>
          <span
            role="status"
            className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-950"
          >
            {t('wizardSelected')} {selected.length.toLocaleString(lang)}
          </span>
        </div>
      )}
      {(question.kind === 'single_choice' || question.kind === 'multi_choice') && (
        <div
          className={`grid min-w-0 gap-2.5 ${stacked ? 'grid-cols-1' : 'grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))]'}`}
        >
          {knownOptions.map((option) => {
            const checked = multiple ? selected.includes(option.value) : value === option.value;
            return (
              <label
                key={option.value}
                className={`flex min-h-12 cursor-pointer items-center gap-2.5 rounded-2xl border px-3 py-3 font-medium leading-relaxed motion-safe:transition-colors ${stacked ? 'text-base' : 'text-sm'} ${checked ? 'border-amber-700 bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-700 dark:bg-amber-950 dark:text-amber-100' : 'border-slate-300 bg-white text-slate-800 hover:border-amber-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100'} has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-amber-700`}
              >
                <input
                  type={multiple ? 'checkbox' : 'radio'}
                  name={`intake-${question.id}`}
                  value={option.value}
                  checked={checked}
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                  className="size-[18px] shrink-0 accent-amber-700"
                  onKeyDown={(event) => {
                    if (multiple) return;
                    exploring.current = event.key.startsWith('Arrow');
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onChange(option.value);
                    }
                  }}
                  onKeyUp={() => {
                    exploring.current = false;
                  }}
                  onPointerDown={() => {
                    exploring.current = false;
                  }}
                  onClick={() => {
                    if (!multiple && checked && !exploring.current) onChange(option.value);
                  }}
                  onChange={() => toggleOption(option)}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{option.label[lang]}</span>
              </label>
            );
          })}
        </div>
      )}
      {question.kind === 'text' && (
        <textarea
          className={control}
          rows={3}
          aria-label={question.label[lang]}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          value={textValue}
          maxLength={question.maxLength}
          onChange={(event) => onChange(event.target.value || null)}
        />
      )}
      {question.kind === 'number' && (
        <div className="flex min-w-0 items-center gap-2">
          {stepper && (
            <button
              type="button"
              className={stepButton}
              disabled={count === null || count <= min}
              aria-label={t('intakeDecrease')}
              onClick={() => count !== null && onChange(Math.max(min, count - 1))}
            >
              <Minus size={20} aria-hidden />
            </button>
          )}
          <input
            className={`${control} ${stepper ? 'text-center font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none' : ''}`}
            type="number"
            inputMode={question.integer ? 'numeric' : 'decimal'}
            step={question.integer ? 1 : 'any'}
            aria-label={question.label[lang]}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            min={question.min}
            max={question.max}
            value={count ?? ''}
            onChange={(event) =>
              onChange(event.target.value === '' ? null : Number(event.target.value))
            }
          />
          {stepper && (
            <button
              type="button"
              className={stepButton}
              disabled={count !== null && question.max !== undefined && count >= question.max}
              aria-label={t('intakeIncrease')}
              onClick={() => onChange(count === null ? min : Math.max(min, count + 1))}
            >
              <Plus size={20} aria-hidden />
            </button>
          )}
          {question.unit && (
            <span className="max-w-[35%] shrink-0 text-sm text-slate-600 dark:text-slate-300">
              {question.unit[lang]}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {question.allowUnknown && (
          <button
            type="button"
            aria-pressed={unknown}
            aria-describedby={describedBy}
            onClick={() => onChange('unknown')}
            className={`min-h-11 rounded-xl border px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 ${unknown ? 'border-amber-700 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100' : 'border-slate-300 text-slate-700 dark:border-slate-600 dark:text-slate-200'}`}
          >
            {t('intakeUnknown')}
          </button>
        )}
        {value !== undefined && value !== null && (
          <button
            type="button"
            className="min-h-11 rounded-xl px-3 py-2 text-sm text-slate-600 underline focus-visible:outline-2 focus-visible:outline-amber-700 dark:text-slate-300"
            onClick={() => onChange(null)}
          >
            {t('intakeClear')}
          </button>
        )}
      </div>
      {invalid && (
        <p id={errorId} role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t('intakeInvalidAnswer')}
        </p>
      )}
    </fieldset>
  );
}
