export const supportQueryKeys = {
  mine: ['seeker', 'support'] as const,
  admin: ['admin', 'support'] as const,
  root: (admin: boolean) => (admin ? supportQueryKeys.admin : supportQueryKeys.mine),
  list: (admin: boolean, status?: string) =>
    [...supportQueryKeys.root(admin), 'list', status ?? 'all'] as const,
  detail: (admin: boolean, ticketId: string | null) =>
    [...supportQueryKeys.root(admin), 'detail', ticketId] as const,
  stats: ['admin', 'support', 'summary'] as const,
};
