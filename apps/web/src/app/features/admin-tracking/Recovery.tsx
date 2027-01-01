import { useState, type FormEvent } from 'react';
import {
  TRACKING_CUSTOMER_STEPS,
  TRACKING_PROVIDER_STEPS,
  TRACKING_REASONS,
  type TrackingLeadDetail,
  type TrackingLeadUpdate,
} from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { useReportText } from './tracking-copy';
import { useFilters } from './tracking-filters';
import { updateLead, useReport, useReportUpdate } from './tracking-api';
import { Choice, DataTable, Drawer, Empty, Failure, Result } from './elements';

const steps = [...new Set([...TRACKING_CUSTOMER_STEPS, ...TRACKING_PROVIDER_STEPS])];
const writable = ['in_progress', 'abandoned', 'needs_help'] as const;

export function Recovery({ manage }: { manage: boolean }) {
  const { t, n, label, elapsed } = useReportText();
  const { leads, cursor, change, live } = useFilters();
  const query = useReport('leads', { ...leads, cursor }, live);
  const [selected, setSelected] = useState<string>();
  const title = t('Registration recovery', 'متابعة التسجيلات');
  return (
    <section className="tr-card tr-stack">
      <h3 className="ar-heading">{title}</h3>
      <div className="tr-fields">
        <Choice
          title={t('Status', 'الحالة')}
          options={['stalled', 'error', 'help_requested', ...writable, 'completed']}
          value={leads.status}
          onChange={(status) => change({ status })}
          all={t('All incomplete', 'كل التسجيلات غير المكتملة')}
        />
        <Choice
          title={t('Step', 'الخطوة')}
          options={steps}
          value={leads.step}
          onChange={(step) => change({ step })}
        />
        <Choice
          title={t('Survey answer', 'إجابة الاستبيان')}
          options={TRACKING_REASONS}
          value={leads.reason}
          onChange={(reason) => change({ reason })}
        />
      </div>
      <Result query={query}>
        {({ items, nextCursor }) =>
          !items.length ? (
            <Empty />
          ) : (
            <DataTable
              title={title}
              next={nextCursor}
              columns={[
                t('Contact / ID', 'التواصل / المعرّف'),
                t('Role', 'الدور'),
                t('Current step', 'الخطوة الحالية'),
                t('Inactive for', 'مدة التوقّف'),
                t('Errors', 'الأخطاء'),
                t('Obstacle', 'العائق'),
                t('Status', 'حالة المتابعة'),
              ]}
            >
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <button className="tr-action" onClick={() => setSelected(item.id)}>
                      <bdi dir="ltr">{item.contactMasked || item.publicCode || item.id}</bdi>
                    </button>
                    <small dir="ltr">{item.publicCode ?? item.id}</small>
                  </td>
                  <td>{label(item.role)}</td>
                  <td>
                    {label(item.currentStep)}
                    <small>
                      {t('Last completed', 'آخر خطوة مكتملة')} · {label(item.lastCompletedStep)}
                    </small>
                  </td>
                  <td>
                    {elapsed(
                      Math.max(0, (query.dataUpdatedAt - Date.parse(item.lastActivityAt)) / 1000),
                    )}
                  </td>
                  <td className={item.hasTechnicalError ? 'tr-danger' : ''}>
                    {n(item.errorCount)}
                  </td>
                  <td>{label(item.frictionReason)}</td>
                  <td>
                    <span
                      className={`ar-badge ${item.status === 'needs_help' ? 'ar-badge-danger' : 'ar-badge-info'}`}
                    >
                      {label(item.status)}
                    </span>
                    {item.helpRequested && <small>{label('help_requested')}</small>}
                  </td>
                </tr>
              ))}
            </DataTable>
          )
        }
      </Result>
      {selected && !query.isError && (
        <Drawer
          title={t('Registration journey', 'رحلة التسجيل')}
          close={() => setSelected(undefined)}
        >
          <LeadDetails id={selected} manage={manage} />
        </Drawer>
      )}
    </section>
  );
}

function LeadDetails({ id, manage }: { id: string; manage: boolean }) {
  const { t, label, stamp } = useReportText();
  const query = useReport(`leads/${encodeURIComponent(id)}`);
  return (
    <Result query={query}>
      {(lead) => (
        <>
          <div className="tr-stack tr-card">
            <div className="tr-row tr-between">
              <strong>
                {label(lead.role)} · <bdi dir="ltr">{lead.contactMasked}</bdi>
              </strong>
              <span className="ar-badge">{label(lead.status)}</span>
            </div>
            <dl className="tr-facts">
              <dt>{t('Lead ID', 'معرّف السجل')}</dt>
              <dd>
                <bdi>{lead.publicCode ?? lead.id}</bdi>
              </dd>
              <dt>{t('Last activity (UTC)', 'آخر نشاط (UTC)')}</dt>
              <dd>{stamp(lead.lastActivityAt)}</dd>
              <dt>{t('Last completed step', 'آخر خطوة مكتملة')}</dt>
              <dd>{label(lead.lastCompletedStep)}</dd>
              <dt>{t('Survey answer', 'إجابة الاستبيان')}</dt>
              <dd>{label(lead.frictionReason)}</dd>
              <dt>{t('Latest error', 'آخر خطأ')}</dt>
              <dd className="tr-danger">
                <bdi>{lead.lastErrorSummary ?? '—'}</bdi>
              </dd>
            </dl>
          </div>
          {manage && lead.status !== 'completed' ? (
            <FollowUp lead={lead} />
          ) : (
            <dl className="tr-facts">
              <dt>{t('Assigned to', 'مسؤول المتابعة')}</dt>
              <dd>{lead.assignedAgentId ?? '—'}</dd>
              <dt>{t('Notes', 'الملاحظات')}</dt>
              <dd dir="auto">{lead.adminNotes ?? '—'}</dd>
            </dl>
          )}
          <h3 className="ar-heading">{t('Session timeline (UTC)', 'تسلسل الجلسة (UTC)')}</h3>
          <Timeline lead={lead} />
        </>
      )}
    </Result>
  );
}

