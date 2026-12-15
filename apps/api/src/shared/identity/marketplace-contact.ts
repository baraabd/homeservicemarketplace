import { containsExternalContact } from '@homeservicemarketplace/contracts';
import { AppError } from '../errors/app-error';

function hasContent(value: string): boolean {
  return /[^\s\p{Cf}\p{M}ـ]/u.test(value);
}

/** Omit a whole unsafe field rather than showing fragments of a private contact. */
export function publicMarketplaceText(value: string | null | undefined): string | null {
  if (!value || !hasContent(value) || containsExternalContact(value)) return null;
  return value.trim();
}

/** A blank or rejected message must never unlock a provider's reply. */
export function assertInAppMessage(body: string): void {
  if (!hasContent(body)) {
    throw new AppError('VALIDATION_ERROR', 'Enter a message.', 400);
  }
  if (containsExternalContact(body)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Keep the conversation in the app. Remove contact details and external links.',
      400,
      { reason: 'EXTERNAL_CONTACT' },
    );
  }
}

/** The request preview and chat header use the same abbreviated customer identity. */
export function publicCustomerIdentity(
  user?: { firstName: string | null; lastName: string | null } | null,
) {
  const first = publicMarketplaceText(user?.firstName) ?? '';
  const last = publicMarketplaceText(user?.lastName) ?? '';
  const lastInitial = last.length > 0 ? `${last[0].toUpperCase()}.` : '';
  return {
    displayName: [first, lastInitial].filter(Boolean).join(' ') || 'Customer',
    initials: `${first[0] ?? 'C'}${last[0] ?? ''}`.toUpperCase().slice(0, 2),
    avatarUrl: null,
  };
}
