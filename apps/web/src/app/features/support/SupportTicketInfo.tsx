import type {
  SupportResolutionView,
  SupportTicketSummaryView,
} from '@homeservicemarketplace/contracts';
import { formatSupportTime, supportStatusLabel } from './support-format';

export function SupportTicketInfo({
  ticket,
  lang,
}: {
  ticket: SupportTicketSummaryView;
  lang: 'ar' | 'en';
}) {
  const ar = lang === 'ar';
  return (
    <div className="space-y-2 text-sm">
      <p className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="font-semibold" data-testid="support-ticket-number">
          {ar ? 'التذكرة' : 'Ticket'} <bdi>#{ticket.publicCode ?? ticket.ticketNumber}</bdi>
        </span>
        <span data-testid="support-ticket-status">{supportStatusLabel(ticket.status, ar)}</span>
      </p>
      <p className="text-slate-500" data-testid="support-assignee">
        {ar ? 'المتابع: ' : 'Assigned to: '}
        {ticket.assignedTo?.displayName || (ar ? 'لم تُسند بعد' : 'Not assigned yet')}
      </p>
      {ticket.status === 'OPEN' && ticket.queue.position !== null && (
        <div
          className="rounded-xl bg-blue-50 p-3 text-blue-900 dark:bg-blue-950 dark:text-blue-100"
          data-testid="support-queue"
        >
          <p>
            {ar
              ? `الترتيب في الانتظار: ${ticket.queue.position}`
              : `Queue position: ${ticket.queue.position}`}
          </p>
          <p>
            {ticket.queue.estimatedWaitMinutes === null
              ? ar
                ? 'لا يوجد موظف دعم متاح حاليًا لتقدير وقت البدء. يمكنك ترك رسالتك وسنحتفظ بدورك.'
                : 'No support agent is currently available to estimate a start time. You can leave a message and keep your place.'
              : ticket.queue.estimatedWaitMinutes === 0
                ? ar
                  ? 'دورك التالي؛ بانتظار استلام موظف الدعم.'
                  : 'You are next, waiting for an agent to accept the ticket.'
                : ar
                  ? `الانتظار التقديري: حوالي ${ticket.queue.estimatedWaitMinutes} دقيقة.`
                  : `Estimated wait: about ${ticket.queue.estimatedWaitMinutes} minutes.`}
          </p>
          {ticket.queue.estimatedWaitMinutes !== null && (
            <p className="mt-1 text-xs opacity-80">
              {ar
                ? 'هذا تقدير يتغير حسب عدد التذاكر وتوفر الموظفين.'
                : 'This estimate changes with the queue and agent availability.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function SupportResolution({
  resolution,
  lang,
}: {
  resolution: SupportResolutionView;
  lang: 'ar' | 'en';
}) {
  const ar = lang === 'ar';
  return (
    <article
      className="space-y-1 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"
      data-testid={`support-resolution-${resolution.id}`}
    >
      <p className="font-semibold">{ar ? 'الحل المسجل' : 'Recorded resolution'}</p>
      {resolution.summary && (
        <p dir="auto" className="whitespace-pre-wrap break-words">
          {resolution.summary}
        </p>
      )}
      <p className="text-xs opacity-80">
        {ar ? 'أغلقها: ' : 'Resolved by: '}
        {resolution.resolvedBy?.displayName || (ar ? 'موظف دعم سابق' : 'Former support agent')}
        {' · '}
        {formatSupportTime(resolution.resolvedAt, lang)}
      </p>
      {resolution.rating && (
        <div data-testid="support-saved-rating">
          <p>
            {ar
              ? `تقييم صاحب الطلب: ${resolution.rating.score} من 5`
              : `Requester rating: ${resolution.rating.score} out of 5`}
          </p>
          {resolution.rating.comment && (
            <p dir="auto" className="whitespace-pre-wrap break-words">
              {resolution.rating.comment}
            </p>
          )}
        </div>
      )}
    </article>
  );
}

export function SupportResolutionHistory({
  resolutions,
  currentId,
  lang,
}: {
  resolutions: SupportResolutionView[];
  currentId?: string;
  lang: 'ar' | 'en';
}) {
  const history = resolutions.filter((resolution) => resolution.id !== currentId);
  if (!history.length) return null;
  return (
    <details className="text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">
        {lang === 'ar'
          ? `سجل الحلول السابقة (${history.length})`
          : `Previous resolutions (${history.length})`}
      </summary>
      <div className="space-y-2">
        {history.map((resolution) => (
          <SupportResolution key={resolution.id} resolution={resolution} lang={lang} />
        ))}
      </div>
    </details>
  );
}
