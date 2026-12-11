import type { ReactNode } from 'react';
import { Button } from '../../components/ui/button';
import { useLang } from '../../i18n/LanguageContext';
import { RECONCILIATION_COPY } from './reconciliation.copy';

export const reconciliationActionClass = 'min-h-11 min-w-11 whitespace-normal text-start';
export const reconciliationInputClass =
  'min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-base text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60';

export function ReconciliationNotice({
  children,
  alert = false,
}: {
  children: ReactNode;
  alert?: boolean;
}) {
  return (
    <div
      role={alert ? 'alert' : 'status'}
      className="rounded-xl border border-border bg-muted p-4 text-sm leading-relaxed"
    >
      {children}
    </div>
  );
}
export function ReconciliationDetail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium [overflow-wrap:anywhere]">
        <bdi>{children}</bdi>
      </dd>
    </div>
  );
}
export function ReconciliationCommandNotice({
  command,
  success,
}: {
  command: {
    status: string;
    errorStatus?: number;
    ambiguous: boolean;
    retry: () => Promise<unknown>;
  };
  success: string;
}) {
  const { lang } = useLang();
  const t = RECONCILIATION_COPY[lang];
  if (command.status === 'idle') return null;
  if (command.status === 'pending') return <ReconciliationNotice>{t.saving}</ReconciliationNotice>;
  if (command.status === 'succeeded') return <ReconciliationNotice>{success}</ReconciliationNotice>;
  return (
    <ReconciliationNotice alert>
      <p>
        {[401, 403, 404].includes(command.errorStatus ?? 0)
          ? t.forbidden
          : command.errorStatus === 409
            ? t.changed
            : command.ambiguous
              ? t.unknown
              : t.blocked}
      </p>
      {command.ambiguous && (
        <Button
          variant="outline"
          className={`mt-3 ${reconciliationActionClass}`}
          onClick={() => {
            void command.retry();
          }}
        >
          {t.retryExact}
        </Button>
      )}
    </ReconciliationNotice>
  );
}
