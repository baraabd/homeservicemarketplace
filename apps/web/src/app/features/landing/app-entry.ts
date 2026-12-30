// Only dedicated builds opt in. Never infer the installed app from viewport size.
export function appEntry(surface: unknown) {
  if (surface === 'seeker') return '/explore';
  if (surface === 'provider') return '/explore/pro';
  return null;
}
