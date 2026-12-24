export const TAB_PATHS: Record<string, string> = {
  home: '/home',
  bookings: '/home/bookings',
  messages: '/home/messages',
  profile: '/home/profile',
};

export const CUSTOMER_ROUTES = {
  requests: '/home/requests',
  request: '/home/requests/:requestId',
  bids: '/home/requests/:requestId/bids/:bidId?',
  booking: '/home/bookings/:bookingId',
} as const;

export function tabFromPath(pathname: string): string {
  if (pathname === TAB_PATHS.bookings || pathname.startsWith(`${TAB_PATHS.bookings}/`))
    return 'bookings';
  if (pathname === TAB_PATHS.messages || pathname.startsWith(`${TAB_PATHS.messages}/`))
    return 'messages';
  if (pathname === TAB_PATHS.profile) return 'profile';
  return 'home';
}
