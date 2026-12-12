import type {
  FinancialReconciliationRunV2,
  FinancialReconciliationStatusV1,
} from '@homeservicemarketplace/contracts';
import { Card } from '../../components/ui/card';
import { useLang } from '../../i18n/LanguageContext';
import { formatFinancialDate } from '../financial-operations/money-format';
import { RECONCILIATION_COPY, RECONCILIATION_STATE_LABELS } from './reconciliation.copy';
import { ReconciliationDetail, ReconciliationNotice } from './reconciliation.ui';

export function ReconciliationRunHistory({
  runs,
  status,
}: {
  runs: FinancialReconciliationRunV2[];
  status: FinancialReconciliationStatusV1;
}) {
  const { lang } = useLang();
  const t = RECONCILIATION_COPY[lang];
  return (
    <section className="min-w-0 space-y-4" aria-labelledby="reconciliation-runs-title">
      <h2 id="reconciliation-runs-title" className="text-xl font-semibold">
        {t.runsTitle}
      </h2>
      <Card className="min-w-0 space-y-3 p-4">
        <h3 className="font-semibold">{t.statusTitle}</h3>
        <p role="status">{RECONCILIATION_STATE_LABELS[lang][status.state]}</p>
        {status.scope && (
          <dl className="grid min-w-0 gap-3 sm:grid-cols-3">
            <ReconciliationDetail label={t.currency}>{status.scope.currency}</ReconciliationDetail>
            <ReconciliationDetail label={t.startsAt}>
              {formatFinancialDate(status.scope.startsAt, lang)}
            </ReconciliationDetail>
            <ReconciliationDetail label={t.endsAt}>
              {formatFinancialDate(status.scope.endsAt, lang)}
            </ReconciliationDetail>
          </dl>
        )}
        <p className="text-sm leading-relaxed text-muted-foreground">{t.statusScope}</p>
      </Card>
      {!runs.length ? (
        <ReconciliationNotice>{t.noRuns}</ReconciliationNotice>
      ) : (
        <ul className="grid min-w-0 gap-4 lg:grid-cols-2">
          {runs.map((run) => (
            <li className="min-w-0" key={run.id}>
              <Card className="min-w-0 space-y-4 p-4" data-testid={`reconciliation-run-${run.id}`}>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">
                    <bdi>{run.currency}</bdi> · {RECONCILIATION_STATE_LABELS[lang][run.state]}
                  </h3>
                  <span className="text-sm">{run.sourceComplete ? t.complete : t.incomplete}</span>
                </div>
                <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <ReconciliationDetail label={t.runId}>{run.id}</ReconciliationDetail>
                  <ReconciliationDetail label={t.sourceWindowId}>
                    {run.windowId}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.startsAt}>
                    {formatFinancialDate(run.startsAt, lang)}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.endsAt}>
                    {formatFinancialDate(run.endsAt, lang)}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.matched}>
                    {run.matchedCount.toLocaleString(lang)}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.unmatched}>
                    {run.unmatchedCount.toLocaleString(lang)}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.lastChecked}>
                    {formatFinancialDate(run.lastCheckedAt, lang)}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.source}>{t.independent}</ReconciliationDetail>
                </dl>
                {run.failureCode && <ReconciliationNotice alert>{t.blocked}</ReconciliationNotice>}
                {run.evidenceDigest && (
                  <details className="min-w-0 text-sm">
                    <summary className="min-h-11 cursor-pointer py-3 focus-visible:outline-2 focus-visible:outline-ring">
                      {t.evidenceDigest}
                    </summary>
                    <p className="break-all font-mono">
                      <bdi>{run.evidenceDigest}</bdi>
                    </p>
                  </details>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm leading-relaxed text-muted-foreground">{t.historyLimited}</p>
    </section>
  );
}
