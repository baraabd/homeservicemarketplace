import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SupportTicketStatus } from '@homeservicemarketplace/contracts';

import {
  invalidateSupportQueries,
  sendSupportMessage,
  setSupportAvailability,
  supportTicketAction,
  type SupportTicketAction,
  useSupportStats,
  useSupportTicket,
  useSupportTickets,
} from '../../../lib/support/support-api';
import { useSupportTyping } from '../../../lib/support/use-support-typing';
import { SupportConversation } from '../../features/support/SupportConversation';
import {
  SupportResolution,
  SupportResolutionHistory,
  SupportTicketInfo,
} from '../../features/support/SupportTicketInfo';
import { supportStatusLabel } from '../../features/support/support-format';

function OperatorTicket({
  id,
  lang,
  onBack,
}: {
  id: string;
  lang: 'en' | 'ar';
  onBack: () => void;
}) {
  const ar = lang === 'ar';
  const queryClient = useQueryClient();
  const detail = useSupportTicket(id, true);
  const ticket = detail.data;
  const canCompose = Boolean(
    ticket?.assignedTo && ticket.status === 'IN_PROGRESS' && ticket.actions.canReply,
  );
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [actionForm, setActionForm] = useState<'close' | 'release' | null>(null);
  const [reason, setReason] = useState('');
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const live = useSupportTyping(id, {
    admin: true,
    enabled: Boolean(ticket && ticket.status !== 'CLOSED'),
  });

  async function reply() {
    const value = body.trim();
    if (!canCompose || !value || inFlight.current) return;
    if (!attempt.current || attempt.current.body !== value)
      attempt.current = { body: value, key: crypto.randomUUID().replace(/-/g, '') };
    inFlight.current = true;
    setBusy(true);
    setError('');
    live.setTyping(false);
    try {
      await sendSupportMessage(id, { body: value, idempotencyKey: attempt.current.key }, true);
      attempt.current = null;
      setBody('');
      await invalidateSupportQueries(queryClient);
    } catch {
      setError(
        ar
          ? 'تعذر إرسال الرد. احتفظنا بنصه لتعيد المحاولة.'
          : 'The reply could not be sent. Your text is preserved so you can try again.',
      );
      void detail.refetch();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function change(action: SupportTicketAction) {
    if (
      !ticket ||
      inFlight.current ||
      ((action === 'close' || action === 'release') && !reason.trim())
    )
      return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    live.setTyping(false);
    try {
      await supportTicketAction(id, action, {
        expectedRevision: ticket.revision,
        ...(action === 'close' ? { resolutionSummary: reason.trim() } : {}),
        ...(action === 'release' ? { reason: reason.trim() } : {}),
      });
      setActionForm(null);
      setReason('');
      if (action === 'close' || action === 'release') {
        setBody('');
        attempt.current = null;
      }
      await invalidateSupportQueries(queryClient);
    } catch {
      setError(
        action === 'escalate'
          ? ar
            ? 'تعذّر إرسال الدعوة. تحقق من أهلية التذكرة وسياسة تفعيل النزاعات.'
            : 'Invitation unavailable. Check ticket eligibility and dispute rollout.'
          : ar
            ? 'تعذر تنفيذ الإجراء. ربما استلم موظف آخر التذكرة أو تغيرت حالتها؛ راجع آخر حالة وأعد المحاولة.'
            : 'The action could not be completed. Another agent may have taken the ticket or changed its state; review the latest status and try again.',
      );
      await invalidateSupportQueries(queryClient);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (detail.isError)
    return (
      <div role="alert" className="space-y-3 p-4">
        <p>
          {ar
            ? 'تعذر تحميل التذكرة أو لم تعد لديك صلاحية عرضها.'
            : 'The ticket could not be loaded or is no longer available to you.'}
        </p>
        <button
          type="button"
          className="min-h-11 rounded-xl border px-4"
          onClick={() => void detail.refetch()}
        >
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </button>
        <button type="button" className="min-h-11 px-4" onClick={onBack}>
          {ar ? 'العودة إلى القائمة' : 'Back to tickets'}
        </button>
      </div>
    );
  if (!ticket)
    return (
      <p role="status" className="p-4">
        {ar ? 'جارٍ التحميل…' : 'Loading…'}
      </p>
    );

  const actionButtons = [
    {
      action: 'claim',
      allowed: ticket.actions.canClaim,
      label: ar ? 'استلام التذكرة' : 'Claim ticket',
    },
    {
      action: 'pending',
      allowed: ticket.actions.canSetPending,
      label: ar ? 'تعليق المعالجة' : 'Mark pending',
    },
    {
      action: 'resume',
      allowed: ticket.actions.canResume,
      label: ar ? 'متابعة المعالجة' : 'Resume work',
    },
    {
      action: 'escalate',
      allowed: ticket.actions.canInviteDispute,
      label: ar ? 'دعوة صاحب التذكرة لفتح نزاع' : 'Invite requester to open a dispute',
    },
    { action: 'reopen', allowed: ticket.actions.canReopen, label: ar ? 'إعادة فتح' : 'Reopen' },
  ] as const;

  return (
    <section
      className="flex h-[70dvh] min-h-[30rem] min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800"
      aria-label={ar ? 'محادثة التذكرة' : 'Ticket conversation'}
    >
      <div className="max-h-[45%] shrink-0 space-y-3 overflow-y-auto pb-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="break-words font-extrabold">{ticket.subject}</h3>
            <p className="break-words text-sm text-slate-500">
              {ticket.requester.firstName} {ticket.requester.lastName}
              {ticket.requester.email && (
                <>
                  {' '}
                  · <bdi>{ticket.requester.email}</bdi>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            className="min-h-11 shrink-0 rounded-xl border px-3 xl:hidden"
            onClick={onBack}
          >
            {ar ? 'القائمة' : 'Tickets'}
          </button>
        </div>
        <SupportTicketInfo ticket={ticket} lang={lang} />
        {ticket.escalation && (
          <p role="status" className="text-sm font-medium">
            {ticket.escalation.status === 'INVITED' ? (
              ar ? (
                'أُرسلت الدعوة. يختار صاحب التذكرة الحجز ويؤكد التصعيد.'
              ) : (
                'Invitation sent. The requester chooses the booking and confirms.'
              )
            ) : ticket.escalation.disputeId ? (
              <a
                className="underline"
                href={`/admin/disputes/${encodeURIComponent(ticket.escalation.disputeId)}`}
              >
                {ar ? 'فتح النزاع المرتبط' : 'Open linked dispute'}
              </a>
            ) : ar ? (
              'تم ربط التذكرة بنزاع.'
            ) : (
              'Ticket linked to a dispute.'
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {actionButtons
            .filter((entry) => entry.allowed)
            .map(({ action, label }) => (
              <button
                key={action}
                type="button"
                disabled={busy}
                onClick={() => void change(action)}
                className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          {ticket.actions.canClose && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setActionForm('close');
                setReason('');
              }}
              className="min-h-11 rounded-xl bg-emerald-700 px-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {ar ? 'تسجيل الحل وإغلاق' : 'Resolve and close'}
            </button>
          )}
          {ticket.actions.canRelease && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setActionForm('release');
                setReason('');
              }}
              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50"
            >
              {ar ? 'إعادة إلى الانتظار' : 'Return to queue'}
            </button>
          )}
        </div>
        {!canCompose && ticket.status !== 'CLOSED' && (
          <p className="text-xs text-slate-500">
            {ticket.actions.canClaim
              ? ar
                ? 'استلم التذكرة لبدء المحادثة مع صاحب الطلب.'
                : 'Claim this ticket to start the conversation with the requester.'
              : ticket.actions.canResume
                ? ar
                  ? 'اضغط «متابعة المعالجة» لمواصلة المحادثة.'
                  : 'Resume work to continue the conversation.'
                : ar
                  ? 'يمكن الرد بعد استلام التذكرة أو متابعة معالجتها، حسب التوفر والصلاحيات الحالية.'
                  : 'Claim or resume this ticket to reply, subject to your availability and current permissions.'}
          </p>
        )}
        {actionForm && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void change(actionForm);
            }}
            className="space-y-2 rounded-xl border border-slate-200 p-3"
          >
            <label className="block text-sm font-semibold">
              {actionForm === 'close'
                ? ar
                  ? 'الحل المقدم لصاحب الطلب'
                  : 'Resolution for the requester'
                : ar
                  ? 'سبب إعادة التذكرة إلى الانتظار'
                  : 'Reason for returning the ticket to the queue'}
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={2}
                maxLength={actionForm === 'release' ? 1000 : 4000}
                required
                className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent p-2 text-base font-normal"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy || !reason.trim()}
                className="min-h-11 rounded-xl bg-amber-500 px-4 font-semibold text-slate-950 disabled:opacity-50"
              >
                {ar ? 'تأكيد' : 'Confirm'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setActionForm(null)}
                className="min-h-11 px-4"
              >
                {ar ? 'إلغاء' : 'Cancel'}
              </button>
            </div>
          </form>
        )}
        {ticket.currentResolution && (
          <SupportResolution resolution={ticket.currentResolution} lang={lang} />
        )}
        <SupportResolutionHistory
          resolutions={ticket.resolutions}
          currentId={ticket.currentResolution?.id}
          lang={lang}
        />
      </div>
      {error && (
        <p role="alert" className="my-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
          {error}
        </p>
      )}
      <SupportConversation
        messages={ticket.messages}
        lang={lang}
        ownRole="SUPPORT"
        body={body}
        onBodyChange={setBody}
        onSend={() => void reply()}
        onTyping={live.setTyping}
        canReply={canCompose}
        busy={busy}
        typing={live.typing}
      />
    </section>
  );
}

const ticketStates = ['OPEN', 'IN_PROGRESS', 'PENDING', 'CLOSED'] as const;

export function SupportSection({
  lang,
  initialSearch = '',
}: {
  lang: 'en' | 'ar';
  initialSearch?: string;
}) {
  const ar = lang === 'ar';
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<SupportTicketStatus | undefined>(() => {
    const value = new URLSearchParams(initialSearch).get('status');
    return ticketStates.find((state) => state === value);
  });
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const value = new URLSearchParams(initialSearch).get('ticket');
    return value && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
  });
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const summaryQuery = useSupportStats();
  const summary = summaryQuery.data;
  const ticketsQuery = useSupportTickets({ admin: true, status });
  const tickets = ticketsQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const heartbeatInFlight = useRef(false);
  const lastHeartbeatAt = useRef(0);

  async function availability(available: boolean) {
    if (heartbeatInFlight.current) return;
    heartbeatInFlight.current = true;
    setAvailabilityBusy(true);
    setAvailabilityError('');
    try {
      await setSupportAvailability(available);
      lastHeartbeatAt.current = Date.now();
      await invalidateSupportQueries(queryClient);
    } catch {
      setAvailabilityError(
        ar ? 'تعذر تحديث توفرك. أعد المحاولة.' : 'Could not update your availability. Try again.',
      );
    } finally {
      heartbeatInFlight.current = false;
      setAvailabilityBusy(false);
    }
  }

  useEffect(() => {
    if (summaryQuery.isError || !summary?.canRespond || !summary.myAvailability.available) return;
    let alive = true;
    const heartbeat = async () => {
      if (
        document.visibilityState !== 'visible' ||
        heartbeatInFlight.current ||
        Date.now() - lastHeartbeatAt.current < 15_000
      )
        return;
      heartbeatInFlight.current = true;
      try {
        await setSupportAvailability(true);
        lastHeartbeatAt.current = Date.now();
        if (alive) await invalidateSupportQueries(queryClient);
      } catch {
        if (alive)
          setAvailabilityError(
            ar
              ? 'تعذر تأكيد توفرك. تحقق من اتصالك وأعد المحاولة.'
              : 'Your availability could not be confirmed. Check your connection and try again.',
          );
      } finally {
        heartbeatInFlight.current = false;
      }
    };
    const visible = () => {
      if (document.visibilityState === 'visible') void heartbeat();
    };
    document.addEventListener('visibilitychange', visible);
    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [
    ar,
    queryClient,
    summary?.canRespond,
    summary?.myAvailability.available,
    summaryQuery.isError,
  ]);

  return (
    <section className="space-y-4" dir={ar ? 'rtl' : 'ltr'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold">{ar ? 'مكتب الدعم' : 'Support desk'}</h2>
        {!summaryQuery.isError && summary?.canRespond && (
          <label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-800">
            <input
              type="checkbox"
              checked={summary.myAvailability.available}
              onChange={(event) => void availability(event.target.checked)}
              disabled={availabilityBusy}
            />
            {ar ? 'متاح لاستلام التذاكر' : 'Available for tickets'}
          </label>
        )}
      </div>
      {availabilityError && (
        <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-700">
          {availabilityError}
        </p>
      )}
      {summaryQuery.isError ? (
        <div role="alert" className="rounded-xl border p-3">
          <p>
            {ar
              ? 'تعذر تحميل إحصاءات الدعم أو لم تعد لديك صلاحية عرضها.'
              : 'Support statistics could not be loaded or are no longer available to you.'}
          </p>
          <button className="min-h-11 font-semibold" onClick={() => void summaryQuery.refetch()}>
            {ar ? 'إعادة المحاولة' : 'Try again'}
          </button>
        </div>
      ) : summary ? (
        <>
          <div
            className="grid grid-cols-2 gap-3 lg:grid-cols-5"
            aria-label={ar ? 'إحصاءات الدعم' : 'Support statistics'}
          >
            {[
              {
                key: 'unclosed',
                label: ar ? 'غير مغلقة' : 'Unclosed',
                count: summary.counts.unclosed,
              },
              { key: 'open', label: ar ? 'في الانتظار' : 'Queued', count: summary.counts.open },
              {
                key: 'inProgress',
                label: ar ? 'قيد المعالجة' : 'In progress',
                count: summary.counts.inProgress,
              },
              { key: 'pending', label: ar ? 'معلقة' : 'Pending', count: summary.counts.pending },
              {
                key: 'resolved',
                label: ar ? 'حُلّت وأُغلقت' : 'Resolved',
                count: summary.counts.resolved,
              },
            ].map(({ key, label, count }) => (
              <div
                key={key}
                className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800"
                data-testid={`support-stat-${key}`}
              >
                <p className="text-xs text-slate-500">{label}</p>
                <p className="text-2xl font-extrabold">{count}</p>
              </div>
            ))}
          </div>
          {summary.canRespond && !summary.myAvailability.available && (
            <p className="text-sm text-slate-500">
              {ar
                ? 'فعّل التوفر عند بدء العمل. يمكنك معالجة محادثة واحدة في الوقت نفسه، وتعليقها عند انتظار رد صاحب الطلب.'
                : 'Turn on availability when you start work. You can handle one active conversation at a time and mark it pending while awaiting the requester.'}
            </p>
          )}
          <details className="rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-800">
            <summary className="min-h-11 cursor-pointer py-3 font-semibold">
              {ar ? 'المتابعة حسب موظف الدعم' : 'Workload by support agent'}
            </summary>
            <div className="overflow-x-auto pb-3">
              <table className="w-full text-start text-sm">
                <caption className="pb-2 text-start text-xs text-slate-500">
                  {ar
                    ? 'عمليات الحل تشمل مرات الإغلاق السابقة للتذكرة عند إعادة فتحها.'
                    : 'Resolutions include earlier closure decisions when a ticket was reopened.'}
                </caption>
                <thead>
                  <tr>
                    {[
                      ar ? 'الموظف' : 'Agent',
                      ar ? 'في الانتظار' : 'Queued',
                      ar ? 'قيد المعالجة' : 'In progress',
                      ar ? 'معلقة' : 'Pending',
                      ar ? 'عمليات الحل' : 'Resolutions',
                    ].map((label) => (
                      <th key={label} scope="col" className="p-2 text-start">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {summary.byAssignee.map((row) => (
                    <tr
                      key={row.user?.id ?? 'unassigned'}
                      data-testid={`support-agent-row-${row.user?.id ?? 'unassigned'}`}
                      className="border-t border-slate-100"
                    >
                      <th scope="row" className="p-2 text-start">
                        {row.user?.displayName || (ar ? 'غير مسندة' : 'Unassigned')}
                      </th>
                      <td className="p-2">{row.open}</td>
                      <td className="p-2">{row.inProgress}</td>
                      <td className="p-2">{row.pending}</td>
                      <td className="p-2">{row.resolved}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      ) : (
        <p role="status">{ar ? 'جارٍ تحميل الإحصاءات…' : 'Loading statistics…'}</p>
      )}
      <div className="grid gap-4 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <div
          className={`rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800 ${selectedId ? 'hidden xl:block' : ''}`}
        >
          <label className="mb-3 block text-sm font-semibold">
            {ar ? 'حالة التذكرة' : 'Ticket status'}
            <select
              value={status ?? 'ALL'}
              onChange={(event) =>
                setStatus(
                  event.target.value === 'ALL'
                    ? undefined
                    : (event.target.value as SupportTicketStatus),
                )
              }
              className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-transparent px-3"
            >
              <option value="ALL">{ar ? 'الكل' : 'All'}</option>
              {ticketStates.map((value) => (
                <option key={value} value={value}>
                  {supportStatusLabel(value, ar)}
                </option>
              ))}
            </select>
          </label>
          <div className="max-h-[60dvh] space-y-2 overflow-y-auto">
            {ticketsQuery.isPending ? (
              <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
            ) : ticketsQuery.isError ? (
              <div role="alert">
                <p>{ar ? 'تعذر تحميل التذاكر.' : 'Could not load tickets.'}</p>
                <button
                  className="min-h-11 font-semibold"
                  onClick={() => void ticketsQuery.refetch()}
                >
                  {ar ? 'إعادة المحاولة' : 'Try again'}
                </button>
              </div>
            ) : tickets.length === 0 ? (
              <p className="text-sm text-slate-500">
                {ar ? 'لا توجد تذاكر مطابقة.' : 'No matching tickets.'}
              </p>
            ) : (
              tickets.map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => setSelectedId(ticket.id)}
                  aria-pressed={selectedId === ticket.id}
                  className={`min-h-11 w-full rounded-xl border p-3 text-start ${selectedId === ticket.id ? 'border-amber-500 bg-amber-50 dark:bg-amber-950' : 'border-slate-200 dark:border-slate-700'}`}
                  data-testid={`admin-support-ticket-${ticket.id}`}
                >
                  <span className="block break-words font-semibold">
                    <bdi>#{ticket.publicCode ?? ticket.ticketNumber}</bdi> · {ticket.subject}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {ticket.requester.firstName} {ticket.requester.lastName} ·{' '}
                    {supportStatusLabel(ticket.status, ar)}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {ticket.assignedTo?.displayName || (ar ? 'غير مسندة' : 'Unassigned')}
                  </span>
                </button>
              ))
            )}
            {ticketsQuery.hasNextPage && (
              <button
                type="button"
                disabled={ticketsQuery.isFetchingNextPage}
                onClick={() => void ticketsQuery.fetchNextPage()}
                className="min-h-11 w-full rounded-xl border px-3"
              >
                {ar ? 'عرض المزيد' : 'Load more'}
              </button>
            )}
          </div>
        </div>
        {selectedId ? (
          <OperatorTicket
            key={selectedId}
            id={selectedId}
            lang={lang}
            onBack={() => setSelectedId(null)}
          />
        ) : (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-500 dark:border-slate-700 dark:bg-slate-800">
            {ar ? 'اختر تذكرة لمتابعتها.' : 'Select a ticket to follow up.'}
          </div>
        )}
      </div>
    </section>
  );
}
