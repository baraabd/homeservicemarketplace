// The unified app already owns /r/provider/* on both platforms. Never copy a
// caller-selected return URL, campaign tags or account details into this flow.
export const invitationPath = '/r/provider/invitation';

export function invitationCode(search: string) {
  const values = new URLSearchParams(search).getAll('ref');
  return values.length === 1 && /^[0-9a-f]{12}$/iu.test(values[0]) ? values[0].toUpperCase() : null;
}

export function invitationDestination(path: string, search: string) {
  // A normal campaign with the same slug but no ref keeps its usual resolver.
  if (path !== invitationPath || !new URLSearchParams(search).has('ref')) return null;
  const code = invitationCode(search);
  return code ? '/explore/pro?ref=' + code : '/explore/pro';
}
