import { useId, useRef, type FormEvent } from 'react';
import type {
  FinancialReconciliationAction,
  FinancialReconciliationCaseV2,
  FinancialReconciliationProposalsV2,
} from '@homeservicemarketplace/contracts';
import { useIdentityState } from '../../../lib/use-identity-state';
import { Button } from '../../components/ui/button';
import { useLang } from '../../i18n/LanguageContext';
import { EXCEPTION_LABELS } from '../financial-operations/financial-operations.copy';
import { formatFinancialDate } from '../financial-operations/money-format';
import { actOnReconciliation, submitReconciliationProposal } from './reconciliation.api';
import {
  RECONCILIATION_ACTION_LABELS,
  RECONCILIATION_COPY,
  RECONCILIATION_STATE_LABELS,
} from './reconciliation.copy';
import {
  reconciliationIdempotencyKey,
  validReconciliationReason,
  validReconciliationReference,
} from './reconciliation.forms';
import { ReconciliationProposal } from './ReconciliationProposals';
import { useReconciliationCommand } from './use-reconciliation-command';
import {
  ReconciliationCommandNotice,
  ReconciliationDetail,
  ReconciliationNotice,
  reconciliationActionClass,
  reconciliationInputClass,
} from './reconciliation.ui';

export function ReconciliationCase({
  detail,
  proposals,
  userId,
  fresh,
  onRefresh,
  onForbidden,
  beforeRevisions,
  onProposalPage,
}: {
  detail: FinancialReconciliationCaseV2;
  proposals: FinancialReconciliationProposalsV2;
  userId: string;
  fresh: boolean;
  onRefresh: () => void;
  onForbidden: () => void;
  beforeRevisions: Array<number | undefined>;
  onProposalPage: (revisions: Array<number | undefined>) => void;
}) {
  const { lang } = useLang();
  const t = RECONCILIATION_COPY[lang];
  const actionId = useId();
  const identity = `${userId}:${detail.exceptionId}`;
  const [form, setForm] = useIdentityState(identity, {
    action: '' as FinancialReconciliationAction | '',
    reason: '',
    correction: '',
    invalid: false,
  });
  const errorRef = useRef<HTMLParagraphElement>(null);
  const preview = useReconciliationCommand(
    `${identity}:preview`,
    actOnReconciliation,
    undefined,
    onForbidden,
  );
  const confirmed = () => {
    preview.clear();
    onRefresh();
  };
  const execution = useReconciliationCommand(
    `${identity}:execute`,
    actOnReconciliation,
    confirmed,
    onForbidden,
  );
  const submission = useReconciliationCommand(
    `${identity}:submit`,
    submitReconciliationProposal,
    confirmed,
    onForbidden,
  );
  const locked = !fresh || preview.locked || execution.locked || submission.locked;
  const checked =
    preview.status === 'succeeded' &&
    preview.response?.status === 'DRY_RUN' &&
    preview.response.revision === detail.operation.revision &&
    preview.request &&
    detail.allowedActions.includes(preview.request.action);
  const proposal =
    checked && preview.request && preview.response
      ? {
          ...preview.request,
          dryRun: false,
          payloadHash: preview.response.payloadHash,
          approvalDecisionId: null,
        }
      : null;
  function change(field: 'action' | 'reason' | 'correction', value: string) {
    preview.clear();
    execution.clear();
    submission.clear();
    setForm((current) => ({ ...current, [field]: value, invalid: false }));
  }
  async function check(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    if (
      !form.action ||
      !detail.allowedActions.includes(form.action) ||
      !validReconciliationReason(form.reason) ||
      (form.correction && !validReconciliationReference(form.correction))
    ) {
      setForm((current) => ({ ...current, invalid: true }));
      requestAnimationFrame(() => errorRef.current?.focus());
      return;
    }
    submission.clear();
    execution.clear();
    await preview.submit({
      contractVersion: 'hsm.reconciliation.v2',
      exceptionId: detail.exceptionId,
      action: form.action,
      expectedRevision: detail.operation.revision,
      reasonCode: form.reason,
      correctionTransactionId: form.correction || null,
      dryRun: true,
      idempotencyKey: reconciliationIdempotencyKey(),
      payloadHash: null,
      approvalDecisionId: null,
    });
  }
  return (
    <div className="min-w-0 space-y-6" data-testid="reconciliation-case">
      <div className="space-y-3">
        <p className="font-medium">
          {EXCEPTION_LABELS[lang][detail.kind]} · {detail.resolvedAt ? t.resolved : t.open}
        </p>
        <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
          <ReconciliationDetail label={t.exceptionId}>
            {detail.publicCode ?? detail.exceptionId}
          </ReconciliationDetail>
          <ReconciliationDetail label={t.subject}>{detail.subjectId}</ReconciliationDetail>
          <ReconciliationDetail label={t.revision}>
            {detail.operation.revision.toLocaleString(lang)}
          </ReconciliationDetail>
          <ReconciliationDetail label={t.severity}>
            {RECONCILIATION_STATE_LABELS[lang][detail.operation.severity]}
          </ReconciliationDetail>
          <ReconciliationDetail label={t.checked}>
            {formatFinancialDate(detail.operation.lastCheckedAt, lang)}
          </ReconciliationDetail>
          <ReconciliationDetail label={t.currency}>{detail.scope.currency}</ReconciliationDetail>
          <ReconciliationDetail label={t.startsAt}>
            {formatFinancialDate(detail.scope.startsAt, lang)}
          </ReconciliationDetail>
          <ReconciliationDetail label={t.endsAt}>
            {formatFinancialDate(detail.scope.endsAt, lang)}
          </ReconciliationDetail>
        </dl>
        <p className="text-sm leading-relaxed text-muted-foreground">{t.notMoneyMovement}</p>
      </div>
      {!detail.allowedActions.length ? (
        <ReconciliationNotice>{t.noAction}</ReconciliationNotice>
      ) : (
        <form
          onSubmit={check}
          noValidate
          className="min-w-0 space-y-4"
          aria-busy={preview.status === 'pending'}
        >
          {form.invalid && (
            <p
              ref={errorRef}
              tabIndex={-1}
              role="alert"
              className="rounded-lg border border-border p-3 text-sm"
            >
              {t.formInvalid}
            </p>
          )}
          <fieldset disabled={locked} className="grid min-w-0 gap-4">
            <div className="grid min-w-0 gap-1 text-sm font-medium">
              <label htmlFor={actionId}>{t.action}</label>
              <select
                id={actionId}
                className={reconciliationInputClass}
                value={form.action}
                onChange={(event) => change('action', event.target.value)}
              >
                <option value="">{t.chooseAction}</option>
                {detail.allowedActions.map((action) => (
                  <option key={action} value={action}>
                    {RECONCILIATION_ACTION_LABELS[lang][action]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid min-w-0 gap-1 text-sm font-medium">
              <label htmlFor="reconciliation-reason">{t.reason}</label>
              <input
                id="reconciliation-reason"
                className={reconciliationInputClass}
                value={form.reason}
                maxLength={64}
                autoComplete="off"
                dir="ltr"
                onChange={(event) => change('reason', event.target.value)}
                aria-describedby="reconciliation-reason-hint"
              />
              <span id="reconciliation-reason-hint" className="font-normal text-muted-foreground">
                {t.reasonHint}
              </span>
            </div>
            <div className="grid min-w-0 gap-1 text-sm font-medium">
              <label htmlFor="reconciliation-correction">{t.correction}</label>
              <input
                id="reconciliation-correction"
                className={reconciliationInputClass}
                value={form.correction}
                maxLength={128}
                autoComplete="off"
                dir="ltr"
                onChange={(event) => change('correction', event.target.value)}
                aria-describedby="reconciliation-correction-hint"
              />
              <span
                id="reconciliation-correction-hint"
                className="font-normal text-muted-foreground"
              >
                {t.correctionHint}
              </span>
            </div>
          </fieldset>
          {!proposal && (
            <Button type="submit" className={reconciliationActionClass} disabled={locked}>
              {preview.status === 'pending' ? t.previewing : t.preview}
            </Button>
          )}
          {preview.status === 'succeeded' && !checked && (
            <ReconciliationNotice alert>{t.changed}</ReconciliationNotice>
          )}
          <ReconciliationCommandNotice
            command={preview}
            success={checked ? t.previewReady : t.changed}
          />
          {proposal &&
            (proposal.action === 'RESOLVE' ? (
              <Button
                type="button"
                className={reconciliationActionClass}
                disabled={locked || submission.status === 'succeeded'}
                onClick={() => {
                  void submission.submit({
                    contractVersion: 'hsm.reconciliation.v2',
                    proposal,
                    idempotencyKey: reconciliationIdempotencyKey(),
                  });
                }}
              >
                {t.submitProposal}
              </Button>
            ) : (
              <Button
                type="button"
                className={reconciliationActionClass}
                disabled={locked || execution.status === 'succeeded'}
                onClick={() => {
                  void execution.submit(proposal);
                }}
              >
                {t.execute}
              </Button>
            ))}
          <ReconciliationCommandNotice command={submission} success={t.submitted} />
          <ReconciliationCommandNotice command={execution} success={t.accepted} />
        </form>
      )}
      <section className="min-w-0 space-y-3" aria-labelledby="reconciliation-proposals-title">
        <h3 id="reconciliation-proposals-title" className="text-lg font-semibold">
          {t.proposalsTitle}
        </h3>
        {!proposals.items.length ? (
          <ReconciliationNotice>{t.noProposals}</ReconciliationNotice>
        ) : (
          proposals.items.map((item) => (
            <ReconciliationProposal
              key={item.id}
              item={item}
              userId={userId}
              fresh={fresh}
              onRefresh={onRefresh}
              onForbidden={onForbidden}
            />
          ))
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className={reconciliationActionClass}
            disabled={!fresh || beforeRevisions.length === 1}
            onClick={() => onProposalPage(beforeRevisions.slice(0, -1))}
          >
            {t.previous}
          </Button>
          <Button
            variant="outline"
            className={reconciliationActionClass}
            disabled={!fresh || proposals.nextBeforeRevision === null}
            onClick={() => {
              if (proposals.nextBeforeRevision !== null)
                onProposalPage([...beforeRevisions, proposals.nextBeforeRevision]);
            }}
          >
            {t.next}
          </Button>
        </div>
      </section>
      <section className="min-w-0 space-y-3" aria-labelledby="reconciliation-decisions-title">
        <h3 id="reconciliation-decisions-title" className="text-lg font-semibold">
          {t.decisionHistory}
        </h3>
        {!detail.decisions.length ? (
          <ReconciliationNotice>{t.noDecisions}</ReconciliationNotice>
        ) : (
          <ol className="space-y-3">
            {detail.decisions.map((decision) => (
              <li key={decision.id} className="min-w-0 rounded-xl border border-border p-4">
                <p className="font-medium">{RECONCILIATION_ACTION_LABELS[lang][decision.action]}</p>
                <dl className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
                  <ReconciliationDetail label={t.reason}>
                    {decision.reasonCode}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.revision}>
                    {decision.revision.toLocaleString(lang)}
                  </ReconciliationDetail>
                  <ReconciliationDetail label={t.maker}>
                    {decision.makerUserId}
                  </ReconciliationDetail>
                  {decision.checkerUserId && (
                    <ReconciliationDetail label={t.checker}>
                      {decision.checkerUserId}
                    </ReconciliationDetail>
                  )}
                  <ReconciliationDetail label={t.checked}>
                    {formatFinancialDate(decision.createdAt, lang)}
                  </ReconciliationDetail>
                </dl>
              </li>
            ))}
          </ol>
        )}
        {detail.historyTruncated && (
          <p className="text-sm text-muted-foreground">{t.historyTruncated}</p>
        )}
      </section>
    </div>
  );
}