function FollowUp({ lead }: { lead: TrackingLeadDetail }) {
  const { t, label } = useReportText();
  const { user } = useAuth();
  const mutation = useReportUpdate(updateLead);
  const [assignee, setAssignee] = useState(lead.assignedAgentId ?? '');
  const [notes, setNotes] = useState(lead.adminNotes ?? '');
  const [status, setStatus] = useState(lead.status);
  const [recover, setRecover] = useState(false);
  const agent = assignee.trim() || null;
  const canRecover = lead.canRecover && status !== 'in_progress';
  const patch: TrackingLeadUpdate = {};
  if (status !== lead.status) patch.status = writable.find((value) => value === status);
  if (notes.trim() !== (lead.adminNotes ?? '')) patch.adminNotes = notes.trim();
  if (agent !== lead.assignedAgentId) patch.assignedAgentId = agent;
  if (canRecover && recover) patch.requestRecovery = true;
  const changed = Object.keys(patch).length > 0;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed) mutation.mutate({ id: lead.id, patch }, { onSuccess: () => setRecover(false) });
  }
  return (
    <form
      className="tr-stack"
      onSubmit={save}
      onChange={() => {
        if (!mutation.isPending) mutation.reset();
      }}
    >
      <fieldset className="tr-stack" disabled={mutation.isPending}>
        <label>
          {t('Follow-up status', 'حالة المتابعة')}
          <select
            name="status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setRecover(false);
            }}
          >
            {writable.map((value) => (
              <option key={value} value={value}>
                {label(value)}
              </option>
            ))}
          </select>
        </label>
        <div className="tr-row">
          <label className="tr-grow">
            {t('Assigned administrator ID', 'معرّف مسؤول المتابعة')}
            <input
              dir="ltr"
              value={assignee}
              autoComplete="off"
              maxLength={128}
              onChange={(e) => setAssignee(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="ar-button"
            onClick={() => {
              setAssignee(user?.id ?? '');
              mutation.reset();
            }}
          >
            {t('Assign to me', 'إسناد لي')}
          </button>
        </div>
        <label>
          {t('Internal notes', 'ملاحظات داخلية')}
          <textarea
            name="notes"
            dir="auto"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={1000}
            rows={3}
            placeholder={t('Leave out personal details', 'لا تُدخل بيانات شخصية')}
          />
        </label>
        {canRecover ? (
          <label className="tr-check">
            <input
              type="checkbox"
              name="recover"
              checked={recover}
              onChange={(event) => setRecover(event.target.checked)}
            />
            {t('Queue a consented reminder on save', 'إدراج تذكير بموافقة المستخدم عند الحفظ')}
          </label>
        ) : (
          <p className="ar-muted">
            {t('No reminder available for this record.', 'التذكير غير متاح لهذا السجل.')}
          </p>
        )}
        <button className="ar-button ar-button-primary" type="submit" disabled={!changed}>
          {t('Save follow-up', 'حفظ المتابعة')}
        </button>
      </fieldset>
      {mutation.isError && <Failure error={mutation.error} />}
      {mutation.isSuccess && (
        <p role="status" className="tr-positive">
          {t('Follow-up saved', 'تم حفظ المتابعة')}
        </p>
      )}
    </form>
  );
}

function Timeline({ lead }: { lead: TrackingLeadDetail }) {
  const [cursor, setCursor] = useState<string>();
  return cursor ? (
    <MoreTimeline id={lead.id} cursor={cursor} move={setCursor} />
  ) : (
    <TimelinePage data={lead.timeline} move={setCursor} />
  );
}

function MoreTimeline({
  id,
  cursor,
  move,
}: {
  id: string;
  cursor: string;
  move: (cursor?: string) => void;
}) {
  const query = useReport(`leads/${encodeURIComponent(id)}`, { cursor });
  return (
    <Result query={query}>
      {(lead) => <TimelinePage data={lead.timeline} move={move} more />}
    </Result>
  );
}

function TimelinePage({
  data,
  move,
  more,
}: {
  data: TrackingLeadDetail['timeline'];
  move: (cursor?: string) => void;
  more?: boolean;
}) {
  const { t, label, stamp } = useReportText();
  return (
    <>
      {!data.items.length && (
        <p>{t('No session events available.', 'لا توجد أحداث متاحة لهذه الجلسة.')}</p>
      )}
      <ol className="tr-timeline">
        {data.items.map((event) => (
          <li key={event.id}>
            <time dateTime={event.occurredAt} className="tr-caption">
              {stamp(event.occurredAt)}
            </time>
            <strong>{label(event.eventName)}</strong>
            {event.pagePath && <bdi>{event.pagePath}</bdi>}
            {event.stepName && event.stepName !== event.eventName && (
              <span>{label(event.stepName)}</span>
            )}
            {Object.keys(event.properties).length > 0 && (
              <pre dir="ltr" className="tr-json">
                {JSON.stringify(event.properties, null, 2)}
              </pre>
            )}
          </li>
        ))}
      </ol>
      <div className="tr-row">
        {more && (
          <button className="ar-button" onClick={() => move()}>
            {t('First page', 'الصفحة الأولى')}
          </button>
        )}
        {data.nextCursor && (
          <button className="ar-button" onClick={() => move(data.nextCursor ?? undefined)}>
            {t('Next events', 'الأحداث التالية')}
          </button>
        )}
      </div>
    </>
  );
}
