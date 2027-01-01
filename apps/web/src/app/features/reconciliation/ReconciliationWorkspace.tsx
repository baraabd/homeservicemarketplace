import { useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useAuth } from '../../../lib/auth-provider';
import { useIdentityState } from '../../../lib/use-identity-state';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { useLang } from '../../i18n/LanguageContext';
import {
  financialErrorStatus,
  useFinancialException,
  useFinancialReconciliation,
} from '../financial-operations/financial-operations.api';
import {
  EXCEPTION_LABELS,
  FINANCIAL_OPERATIONS_COPY,
} from '../financial-operations/financial-operations.copy';
import { formatFinancialDate } from '../financial-operations/money-format';
import {
  useReconciliationCase,
  useReconciliationProposals,
  useReconciliationRuns,
} from './reconciliation.api';
import { RECONCILIATION_COPY } from './reconciliation.copy';
import { ReconciliationRunForm } from './ReconciliationRunForm';
import { ReconciliationRunHistory } from './ReconciliationRunHistory';
import { ReconciliationCase } from './ReconciliationCase';
import {
  ReconciliationDetail,
  ReconciliationNotice,
  reconciliationActionClass,
} from './reconciliation.ui';

type View = {
  selectedId: string | null;
  cursors: Array<string | undefined>;
  proposalCursors: Array<number | undefined>;
  denied: boolean;
};
const initialView: View = {
  selectedId: null,
  cursors: [undefined],
  proposalCursors: [undefined],
  denied: false,
};

