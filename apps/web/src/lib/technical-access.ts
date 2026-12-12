/** Dedicated technical sessions stay outside the marketplace; dual administrators keep their roles. */
export function isTechnicalOnlySession(roles: readonly string[] | null | undefined): boolean {
  return Boolean(roles?.includes('technical') && !roles.includes('admin'));
}
