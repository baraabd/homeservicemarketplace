import { useId, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ProviderWorkArea,
  ProviderWorkAreaChange,
  ProviderWorkAreaChangeStatus,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { adminProvidersQueryKeys } from '../../hooks/admin/useAdminProviders';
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

export function AdminWorkAreaChanges() {
  const { lang, dir } = useLang();
  const copy = WORK_AREA_COPY[lang];
  const client = useQueryClient();
  const [status, setStatus] = useState<ProviderWorkAreaChangeStatus>('PENDING');
  const [pages, setPages] = useState<Array<string | undefined>>([undefined]);
  const [notice, setNotice] = useState('');
  const cursor = pages[pages.length - 1];
  const query = useQuery({
    queryKey: [...queueKey, status, cursor],
    queryFn: ({ signal }) => listProviderWorkAreaChanges(status, cursor, signal),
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
      ]);
    },
    onError: () => void client.invalidateQueries({ queryKey: queueKey }),
  });
  const data = query.isError ? undefined : query.data;
  const busy = query.isFetching || mutation.isPending;

  return (
    <section className="admin-review ar-stack" dir={dir} lang={lang} aria-label={copy.queueTitle}>
      <header className="ar-subheader">
        <Link className="ar-button" to="/admin/providers">
          {copy.backToProviders}
        </Link>
        <button
          type="button"
          className="ar-button"
          disabled={busy}
          onClick={() => void query.refetch()}
        >
          {copy.refresh}
        </button>
      </header>
      <h1 className="ar-title">{copy.queueTitle}</h1>
      <p className="ar-muted">{copy.queueHint}</p>
      <label className="ar-stack">
        <span>{copy.status}</span>
        <select
          className="ar-input"
          value={status}
          disabled={mutation.isPending}
          onChange={(event) => {
            const next = statuses.find((value) => value === event.target.value);
            if (next) {
              setStatus(next);
              setPages([undefined]);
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
      {query.isError ? (
        <p role="alert" className="ar-banner ar-banner-danger">
          {workAreaError(query.error, lang, copy.queueFailed)}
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
          canDecide={data.canDecide === true}
          onDecide={(action, reason) => {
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
          disabled={busy || pages.length <= 1}
          onClick={() => setPages((current) => current.slice(0, -1))}
        >
          {copy.previousPage}
        </button>
        <button
          className="ar-button"
          type="button"
          disabled={busy || !data?.nextCursor}
          onClick={() => {
            if (data?.nextCursor) setPages((current) => [...current, data.nextCursor!]);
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
  canDecide,
  onDecide,
}: {
  request: ProviderWorkAreaChange;
  lang: WorkAreaLanguage;
  disabled: boolean;
  canDecide: boolean;
  onDecide: (action: 'approve' | 'reject', reason: string) => void;
}) {
  const copy = WORK_AREA_COPY[lang];
  const id = useId();
  const [reason, setReason] = useState('');
  return (
    <article
      className="ar-card ar-stack"
      aria-label={`${request.providerDisplayName} — ${workAreaName(request.requested, lang)}`}
    >
      <header className="ar-subheader">
        <h2>{request.providerDisplayName}</h2>
        <span>{WORK_AREA_STATUS[request.status][lang]}</span>
      </header>
      <Link
        className="ar-button"
        to={`/admin/providers/${encodeURIComponent(request.providerProfileId)}?returnTo=${encodeURIComponent('/admin/work-area-changes')}`}
      >
        {copy.openProvider}
      </Link>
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
      {request.status === 'PENDING' && canDecide ? (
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
            <button
              type="button"
              className="ar-button ar-button-primary"
              disabled={disabled || reason.trim().length < 3}
              onClick={() => onDecide('approve', reason.trim())}
            >
              {copy.approve}
            </button>
            <button
              type="button"
              className="ar-button ar-button-danger"
              disabled={disabled || reason.trim().length < 3}
              onClick={() => onDecide('reject', reason.trim())}
            >
              {copy.reject}
            </button>
          </div>
        </div>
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
      {area.lat !== null && area.lng !== null ? (
        <p>
          {copy.mapTitle}:{' '}
          <bdi>
            {area.lat.toFixed(5)}, {area.lng.toFixed(5)}
          </bdi>
        </p>
      ) : null}
    </section>
  );
}
