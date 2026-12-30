import { useRef, useState, type ReactNode } from 'react';
import { ChevronDown, NotebookPen, SlidersHorizontal, Sparkles } from 'lucide-react';
import { INTAKE_MAX_WORK_ITEMS } from '@homeservicemarketplace/contracts';
import { Button } from '../../components/ds/Button';
import { answerLabel } from './answerLabel';
import { IntakeWorkType } from './IntakeWorkType';
import { useIntakeLang } from './useIntakeLang';
import type { useQuestionNavigation } from './useQuestionNavigation';
import type { RequestIntakeController } from './useRequestIntake';

type Props = {
  intake: RequestIntakeController;
  disabled: boolean;
  navigation: ReturnType<typeof useQuestionNavigation>;
};

function Description({ intake, disabled, navigation: { changeDescription } }: Props) {
  const { t } = useIntakeLang();
  const descriptionKeys = {
    repair: 'intakeDescriptionRepair',
    install: 'intakeDescriptionInstall',
    replace: 'intakeDescriptionReplace',
    maintenance: 'intakeDescriptionMaintenance',
    clean: 'intakeDescriptionClean',
    inspect: 'intakeDescriptionInspect',
    project: 'intakeDescriptionProject',
  } as const;
  const descriptionKey =
    intake.workType && intake.workItems.length <= 1
      ? descriptionKeys[intake.workType]
      : 'intakeDescription';

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <label
          htmlFor="intake-description"
          className="block text-sm font-semibold text-slate-800 dark:text-slate-100"
        >
          {t(descriptionKey)}
        </label>
        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-600">
          {t('wizardOptional')}
        </span>
      </div>
      <textarea
        id="intake-description"
        disabled={disabled}
        rows={3}
        maxLength={2000}
        value={intake.description}
        onChange={(event) => changeDescription(event.target.value)}
        aria-describedby="intake-description-help"
        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
      />
      <p
        id="intake-description-help"
        className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300"
      >
        {t(
          intake.workType === 'install' || intake.workType === 'replace'
            ? 'intakeDescriptionInstallHint'
            : 'intakeDescriptionHint',
        )}
      </p>
    </div>
  );
}

