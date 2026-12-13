import type { ProviderProfileStatus, User } from '@homeservicemarketplace/database';
import type { CreateProviderProfileInput } from '../../infrastructure/persistence/bids/provider-profile.repository';

// Phase 4 — the status /upgrade stamps onto a freshly created
// ProviderProfile.
//
// History of this line, because both previous values were wrong in different
// directions:
//   ACTIVE          — auto-approved every self-upgraded provider, which made
//                     ProviderActiveGuard a no-op.
//   PENDING_REVIEW  — no longer auto-approves, but puts an EMPTY profile into
//                     the admin review queue the instant someone clicks
//                     "become a provider". Reviewers then look at a row with
//                     no headline, no bio, no service area, and no categories,
//                     and PENDING_REVIEW stops meaning "a complete application
//                     was submitted".
//
// An upgrade is not an application. It grants the provider role and opens a
// DRAFT profile the provider fills in; PENDING_REVIEW is reached only through
// the explicit POST /v1/me/provider/submit-for-review, which enforces the
// completeness policy first. No other call-site touches the column.
const UPGRADE_DEFAULT_STATUS: ProviderProfileStatus = 'DRAFT';

export function providerDraft(user: User): CreateProviderProfileInput {
  return {
    userId: user.id,
    displayName: deriveDisplayName(user),
    initials: deriveInitials(user),
    phoneNumber: user.phoneNumber && user.phoneVerifiedAt ? user.phoneNumber : null,
    phoneVerifiedAt: user.phoneNumber && user.phoneVerifiedAt ? user.phoneVerifiedAt : null,
    status: UPGRADE_DEFAULT_STATUS,
  };
}

// Match the existing seeker / auth derivers so a user who upgrades sees
// the same identity strings the Seeker app shows. Provider can later
// edit the displayName via PATCH.
function deriveDisplayName(user: User): string {
  const first = (user.firstName ?? '').trim();
  const last = (user.lastName ?? '').trim();
  if (first && last) return `${first} ${last}`;
  if (first) return first;
  if (last) return last;
  const local = (user.email ?? '').split('@')[0]?.trim();
  return local && local.length > 0 ? local : '';
}

function deriveInitials(user: User): string {
  const first = (user.firstName ?? '').trim();
  const last = (user.lastName ?? '').trim();
  if (first && last) return (first[0]! + last[0]!).toUpperCase();
  if (first) return first.slice(0, 2).toUpperCase();
  if (last) return last.slice(0, 2).toUpperCase();
  const local = (user.email ?? '').split('@')[0]?.trim() ?? '';
  return local.slice(0, 2).toUpperCase();
}
