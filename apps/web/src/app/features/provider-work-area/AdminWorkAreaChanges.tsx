import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ProviderWorkArea,
  ProviderWorkAreaChange,
  ProviderWorkAreaChangeStatus,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { adminProvidersQueryKeys } from '../../hooks/admin/useAdminProviders';
import { useCursorHistory } from '../admin-directory/hooks/useCursorHistory';
import { useDirectoryLocation } from '../admin-directory/hooks/useDirectoryLocation';
import { AdminMapPreview } from '../admin-provider-review/components/AdminMapPreview';
import { reviewQueryKey } from '../admin-provider-review/api';
import {
  decideProviderWorkAreaChange,
  listProviderWorkAreaChanges,
} from '../../../lib/provider/provider-work-area-api';
import {
  WORK_AREA_COPY,
  WORK_AREA_STATUS,
  workAreaError,
  workAreaName,
  type WorkAreaLanguage,
} from './copy';
import '../admin-provider-review/admin-review.css';

const queueKey = ['admin', 'provider-work-area-changes'] as const;
const statuses: ProviderWorkAreaChangeStatus[] = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

export function AdminWorkAreaChanges({
  providerProfileId,
  readOnly = false,
  active = true,
}: {
  providerProfileId?: string;
  readOnly?: boolean;
  active?: boolean;
} = {}) {
  const { lang, dir } = useLang();
  const copy = WORK_AREA_COPY[lang];
  const client = useQueryClient();
  // Only the global queue owns the URL. The dossier keeps its own tab and return target.
  const directory = useDirectoryLocation();
  const localPages = useCursorHistory();
  const pages = providerProfileId ? localPages : directory;
  const [localStatus, setLocalStatus] = useState<ProviderWorkAreaChangeStatus>('PENDING');
  const status = providerProfileId
    ? localStatus
    : (statuses.find((value) => value === directory.params.get('status')) ?? 'PENDING');
  const [notice, setNotice] = useState('');
  const { cursor } = pages;
  const query = useQuery({
    queryKey: [...queueKey, providerProfileId ?? 'all', status, cursor],
    queryFn: ({ signal }) => listProviderWorkAreaChanges(status, cursor, signal, providerProfileId),
    enabled: active,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: ({
      id,
      action,
      reason,
    }: {
      id: string;
      action: 'approve' | 'reject';
      reason: string;
    }) => decideProviderWorkAreaChange(id, action, { reason }),
    onSuccess: async (response) => {
      setNotice(WORK_AREA_STATUS[response.request.status][lang]);
      await Promise.all([
        client.invalidateQueries({ queryKey: queueKey }),
        client.invalidateQueries({ queryKey: adminProvidersQueryKeys.root }),
        client.invalidateQueries({ queryKey: reviewQueryKey(response.request.providerProfileId) }),
      ]);
    },
    onError: () => void client.invalidateQueries({ queryKey: queueKey }),
  });
  const unexpectedProvider =
    !!providerProfileId &&
    query.data?.items.some((request) => request.providerProfileId !== providerProfileId);
  const data = query.isError || unexpectedProvider ? undefined : query.data;
  const busy = readOnly || query.isFetching || mutation.isPending || !active;

  return (
    <section
      className={`${providerProfileId ? '' : 'admin-review '}ar-stack`}
      dir={dir}
      lang={lang}
      aria-label={copy.queueTitle}
      data-testid={providerProfileId ? 'review-work-area-requests' : 'admin-work-area-requests'}
    >
      <header className="ar-subheader">
        {providerProfileId ? (
          <Link className="ar-button" to="/admin/work-area-changes">
            {copy.allRequests}
          </Link>
        ) : (
          <h2 className="ar-title">{copy.queueTitle}</h2>
        )}
        <button
          type="button"
          className="ar-button"
          disabled={busy}
          onClick={() => void query.refetch()}
        >
          {copy.refresh}
        </button>
      </header>
      {providerProfileId && <h3 className="ar-subheading">{copy.queueTitle}</h3>}
      <p className="ar-muted">{copy.queueHint}</p>
      {providerProfileId ? <p className="ar-muted">{copy.providerQueueHint}</p> : null}
      <label className="ar-stack">
        <span>{copy.status}</span>
        <select
          className="ar-input"
          value={status}
          disabled={busy}
          onChange={(event) => {
            const next = statuses.find((value) => value === event.target.value);
            if (next) {
              if (providerProfileId) {
                setLocalStatus(next);
                localPages.reset();
              } else {
                directory.filter({ status: next });
              }
              setNotice('');
              mutation.reset();
            }
          }}
        >
          {statuses.map((value) => (
            <option key={value} value={value}>
              {WORK_AREA_STATUS[value][lang]}
            </option>
          ))}
        </select>
      </label>
      {notice ? (
        <p role="status" className="ar-banner ar-banner-success">
          {notice}
        </p>
      ) : null}
      {query.isPending ? <p role="status">{copy.loading}</p> : null}
      {query.isError || unexpectedProvider ? (
        <p role="alert" className="ar-banner ar-banner-danger">
          {unexpectedProvider
            ? copy.queueFailed
            : workAreaError(query.error, lang, copy.queueFailed)}
        </p>
      ) : null}
      {mutation.isError ? (
        <p role="alert" className="ar-banner ar-banner-danger">
          {workAreaError(mutation.error, lang, copy.decisionFailed)}
        </p>
      ) : null}
      {data && data.items.length === 0 ? <p role="status">{copy.queueEmpty}</p> : null}
      {data?.items.map((request) => (
        <WorkAreaReviewCard
          key={request.id}
          request={request}
          lang={lang}
          disabled={busy}
          embedded={!!providerProfileId}
          canDecide={data.canDecide === true}
          onDecide={(action, reason) => {
            if (
              busy ||
              !data.canDecide ||
              !request.availableActions?.includes(action === 'approve' ? 'APPROVE' : 'REJECT')
            )
              return;
            setNotice('');
            mutation.mutate({ id: request.id, action, reason });
          }}
        />
      ))}
      <nav
        className="ar-subheader"
        aria-label={lang === 'ar' ? 'صفحات طلبات منطقة العمل' : 'Work area request pages'}
      >
        <button
          className="ar-button"
          type="button"
          disabled={busy || !pages.hasPrevious}
          onClick={pages.previousPage}
        >
          {copy.previousPage}
        </button>
        <button
          className="ar-button"
          type="button"
          disabled={busy || !data?.nextCursor}
          onClick={() => {
            if (data?.nextCursor) pages.nextPage(data.nextCursor);
          }}
        >
          {copy.nextPage}
        </button>
      </nav>
    </section>
  );
}

