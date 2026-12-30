import { useState } from 'react';
import { Button } from '../../components/ds/Button';
import { useIntakeLang } from './useIntakeLang';
import type { RequestIntakeController } from './useRequestIntake';

export function IntakeDrafts({ intake }: { intake: RequestIntakeController }) {
  const { t, lang } = useIntakeLang();
  const [discardId, setDiscardId] = useState<string | null>(null);

  return (
    <>
      {intake.drafts.isPending && (
        <p role="status" className="text-sm text-slate-600">
          {t('intakeLoading')}
        </p>
      )}
      {intake.drafts.isError && (
        <div role="alert" className="space-y-2 text-sm text-red-700">
          <p>{t('intakeUnavailable')}</p>
          <Button
            variant="secondary"
            contrast="strong"
            onClick={() => void intake.drafts.refetch()}
          >
            {t('intakeRetry')}
          </Button>
        </div>
      )}
      {intake.ownDrafts.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('intakeDrafts')}
          </h3>
          {intake.ownDrafts.map((draft) => (
            <article
              key={draft.id}
              className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700"
            >
              <p className="break-words text-sm text-slate-700 dark:text-slate-200">
                {draft.review.title[lang]}
              </p>
              <time
                className="block text-xs text-slate-600 dark:text-slate-300"
                dateTime={draft.updatedAt}
              >
                {new Date(draft.updatedAt).toLocaleString(lang)}
              </time>
              {discardId === draft.id ? (
                <div className="space-y-2">
                  <p className="text-sm text-slate-900 dark:text-slate-100">
                    {t('intakeDiscardConfirm')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      contrast="strong"
                      state={intake.busy ? 'disabled' : 'default'}
                      onClick={() => void intake.discard(draft).then(() => setDiscardId(null))}
                    >
                      {t('intakeDiscard')}
                    </Button>
                    <Button variant="text" contrast="strong" onClick={() => setDiscardId(null)}>
                      {t('intakeDiscardCancel')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    contrast="strong"
                    state={intake.busy ? 'disabled' : 'default'}
                    onClick={() => void intake.resume(draft.id)}
                  >
                    {t('intakeResume')}
                  </Button>
                  <Button
                    variant="text"
                    contrast="strong"
                    state={intake.busy ? 'disabled' : 'default'}
                    onClick={() => setDiscardId(draft.id)}
                  >
                    {t('intakeDiscard')}
                  </Button>
                </div>
              )}
            </article>
          ))}
          <p className="text-sm text-slate-600 dark:text-slate-300">{t('intakeNewDraft')}</p>
        </div>
      )}
    </>
  );
}
