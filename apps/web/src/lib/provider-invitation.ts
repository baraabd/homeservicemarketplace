import { normalizeEntityCode, isValidEntityCode } from '@homeservicemarketplace/contracts';
// The unified app already owns /r/provider/* on both platforms. Never copy a
// caller-selected return URL, campaign tags or account details into this flow.
export const invitationPath = '/r/provider/invitation';

export function invitationCode(search: string) {
  const values = new URLSearchParams(search).getAll('ref');
  if (values.length !== 1 || values[0].length > 40) return null;
  const value = normalizeEntityCode(values[0]);
  return isValidEntityCode(value, 'programCode') || /^[0-9A-F]{12}$/u.test(value) ? value : null;
}

export function invitationDestination(path: string, search: string) {
  // A normal campaign with the same slug but no ref keeps its usual resolver.
  if (path !== invitationPath || !new URLSearchParams(search).has('ref')) return null;
  const code = invitationCode(search);
  return code ? '/explore/pro?ref=' + code : '/explore/pro';
}
