/** One reminder per submission cycle, regardless of retries or reviewer. */
export function verificationSubmissionRequestKey(kase: {
  id: string;
  state: string;
  submittedAt: Date | null;
}): string {
  return `verification.submission-request:${kase.id}:${kase.state}:${kase.submittedAt?.toISOString() ?? 'initial'}`;
}
