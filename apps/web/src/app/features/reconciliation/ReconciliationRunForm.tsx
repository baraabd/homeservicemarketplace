import { useRef, type FormEvent } from 'react';
import type { FinancialReconciliationRunsV2 } from '@homeservicemarketplace/contracts';
import { useIdentityState } from '../../../lib/use-identity-state';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { useLang } from '../../i18n/LanguageContext';
import { startReconciliationRun } from './reconciliation.api';
import { RECONCILIATION_COPY } from './reconciliation.copy';
import { reconciliationIdempotencyKey, reconciliationUtc } from './reconciliation.forms';
import { useReconciliationCommand } from './use-reconciliation-command';
import {
  ReconciliationCommandNotice,
  ReconciliationNotice,
  reconciliationActionClass,
  reconciliationInputClass,
} from './reconciliation.ui';

export function ReconciliationRunForm({
  data,
  userId,
  fresh,
  onRefresh,
  onForbidden,
}: {
  data: FinancialReconciliationRunsV2;
  userId: string;
  fresh: boolean;
  onRefresh: () => void;
  onForbidden: () => void;
}) {
  const { lang } = useLang();
  const t = RECONCILIATION_COPY[lang];
  const identity = `${userId}:${data.source?.id ?? 'unavailable'}`;
  const [form, setForm] = useIdentityState(identity, {
    currency: '',
    startsAt: '',
    endsAt: '',
    invalid: false,
  });
  const errorRef = useRef<HTMLParagraphElement>(null);
  const command = useReconciliationCommand(
    identity,
    startReconciliationRun,
    onRefresh,
    onForbidden,
  );
  const enabled = fresh && data.canRun && Boolean(data.source) && data.allowedCurrencies.length > 0;
  function change(field: 'currency' | 'startsAt' | 'endsAt', value: string) {
    command.clear();
    setForm((current) => ({ ...current, [field]: value, invalid: false }));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!enabled || command.locked) return;
    const startsAt = reconciliationUtc(form.startsAt);
    const endsAt = reconciliationUtc(form.endsAt);
    if (
      !data.source ||
      !data.allowedCurrencies.includes(form.currency) ||
      !startsAt ||
      !endsAt ||
      Date.parse(startsAt) <= 0 ||
      Date.parse(endsAt) <= Date.parse(startsAt) ||
      Date.parse(endsAt) - Date.parse(startsAt) > data.windowPolicy.maxWindowSeconds * 1000 ||
      Date.parse(endsAt) > Date.parse(data.windowPolicy.latestEndAt)
    ) {
      setForm((current) => ({ ...current, invalid: true }));
      requestAnimationFrame(() => errorRef.current?.focus());
      return;
    }
    await command.submit({
      contractVersion: 'hsm.reconciliation.v2',
      currency: form.currency,
      startsAt,
      endsAt,
      expectedSourceId: data.source.id,
      idempotencyKey: reconciliationIdempotencyKey(),
    });
  }
  return (
    <section aria-labelledby="reconciliation-start-title" className="min-w-0 space-y-3">
      <h2 id="reconciliation-start-title" className="text-xl font-semibold">
        {t.startTitle}
      </h2>
      {!data.source || !data.allowedCurrencies.length ? (
        <ReconciliationNotice>{t.unavailable}</ReconciliationNotice>
      ) : !data.canRun ? (
        <ReconciliationNotice>{t.runReadOnly}</ReconciliationNotice>
      ) : (
        <Card className="min-w-0 p-4">
          <form
            className="grid min-w-0 gap-4"
            onSubmit={submit}
            noValidate
            aria-busy={command.status === 'pending'}
          >
            <p
              id="reconciliation-window-hint"
              className="text-sm leading-relaxed text-muted-foreground"
            >
              {t.windowHint}
            </p>
            {form.invalid && (
              <p
                ref={errorRef}
                tabIndex={-1}
                role="alert"
                className="rounded-lg border border-border p-3 text-sm"
              >
                {t.windowInvalid}
              </p>
            )}
            <fieldset
              disabled={!enabled || command.locked}
              className="grid min-w-0 gap-4 sm:grid-cols-3"
              aria-describedby="reconciliation-window-hint"
            >
              <label className="min-w-0 space-y-1 text-sm font-medium">
                {t.currency}
                <select
                  value={form.currency}
                  onChange={(event) => change('currency', event.target.value)}
                  className={reconciliationInputClass}
                  required
                >
                  <option value="">{t.chooseCurrency}</option>
                  {data.allowedCurrencies.map((currency) => (
                    <option key={currency} value={currency}>
                      {currency}
                    </option>
                  ))}
                </select>
              </label>
              <label className="min-w-0 space-y-1 text-sm font-medium">
                {t.startsAt}
                <input
                  type="datetime-local"
                  step="1"
                  value={form.startsAt}
                  onChange={(event) => change('startsAt', event.target.value)}
                  className={reconciliationInputClass}
                  required
                />
              </label>
              <label className="min-w-0 space-y-1 text-sm font-medium">
                {t.endsAt}
                <input
                  type="datetime-local"
                  step="1"
                  value={form.endsAt}
                  onChange={(event) => change('endsAt', event.target.value)}
                  className={reconciliationInputClass}
                  required
                />
              </label>
            </fieldset>
            <div>
              <Button
                className={reconciliationActionClass}
                disabled={!enabled || command.locked}
                type="submit"
              >
                {command.status === 'pending' ? t.starting : t.start}
              </Button>
            </div>
            <ReconciliationCommandNotice command={command} success={t.runAccepted} />
          </form>
        </Card>
      )}
    </section>
  );
}
