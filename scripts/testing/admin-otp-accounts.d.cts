export const REVIEW_MAILBOXES: readonly string[];
export function hostedAdminJob(
  env: NodeJS.ProcessEnv,
): 'admin-review-real-api' | 'phase5-real-api' | undefined;
export function phase5AdminEmail(file: string): string;