function WorkAreaReviewCard({
  request,
  lang,
  disabled,
  embedded,
  canDecide,
  onDecide,
}: {
  request: ProviderWorkAreaChange;
  lang: WorkAreaLanguage;
  disabled: boolean;
  embedded: boolean;
  canDecide: boolean;
  onDecide: (action: 'approve' | 'reject', reason: string) => void;
}) {
  const copy = WORK_AREA_COPY[lang];
  const id = useId();
  const location = useLocation();
  const [reason, setReason] = useState('');
  const actions = canDecide && request.status === 'PENDING' ? (request.availableActions ?? []) : [];
  return (
    <article
      className="ar-card ar-stack"
      aria-label={`${request.providerDisplayName} — ${workAreaName(request.requested, lang)}`}
    >
      <header className="ar-subheader">
        <h3>{request.providerDisplayName}</h3>
        <span>{WORK_AREA_STATUS[request.status][lang]}</span>
      </header>
      {!embedded && (
        <Link
          className="ar-button"
          state={location.state}
          to={`/admin/providers/${encodeURIComponent(request.providerProfileId)}?reviewTab=WORK_AREA&returnTo=${encodeURIComponent('/admin/work-area-changes' + location.search)}`}
        >
          {copy.openProvider}
        </Link>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <AreaSummary title={copy.current} area={request.previous} lang={lang} />
        <AreaSummary title={copy.requested} area={request.requested} lang={lang} />
      </div>
      <p>
        {copy.requestReason}: {request.reason}
      </p>
      <p className="ar-muted">{copy.timezoneHint}</p>
      {request.decisionReason ? (
        <p>
          {copy.decisionReason}: {request.decisionReason}
        </p>
      ) : null}
      {actions.length ? (
        <div className="ar-stack">
          <label htmlFor={`${id}-reason`}>{copy.decisionLabel}</label>
          <textarea
            id={`${id}-reason`}
            className="ar-input"
            rows={3}
            minLength={3}
            maxLength={500}
            value={reason}
            disabled={disabled}
            onChange={(event) => setReason(event.target.value)}
            aria-describedby={`${id}-reason-hint`}
          />
          <p id={`${id}-reason-hint`} className="ar-muted">
            {copy.decisionRequired}
          </p>
          <div className="ar-subheader">
            {actions.includes('APPROVE') && (
              <button
                type="button"
                className="ar-button ar-button-primary"
                disabled={disabled || reason.trim().length < 3}
                onClick={() => {
                  if (!disabled && reason.trim().length >= 3) onDecide('approve', reason.trim());
                }}
              >
                {copy.approve}
              </button>
            )}
            {actions.includes('REJECT') && (
              <button
                type="button"
                className="ar-button ar-button-danger"
                disabled={disabled || reason.trim().length < 3}
                onClick={() => {
                  if (!disabled && reason.trim().length >= 3) onDecide('reject', reason.trim());
                }}
              >
                {copy.reject}
              </button>
            )}
          </div>
        </div>
      ) : request.status === 'PENDING' ? (
        <p className="ar-muted">{copy.noDecision}</p>
      ) : null}
    </article>
  );
}

function AreaSummary({
  title,
  area,
  lang,
}: {
  title: string;
  area: ProviderWorkArea;
  lang: WorkAreaLanguage;
}) {
  const copy = WORK_AREA_COPY[lang];
  return (
    <section aria-label={title} className="ar-stack">
      <h3>{title}</h3>
      <strong>
        <bdi>{workAreaName(area, lang)}</bdi>
      </strong>
      <p>
        {copy.radius}:{' '}
        <bdi>
          {area.radiusKm ?? '—'} {copy.distanceUnit}
        </bdi>
      </p>
      <p>
        {copy.timezone}: <bdi>{area.timezone ?? '—'}</bdi>
      </p>
      {typeof area.lat === 'number' && typeof area.lng === 'number' ? (
        <div>
          <p>
            {copy.mapTitle}:{' '}
            <bdi dir="ltr">
              {area.lat.toFixed(5)}, {area.lng.toFixed(5)}
            </bdi>
          </p>
          <AdminMapPreview lang={lang} title={title} lat={area.lat} lng={area.lng} />
        </div>
      ) : null}
    </section>
  );
}
