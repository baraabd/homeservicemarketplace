import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MutateProviderProfileCorrectionResponse,
  ProviderProfileCorrection,
  ProviderProfileCorrectionField,
} from '@homeservicemarketplace/contracts';
import { adminProvidersQueryKeys } from '../../../hooks/admin/useAdminProviders';
import { requestStatus } from '../api';
import type { ReviewLanguage } from '../copy';
import {
  cancelProfileCorrection,
  decideProfileCorrection,
  getProfileCorrections,
  profileCorrectionsQueryKey,
  requestProfileCorrection,
} from '../profile-corrections-api';
import {
  PROFILE_CORRECTION_COPY,
  PROFILE_CORRECTION_FIELDS,
  PROFILE_CORRECTION_STATUS,
  profileCorrectionTask,
} from '../profile-correction-copy';
import { ReviewDialog } from './ReviewDialog';
import { ReviewBanner } from './ReviewPrimitives';
import { formatReviewDate } from '../format-review-date';

type Command = {
  action: 'request' | 'approve' | 'reject' | 'cancel';
  revision: string;
  requestId?: string;
};

/** Review a proposed correction without changing application, identity or work access state. */
export function ReviewProfileCorrections({
  providerProfileId,
  fields,
  lang,
  readOnly = false,
  active = true,
  onChanged,
}: {
  providerProfileId: string;
  fields: readonly ProviderProfileCorrectionField[];
  lang: ReviewLanguage;
  readOnly?: boolean;
  active?: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const t = PROFILE_CORRECTION_COPY[lang];
  const labels = PROFILE_CORRECTION_FIELDS[lang];
  const qc = useQueryClient();
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const [selection, setSelection] = useState<Command | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<number | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [notice, setNotice] = useState<'recorded' | 'refreshFailed' | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const query = useQuery({
    queryKey: profileCorrectionsQueryKey(providerProfileId),
    queryFn: ({ signal }) => getProfileCorrections(providerProfileId, signal),
    enabled: active,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const data =
    !query.isError && query.data?.providerProfileId === providerProfileId ? query.data : undefined;
  const mutation = useMutation({
    mutationFn: async (run: () => Promise<MutateProviderProfileCorrectionResponse>) => run(),
  });
  const paused = readOnly || query.isFetching || query.isError || !active;
  const matching =
    data?.requests.filter((request) => request.fields.some((field) => fields.includes(field))) ??
    [];
  const activeRequest = data?.requests.find(
    (request) => request.status === 'REQUESTED' || request.status === 'SUBMITTED',
  );
  const selectedRequest = data?.requests.find((request) => request.id === selection?.requestId);
  const current =
    !!selection &&
    !!data &&
    (selection.action === 'request'
      ? data.canRequest && data.revision === selection.revision
      : !!selectedRequest &&
        selectedRequest.revision === selection.revision &&
        selectedRequest.availableActions.includes(selection.action));

  function choose(
    action: Command['action'],
    button: HTMLButtonElement,
    request?: ProviderProfileCorrection,
  ) {
    if (!data || paused || mutation.isPending) return;
    if (action === 'request' ? !data.canRequest : !request?.availableActions.includes(action))
      return;
    openerRef.current = button;
    setSelection({ action, revision: request?.revision ?? data.revision, requestId: request?.id });
    setError(null);
    setInvalid(false);
    setNotice(null);
  }
  async function send() {
    if (!selection || !current || paused || mutation.isPending || error === 403 || error === 409)
      return;
    const providerMessage = message.trim();
    if (providerMessage.length < 3 || providerMessage.length > 2000) {
      setInvalid(true);
      return;
    }
    const signature = JSON.stringify({ providerProfileId, fields, selection, providerMessage });
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: crypto.randomUUID() };
    const body = {
      expectedRevision: selection.revision,
      idempotencyKey: attempt.current.key,
      providerMessage,
    };
    let response: MutateProviderProfileCorrectionResponse;
    try {
      response = await mutation.mutateAsync(() =>
        selection.action === 'request'
          ? requestProfileCorrection(providerProfileId, {
              ...body,
              fields: [...fields],
              reasonCode: 'INFORMATION_UNCLEAR',
            })
          : selection.action === 'cancel'
            ? cancelProfileCorrection(providerProfileId, selection.requestId!, {
                ...body,
                reasonCode: 'NO_LONGER_REQUIRED',
              })
            : decideProfileCorrection(providerProfileId, selection.requestId!, {
                ...body,
                decision: selection.action === 'approve' ? 'APPROVED' : 'REJECTED',
                reasonCode:
                  selection.action === 'approve' ? 'CORRECTION_CONFIRMED' : 'CORRECTION_REQUIRED',
              }),
      );
    } catch (failure) {
      setError(requestStatus(failure) ?? 500);
      return;
    }
    qc.setQueryData(profileCorrectionsQueryKey(providerProfileId), response.view);
    setSelection(null);
    setMessage('');
    setError(null);
    attempt.current = null;
    setNotice('recorded');
    void qc.invalidateQueries({ queryKey: adminProvidersQueryKeys.root });
    try {
      await onChanged();
    } catch {
      setNotice('refreshFailed');
    }
  }
  const title =
    selection?.action === 'approve'
      ? t.approve
      : selection?.action === 'reject'
        ? t.reject
        : selection?.action === 'cancel'
          ? t.cancelRequest
          : t.request;
  const unavailable =
    data?.unavailableReason === 'SELF_REVIEW'
      ? t.selfReview
      : data?.unavailableReason === 'PROFILE_NOT_ACCEPTED'
        ? t.notAccepted
        : data?.unavailableReason === 'ACCOUNT_INELIGIBLE'
          ? t.accountIneligible
          : data?.unavailableReason === 'ACTIVE_REQUEST_EXISTS'
            ? t.activeElsewhere
            : t.permission;

  return (
    <section
      className="ar-stack"
      aria-label={`${t.title}: ${fields.map((field) => labels[field]).join(', ')}`}
      data-testid={`review-profile-corrections-${fields[0]}`}
    >
      <div className="ar-divider" />
      <div className="ar-subheader">
        <h3 className="ar-subheading">{t.title}</h3>
        <button
          className="ar-button"
          type="button"
          disabled={readOnly || query.isFetching || mutation.isPending || !active}
          onClick={() => void query.refetch()}
        >
          {t.refresh}
        </button>
      </div>
      <p className="ar-muted">{t.hint}</p>
      {query.isPending && <p role="status">{t.loading}</p>}
      {query.isError && (
        <ReviewBanner role="alert" tone="danger">
          {requestStatus(query.error) === 403 ? t.permission : t.unavailable}
        </ReviewBanner>
      )}
      {notice && (
        <ReviewBanner role="status" tone={notice === 'recorded' ? 'success' : 'warning'}>
          {t[notice]}
        </ReviewBanner>
      )}
      {data && !data.canRequest && <p className="ar-muted">{unavailable}</p>}
      {activeRequest && !matching.some((request) => request.id === activeRequest.id) && (
        <a
          className="ar-button"
          href={`#review-section-${profileCorrectionTask(activeRequest.fields[0])}`}
        >
          {t.openActive}
        </a>
      )}
      {data?.canRequest && (
        <button
          className="ar-button"
          type="button"
          disabled={paused || mutation.isPending}
          onClick={(event) => choose('request', event.currentTarget)}
        >
          {t.request}
        </button>
      )}
      {data && !matching.length && <p className="ar-muted">{t.empty}</p>}
      {matching.map((request) => (
        <article
          className="ar-card ar-stack"
          key={request.id}
          aria-label={`${t.title} ${PROFILE_CORRECTION_STATUS[lang][request.status]}`}
        >
          <div className="ar-subheader">
            <strong>{PROFILE_CORRECTION_STATUS[lang][request.status]}</strong>
            <time dateTime={request.requestedAt}>
              {formatReviewDate(request.requestedAt, lang, t.missing)}
            </time>
          </div>
          <p>
            <strong>{t.instruction}: </strong>
            {request.providerMessage}
          </p>
          <CorrectionValues request={request} lang={lang} />
          {request.responseMessage && (
            <p>
              <strong>{t.response}: </strong>
              {request.responseMessage}
            </p>
          )}
          {request.decisionMessage && (
            <p>
              <strong>{t.decision}: </strong>
              {request.decisionMessage}
            </p>
          )}
          <div className="ar-actions">
            {(['approve', 'reject', 'cancel'] as const)
              .filter((action) => request.availableActions.includes(action))
              .map((action) => (
                <button
                  className={`ar-button${action === 'approve' ? ' ar-button-primary' : ''}`}
                  type="button"
                  key={action}
                  disabled={paused || mutation.isPending}
                  onClick={(event) => choose(action, event.currentTarget, request)}
                >
                  {action === 'approve'
                    ? t.approve
                    : action === 'reject'
                      ? t.reject
                      : t.cancelRequest}
                </button>
              ))}
          </div>
        </article>
      ))}
      {data?.historyTruncated && <p className="ar-muted">{t.historyLimit}</p>}
      <ReviewDialog
        open={!!selection}
        title={title}
        description={t.hint}
        openerRef={openerRef}
        onClose={() => {
          if (!mutation.isPending) setSelection(null);
        }}
      >
        <p>
          <strong>{t.fields}: </strong>
          {(selectedRequest?.fields ?? fields)
            .map((field) => labels[field])
            .join(lang === 'ar' ? '، ' : ', ')}
        </p>
        {selectedRequest?.proposedValues && (
          <CorrectionValues request={selectedRequest} lang={lang} />
        )}
        <label className="ar-label">
          {t.message}
          <textarea
            className="ar-input"
            rows={4}
            minLength={3}
            maxLength={2000}
            required
            value={message}
            aria-invalid={invalid}
            onChange={(event) => {
              setMessage(event.target.value);
              setInvalid(false);
            }}
          />
          <small>{t.messageHint}</small>
        </label>
        {invalid && (
          <ReviewBanner role="alert" tone="danger">
            {t.required}
          </ReviewBanner>
        )}
        {(paused || !current || error === 403 || error === 409) && (
          <ReviewBanner role="alert" tone="warning">
            {t.stale}
          </ReviewBanner>
        )}
        {error && error !== 403 && error !== 409 && (
          <ReviewBanner role="alert" tone="danger">
            {t.failed}
          </ReviewBanner>
        )}
        <div className="ar-actions">
          <button
            className="ar-button ar-button-primary"
            type="button"
            data-testid="profile-correction-confirm"
            disabled={paused || !current || mutation.isPending || error === 403 || error === 409}
            onClick={() => void send()}
          >
            {mutation.isPending
              ? t.saving
              : selection?.action === 'request'
                ? t.confirm
                : t.confirmDecision}
          </button>
          <button
            className="ar-button"
            type="button"
            disabled={mutation.isPending}
            onClick={() => setSelection(null)}
          >
            {t.close}
          </button>
        </div>
      </ReviewDialog>
    </section>
  );
}

function CorrectionValues({
  request,
  lang,
}: {
  request: ProviderProfileCorrection;
  lang: ReviewLanguage;
}) {
  const t = PROFILE_CORRECTION_COPY[lang];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {[
        { title: t.previous, values: request.previousValues },
        ...(request.proposedValues ? [{ title: t.proposed, values: request.proposedValues }] : []),
      ].map(({ title, values }) => (
        <section className="ar-stack" aria-label={title} key={title}>
          <h4 className="ar-subheading">{title}</h4>
          <dl className="ar-stack">
            {request.fields.map((field) => (
              <div key={field}>
                <dt className="ar-muted">{PROFILE_CORRECTION_FIELDS[lang][field]}</dt>
                <dd>
                  <bdi>
                    {values[field] == null || values[field] === '' ? t.missing : values[field]}
                  </bdi>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