function WorkItems({
  intake,
  disabled,
  navigation: { resetQuestion, focusQuestion },
  onAdd,
}: Props & { onAdd: () => void }) {
  const { t, lang } = useIntakeLang();
  const { session } = intake;
  if (!session) return null;
  return (
    <section
      aria-labelledby="intake-items-heading"
      className="space-y-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-700"
      data-testid="intake-work-items"
    >
      <h3
        id="intake-items-heading"
        className="text-base font-bold text-slate-900 dark:text-slate-100"
      >
        {t('intakeItems')}
      </h3>
      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {t('intakeItemsHint')}
      </p>
      <ol className="space-y-2">
        {intake.workItems.map((item, index) => {
          const projection = session.workItems?.find((entry) => entry.id === item.id);
          const assetQuestion = (projection ?? intake.activeWorkItem)?.questions.find(
            (question) => question.id === 'asset',
          );
          const asset =
            assetQuestion && item.answers.asset
              ? answerLabel(item.answers.asset, assetQuestion, lang, t('intakeUnknown'))
              : null;
          return (
            <li key={item.id}>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={item.id === intake.activeWorkItemId}
                data-testid={`intake-item-${index + 1}`}
                onClick={() => {
                  intake.selectWorkItem(item.id);
                  resetQuestion();
                  focusQuestion();
                }}
                className={`w-full rounded-xl border p-3 text-start ${item.id === intake.activeWorkItemId ? 'border-amber-700 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-50' : 'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'}`}
              >
                <span className="block text-sm font-semibold">
                  {t('intakeItem')} {(index + 1).toLocaleString(lang)} ·{' '}
                  {intake.catalog.data?.workTypeLabels[item.workType][lang]}
                </span>
                <span className="mt-1 block text-base">{asset ?? t('intakeItemPending')}</span>
                <span className="mt-1 block text-xs">
                  {t(
                    projection?.evaluation.canPublish ? 'intakeItemReady' : 'intakeItemIncomplete',
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          contrast="strong"
          state={
            disabled || intake.workItems.length >= INTAKE_MAX_WORK_ITEMS ? 'disabled' : 'default'
          }
          onClick={() => {
            intake.addWorkItem();
            resetQuestion();
            onAdd();
          }}
        >
          {t('intakeAddItem')}
        </Button>
        {intake.workItems.length > 1 && intake.activeWorkItemId && (
          <Button
            variant="text"
            contrast="strong"
            state={disabled ? 'disabled' : 'default'}
            onClick={() => {
              intake.removeWorkItem(intake.activeWorkItemId!);
              resetQuestion();
            }}
          >
            {t('intakeRemoveItem')}
          </Button>
        )}
      </div>
      {intake.workItems.length >= INTAKE_MAX_WORK_ITEMS && (
        <p className="text-sm text-slate-600 dark:text-slate-300">{t('intakeItemLimit')}</p>
      )}
    </section>
  );
}

function Assistance({
  intake,
  disabled,
  navigation: { safetyQuestion, questions, requestAssistance, editAnswer },
}: Props) {
  const { t, lang } = useIntakeLang();
  const ai = intake.aiResult ?? intake.session?.ai;
  return intake.guest ? (
    <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
      {t('guestIntakeHint')}
    </p>
  ) : (
    <>
      <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900 dark:bg-amber-950/30">
        <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
          {t('intakeAiIntro')}
        </p>
        {intake.workItems.length > 1 && (
          <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
            {t('intakeItemAiHint')}
          </p>
        )}
        <Button
          variant="secondary"
          contrast="strong"
          fullWidth
          state={
            disabled ||
            Boolean(intake.busy) ||
            intake.dependentQuestionsPending ||
            Boolean(safetyQuestion)
              ? 'disabled'
              : 'default'
          }
          leadingIcon={<Sparkles size={16} />}
          onClick={() => void requestAssistance()}
        >
          {intake.busy === 'assist' ? t('intakeAssisting') : t('intakeAssist')}
        </Button>
        {ai && (
          <p role="status" className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
            <strong>{t(ai.mode === 'ai' ? 'intakeAiUsed' : 'intakeGuided')}: </strong>
            {ai.message[lang]}
          </p>
        )}
        {ai?.mode === 'ai' && ai.suggestions.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {t('intakeAiSuggestions')}
            </h3>
            {ai.suggestions.map((suggestion) => {
              const question = questions.find((item) => item.id === suggestion.fieldId);
              if (!question) return null;
              return (
                <article
                  key={suggestion.fieldId}
                  className="space-y-2 rounded-xl border border-amber-200 bg-white p-3 dark:border-amber-900 dark:bg-slate-900"
                >
                  <p className="text-sm text-slate-800 dark:text-slate-100">
                    {question.label[lang]}{' '}
                    <strong>
                      {answerLabel(suggestion.value, question, lang, t('intakeUnknown'))}
                    </strong>
                  </p>
                  <p className="break-words text-sm text-slate-600 dark:text-slate-300">
                    {t('intakeSuggestionSource')} “{suggestion.evidence}”
                  </p>
                  <Button
                    variant="secondary"
                    contrast="strong"
                    state={disabled ? 'disabled' : 'default'}
                    onClick={() => editAnswer(suggestion.fieldId, suggestion.value)}
                  >
                    {t('intakeApplySuggestion')}
                  </Button>
                </article>
              );
            })}
          </div>
        )}
      </div>
      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {t('intakeDraftNote')}
      </p>
    </>
  );
}

export function IntakeOptions(props: Props & { categoryPicker?: ReactNode }) {
  const {
    intake,
    disabled,
    navigation: { showAll, resetQuestion, editAnswer },
    categoryPicker,
  } = props;
  const { t } = useIntakeLang();
  const details = useRef<HTMLDetailsElement>(null);
  const intro = !intake.session;
  const Icon = intro ? NotebookPen : SlidersHorizontal;
  const [initialOpen] = useState(Boolean(intake.description));
  const title = intro
    ? intake.description
      ? 'intakeCustomerNote'
      : 'intakeNotes'
    : 'intakeOptions';
  return (
    <details
      ref={details}
      data-testid={intro ? 'intake-notes' : 'intake-options'}
      open={intro ? initialOpen : showAll}
      className="group min-w-0 rounded-2xl bg-slate-50 text-slate-700 dark:bg-slate-800 dark:text-slate-100"
      onToggle={(event) => {
        const target = event.currentTarget;
        if (target.open && target.firstElementChild === document.activeElement) {
          target.scrollIntoView?.({ block: 'nearest' });
        }
      }}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-amber-700 [&::-webkit-details-marker]:hidden">
        <Icon size={18} aria-hidden className="shrink-0" />
        {t(title)}
        {intro && (
          <span className="text-xs font-normal text-slate-600 dark:text-slate-300">
            {t('wizardOptional')}
          </span>
        )}
        <ChevronDown
          aria-hidden
          size={18}
          className="ms-auto shrink-0 motion-safe:transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="space-y-4 px-3 pb-3">
        {!intro && (
          <>
            {categoryPicker}
            <WorkItems
              {...props}
              onAdd={() =>
                details.current
                  ?.querySelector<HTMLInputElement>('#intake-work-type input:checked')
                  ?.focus()
              }
            />
            {typeof intake.answers.locationDetails === 'string' &&
              intake.answers.locationDetails !== 'unknown' && (
                <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                  <p className="text-sm font-bold">{t('intakeLegacyNote')}</p>
                  <p className="break-words text-sm" dir="auto">
                    {intake.answers.locationDetails}
                  </p>
                  <Button
                    variant="text"
                    contrast="strong"
                    state={disabled ? 'disabled' : 'default'}
                    onClick={() => editAnswer('locationDetails', null)}
                  >
                    {t('intakeRemoveNote')}
                  </Button>
                </div>
              )}

            <IntakeWorkType
              intake={intake}
              disabled={disabled}
              onChange={(value) => {
                resetQuestion();
                intake.changeWorkType(value);
              }}
            />
          </>
        )}
        <Description {...props} />
        {!intro && <Assistance {...props} />}
      </div>
    </details>
  );
}
