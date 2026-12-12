import { useSearchParams } from 'react-router';
import { LanguageProvider, useLang } from '../../i18n/LanguageContext';
import { Button } from '../../components/ui/button';
import { ReconciliationWorkspace } from '../reconciliation/ReconciliationWorkspace';
import { RECONCILIATION_COPY } from '../reconciliation/reconciliation.copy';
import { FinancialOperationsView } from './FinancialOperationsView';

/** Guarded by the coordinated Admin route and fresh API permission checks. */
export function AdminFinancialOperations() {
  return (
    <LanguageProvider>
      <AdminFinancialWorkspace />
    </LanguageProvider>
  );
}

function AdminFinancialWorkspace() {
  const [params, setParams] = useSearchParams();
  const reconciliation = params.get('workspace') === 'reconciliation';
  const { lang, dir, darkMode } = useLang();
  const t = RECONCILIATION_COPY[lang];
  function select(value: 'reports' | 'reconciliation') {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value === 'reconciliation') next.set('workspace', value);
      else next.delete('workspace');
      return next;
    });
  }
  return (
    <>
      <div
        dir={dir}
        lang={lang}
        className={`${darkMode ? 'dark ' : ''}border-b border-border bg-background text-foreground`}
      >
        <nav
          className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 py-3 sm:px-6 lg:px-8"
          aria-label={t.navigation}
        >
          <Button
            variant={!reconciliation ? 'default' : 'outline'}
            className="h-auto min-h-11 max-w-full shrink wrap-anywhere whitespace-normal transition-colors motion-reduce:transition-none"
            aria-current={!reconciliation ? 'page' : undefined}
            onClick={() => select('reports')}
          >
            {t.reportsTab}
          </Button>
          <Button
            variant={reconciliation ? 'default' : 'outline'}
            className="h-auto min-h-11 max-w-full shrink wrap-anywhere whitespace-normal transition-colors motion-reduce:transition-none"
            aria-current={reconciliation ? 'page' : undefined}
            onClick={() => select('reconciliation')}
          >
            {t.reconciliationTab}
          </Button>
        </nav>
      </div>
      {reconciliation ? (
        <ReconciliationWorkspace onReports={() => select('reports')} />
      ) : (
        <FinancialOperationsView audience="admin" />
      )}
    </>
  );
}