export function ReconciliationWorkspace({ onReports }: { onReports: () => void }) {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const { lang, dir, darkMode, toggleLang, toggleDarkMode } = useLang();
  const t = RECONCILIATION_COPY[lang];
  const financialText = FINANCIAL_OPERATIONS_COPY[lang];
  const [view, setView] = useIdentityState(userId, initialView);
  const opener = useRef<HTMLButtonElement | null>(null);
  const runs = useReconciliationRuns(userId);
  const exceptions = useFinancialReconciliation(userId, Boolean(userId), view.cursors.at(-1));
  // The reporting authority includes historical exceptions with no R34 case.
  // Resolve that distinction before requesting case history or offering actions.
  const record = useFinancialException(userId, view.selectedId);
  const hasCase = record.isSuccess && Boolean(record.data.operation);
  const detail = useReconciliationCase(userId, hasCase ? view.selectedId : null);
  const proposals = useReconciliationProposals(
    userId,
    hasCase && detail.isSuccess ? (view.selectedId ?? '') : '',
    view.proposalCursors.at(-1),
  );
  const denied =
    view.denied ||
    [runs.error, exceptions.error, record.error, detail.error, proposals.error].some((error) =>
      [401, 403].includes(financialErrorStatus(error) ?? 0),
    );
  const loading = runs.isPending || exceptions.isPending;
  const failed = runs.isError || exceptions.isError;
  const busy = runs.isFetching || exceptions.isFetching;
  const fresh =
    !failed && !busy && !denied && runs.isFetchedAfterMount && exceptions.isFetchedAfterMount;
  const caseFresh =
    fresh &&
    hasCase &&
    !record.isFetching &&
    record.isFetchedAfterMount &&
    detail.isSuccess &&
    proposals.isSuccess &&
    !detail.isFetching &&
    !proposals.isFetching &&
    detail.isFetchedAfterMount &&
    proposals.isFetchedAfterMount;
  async function refresh() {
    const results = await Promise.all([
      runs.refetch(),
      exceptions.refetch(),
      ...(view.selectedId ? [record.refetch()] : []),
      ...(view.selectedId && hasCase ? [detail.refetch(), proposals.refetch()] : []),
    ]);
    if (results.every((result) => result.isSuccess))
      setView((state) => ({ ...state, denied: false }));
  }
  const onRefresh = () => {
    void refresh();
  };
  const onForbidden = () => setView((state) => ({ ...state, denied: true }));
  function close() {
    setView((state) => ({ ...state, selectedId: null, proposalCursors: [undefined] }));
  }
  return (
    <div
      dir={dir}
      lang={lang}
      className={`${darkMode ? 'dark ' : ''}min-h-screen bg-background text-foreground`}
    >
      <main
        className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6 p-4 sm:p-6 lg:p-8"
        data-testid="reconciliation-workspace"
      >
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <Button variant="outline" className={reconciliationActionClass} onClick={onReports}>
            {t.back}
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className={reconciliationActionClass}
              aria-label={t.changeLanguage}
              onClick={toggleLang}
            >
              {t.language}
            </Button>
            <Button
              variant="outline"
              className={reconciliationActionClass}
              onClick={toggleDarkMode}
            >
              {t.theme}
            </Button>
          </div>
        </header>
        <div className="min-w-0 space-y-2">
          <p className="text-sm font-medium text-muted-foreground">{t.sandbox}</p>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t.title}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{t.description}</p>
        </div>
        {!userId ? (
          <ReconciliationNotice>{t.signIn}</ReconciliationNotice>
        ) : (
          <>
            <div>
              <Button
                variant="outline"
                className={reconciliationActionClass}
                onClick={onRefresh}
                disabled={busy}
              >
                {busy ? t.refreshing : t.refresh}
              </Button>
            </div>
            {denied ? (
              <ReconciliationNotice alert>{t.forbidden}</ReconciliationNotice>
            ) : loading ? (
              <ReconciliationNotice>{t.loading}</ReconciliationNotice>
            ) : failed ? (
              <ReconciliationNotice alert>
                {runs.isPaused || exceptions.isPaused ? t.offline : t.failed}
              </ReconciliationNotice>
            ) : runs.data && exceptions.data ? (
              <>
                <ReconciliationRunForm
                  data={runs.data}
                  userId={userId}
                  fresh={fresh}
                  onRefresh={onRefresh}
                  onForbidden={onForbidden}
                />
                <ReconciliationRunHistory runs={runs.data.items} status={runs.data.status} />
                <section
                  aria-labelledby="reconciliation-exceptions-title"
                  className="min-w-0 space-y-4"
                >
                  <h2 id="reconciliation-exceptions-title" className="text-xl font-semibold">
                    {t.exceptionsTitle}
                  </h2>
                  {!exceptions.data.items.length ? (
                    <ReconciliationNotice>{t.noExceptions}</ReconciliationNotice>
                  ) : (
                    <ul className="grid min-w-0 gap-3 md:grid-cols-2">
                      {exceptions.data.items.map((item) => (
                        <li key={item.id} className="min-w-0">
                          <Card className="min-w-0 space-y-3 p-4">
                            <h3 className="font-semibold">{EXCEPTION_LABELS[lang][item.kind]}</h3>
                            <p className="break-all text-sm">
                              <bdi>{item.caseCode ?? item.id}</bdi>
                            </p>
                            <p className="text-sm">{item.resolvedAt ? t.resolved : t.open}</p>
                            <Button
                              variant="outline"
                              className={reconciliationActionClass}
                              aria-label={`${t.inspect}: ${item.caseCode ?? item.id}`}
                              disabled={!fresh}
                              onClick={(event) => {
                                opener.current = event.currentTarget;
                                setView((state) => ({
                                  ...state,
                                  selectedId: item.id,
                                  proposalCursors: [undefined],
                                }));
                              }}
                            >
                              {t.inspect}
                            </Button>
                          </Card>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      className={reconciliationActionClass}
                      disabled={!fresh || view.cursors.length === 1}
                      onClick={() =>
                        setView((state) => ({ ...state, cursors: state.cursors.slice(0, -1) }))
                      }
                    >
                      {t.previous}
                    </Button>
                    <Button
                      variant="outline"
                      className={reconciliationActionClass}
                      disabled={!fresh || !exceptions.data.nextCursor}
                      onClick={() => {
                        if (exceptions.data?.nextCursor)
                          setView((state) => ({
                            ...state,
                            cursors: [...state.cursors, exceptions.data!.nextCursor!],
                          }));
                      }}
                    >
                      {t.next}
                    </Button>
                  </div>
                </section>
              </>
            ) : null}
          </>
        )}
      </main>
      {userId && !denied && view.selectedId && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
            <Dialog.Content
              dir={dir}
              lang={lang}
              className={`${darkMode ? 'dark ' : ''}fixed inset-x-4 top-1/2 z-50 mx-auto grid max-h-[90dvh] max-w-3xl -translate-y-1/2 gap-4 overflow-y-auto rounded-xl border border-border bg-background p-4 text-foreground shadow-lg sm:p-6`}
              onCloseAutoFocus={(event) => {
                if (opener.current?.isConnected) {
                  event.preventDefault();
                  opener.current.focus();
                }
              }}
            >
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <Dialog.Title className="text-xl font-semibold">{t.caseTitle}</Dialog.Title>
                <Button
                  variant="outline"
                  className={reconciliationActionClass}
                  aria-label={t.changeLanguage}
                  onClick={toggleLang}
                >
                  {t.language}
                </Button>
                <Dialog.Close asChild>
                  <Button variant="outline" className={reconciliationActionClass}>
                    {t.close}
                  </Button>
                </Dialog.Close>
              </div>
              <Dialog.Description className="text-sm leading-relaxed text-muted-foreground">
                {t.notMoneyMovement}
              </Dialog.Description>
              {record.isPending || (hasCase && (detail.isPending || proposals.isPending)) ? (
                <ReconciliationNotice>{t.loading}</ReconciliationNotice>
              ) : record.isError || (hasCase && (detail.isError || proposals.isError)) ? (
                <ReconciliationNotice alert>{t.failed}</ReconciliationNotice>
              ) : record.data && !hasCase ? (
                <>
                  <ReconciliationNotice>{t.legacyReadOnly}</ReconciliationNotice>
                  <dl className="grid min-w-0 gap-3">
                    <ReconciliationDetail label={financialText.exception}>
                      {EXCEPTION_LABELS[lang][record.data.exception.kind]}
                    </ReconciliationDetail>
                    <ReconciliationDetail label={t.exceptionId}>
                      {record.data.exception.caseCode ?? record.data.exception.id}
                    </ReconciliationDetail>
                    <ReconciliationDetail label={t.subject}>
                      {`${record.data.exception.subjectType}: ${record.data.exception.subjectId}`}
                    </ReconciliationDetail>
                    <ReconciliationDetail label={financialText.detected}>
                      {formatFinancialDate(record.data.exception.detectedAt, lang)}
                    </ReconciliationDetail>
                    <ReconciliationDetail label={t.resolved}>
                      {record.data.exception.resolvedAt
                        ? formatFinancialDate(record.data.exception.resolvedAt, lang)
                        : t.open}
                    </ReconciliationDetail>
                  </dl>
                </>
              ) : hasCase && detail.data && proposals.data ? (
                <ReconciliationCase
                  detail={detail.data}
                  proposals={proposals.data}
                  userId={userId}
                  fresh={caseFresh}
                  onRefresh={onRefresh}
                  onForbidden={onForbidden}
                  beforeRevisions={view.proposalCursors}
                  onProposalPage={(proposalCursors) =>
                    setView((state) => ({ ...state, proposalCursors }))
                  }
                />
              ) : null}
              <Button
                variant="outline"
                className={reconciliationActionClass}
                onClick={onRefresh}
                disabled={record.isFetching || detail.isFetching || proposals.isFetching}
              >
                {t.refresh}
              </Button>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
