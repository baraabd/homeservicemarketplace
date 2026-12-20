/** Prisma's explicit per-process connection budget, if the deployment set one. */
export function configuredPoolSize(url?: string): number | undefined {
  if (!url || !URL.canParse(url)) return undefined;
  const size = Number(new URL(url).searchParams.get('connection_limit'));
  return Number.isSafeInteger(size) && size > 0 ? size : undefined;
}

// Cap interactive writes and preserve capacity for authentication, socket
// validation, reads and outbox work when an explicit pool size is available.
export function marketplaceWriteLimit(poolSize: number | undefined): number {
  return poolSize === undefined ? 8 : Math.max(1, Math.min(8, Math.floor((poolSize * 2) / 3)));
}
