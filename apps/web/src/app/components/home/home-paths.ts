export const TAB_PATHS: Record<string, string> = {
  home: '/home',
  bookings: '/home/bookings',
  messages: '/home/messages',
  profile: '/home/profile',
};

export function tabFromPath(pathname: string): string {
  if (pathname === TAB_PATHS.bookings) return 'bookings';
  if (pathname === TAB_PATHS.messages || pathname.startsWith(`${TAB_PATHS.messages}/`))
    return 'messages';
  if (pathname === TAB_PATHS.profile) return 'profile';
  return 'home';
}
