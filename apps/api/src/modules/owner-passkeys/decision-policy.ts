import { type ExecutionContext, RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ROLES_KEY } from '../iam/authorization/decorators/roles.decorator';
import { PrimaryAdminGuard } from '../iam/authorization/guards/primary-admin.guard';

// Exempt only the exact verb and template. A new administrative write requires
// confirmation by default, even if it is added beneath one of these controllers.
const exceptions = new Set([
  // These finish existing WebAuthn ceremonies. Registration options and
  // removals still pass through the owner policy.
  'POST admin/passkeys/register/verify',
  'POST admin/passkeys/verify',
  // Nothing here grants access, publishes a revision or approves a payment.
  'POST admin/activity/access/close',
  'POST admin/notifications/:notificationId/read',
  'POST admin/verification/scan-settings/test',
  'POST admin/annual-plans/payments/:id/analyze',
  'PUT admin/editorial/articles/:slug',
  'POST admin/editorial/articles/:slug/submit',
  'POST admin/support/tickets/availability',
  'POST admin/support/tickets/:ticketId/messages',
  'POST admin/support/tickets/:ticketId/claim',
  'POST admin/support/tickets/:ticketId/release',
  'POST admin/support/tickets/:ticketId/pending',
  'POST admin/support/tickets/:ticketId/resume',
  // The multipart evidence upload is separate from case commands.
  'POST admin/dispute-workspaces/:id/evidence',
  'POST technical/incidents/report',
  'POST technical/incidents/startup',
]);

const privilegedRoute =
  /^(?:admin|technical|money\/(?:review|manual\/review|reconciliation|operations))(?:\/|$)/u;

function privileged(target: object): boolean {
  const roles: string[] = Reflect.getMetadata(ROLES_KEY, target) ?? [];
  const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
  return (
    roles.includes('admin') || roles.includes('technical') || guards.includes(PrimaryAdminGuard)
  );
}

function templates(target: object): string[] {
  const paths: string | string[] = Reflect.getMetadata(PATH_METADATA, target) ?? '/';
  return Array.isArray(paths) ? paths : [paths];
}

/**
 * Classify the Nest handler, never the incoming URL, method override, content
 * type or body. Any protected alias protects the entire handler. The label is
 * safe to display. The proof must separately bind the actual request data.
 */
export function sensitiveOwnerAction(context: ExecutionContext): string | null {
  if (context.getType() !== 'http') return null;
  const handler = context.getHandler();
  const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;

  const controller = context.getClass();
  const restricted = privileged(controller) || privileged(handler);
  for (const base of templates(controller)) {
    for (const path of templates(handler)) {
      const route = [base, path].join('/').split('/').filter(Boolean).join('/');
      const action = `${method} ${route}`;
      if (exceptions.has(action)) continue;
      // Only the final confirmation changes a sign-in destination. Never
      // interrupt login, OTP issuance, session recovery or emergency logout.
      if (
        restricted ||
        privilegedRoute.test(route) ||
        action === 'POST auth/phone/verify' ||
        action === 'POST auth/email/verify'
      ) {
        return `${method} /v1/${route}`;
      }
    }
  }
  return null;
}
