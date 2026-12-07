import type { IntakeAnswerValue, IntakeQuestion } from '@homeservicemarketplace/contracts';
import { useIntakeLang } from './useIntakeLang';

const control =
  'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export function IntakeQuestionField({
  question,
  value,
  disabled,
  invalid,
  onChange,
}: {
  question: IntakeQuestion;
  value: IntakeAnswerValue | undefined;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: IntakeAnswerValue) => void;
}) {
  const { t, lang } = useIntakeLang();
  const helpId = `intake-${question.id}-help`;
  const errorId = `intake-${question.id}-error`;
  const options = question.options ?? [];
  const knownOptions = options.filter((option) => option.value !== 'unknown');
  const unknown = value === 'unknown';
  const selected = Array.isArray(value) ? value : [];
  const textValue = typeof value === 'string' && !unknown ? value : '';
  const describedBy =
    [question.help ? helpId : null, invalid ? errorId : null].filter(Boolean).join(' ') ||
    undefined;
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3" data-question-id={question.id}>
      <legend className="mb-2 text-base font-semibold leading-relaxed text-slate-900 dark:text-slate-100">
        {question.label[lang]}
        {question.required && (
          <span className="ms-2 text-xs font-normal text-slate-600 dark:text-slate-300">
            {t('intakeRequired')}
          </span>
        )}
      </legend>
      {question.help && (
        <p id={helpId} className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {question.help[lang]}
        </p>
      )}
      {question.kind === 'multi_choice' && (
        <p className="text-sm text-slate-600 dark:text-slate-300">{t('intakeMultiChoiceHint')}</p>
      )}
      {(question.kind === 'single_choice' || question.kind === 'multi_choice') && (
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          {knownOptions.map((option) => (
            <label
              key={option.value}
              className={`flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 text-base leading-relaxed ${value === option.value || selected.includes(option.value) ? 'border-amber-700 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100' : 'border-slate-300 bg-white text-slate-800 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100'} has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-amber-700`}
            >
              <input
                type={question.kind === 'multi_choice' ? 'checkbox' : 'radio'}
                name={`intake-${question.id}`}
                value={option.value}
                checked={
                  question.kind === 'multi_choice'
                    ? selected.includes(option.value)
                    : value === option.value
                }
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                className="size-4 shrink-0 accent-amber-700"
                onChange={(event) =>
                  onChange(
                    question.kind === 'single_choice'
                      ? option.value
                      : event.target.checked
                        ? option.exclusive
                          ? [option.value]
                          : [
                              ...selected.filter(
                                (item) =>
                                  !options.find((candidate) => candidate.value === item)?.exclusive,
                              ),
                              option.value,
                            ]
                        : selected.filter((item) => item !== option.value),
                  )
                }
              />
              <span className="min-w-0 break-words">{option.label[lang]}</span>
            </label>
          ))}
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
        <div className="flex items-center gap-2">
          <input
            className={control}
            type="number"
            inputMode="decimal"
            step={question.integer ? 1 : 'any'}
            aria-label={question.label[lang]}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            min={question.min}
            max={question.max}
            value={typeof value === 'number' ? value : ''}
            onChange={(event) =>
              onChange(event.target.value === '' ? null : Number(event.target.value))
            }
          />
          {question.unit && (
            <span className="shrink-0 text-sm text-slate-600 dark:text-slate-300">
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
