import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ProviderVerificationRequirement } from '@homeservicemarketplace/contracts';

import { authRequestScope } from '../../../lib/auth-session-boundary';
import {
  EvidenceUploadError,
  uploadEvidence,
  type EvidenceCheckpoint,
  type EvidenceUploadIssue,
} from '../../../lib/provider/provider-verification-api';
import { VERIFICATION_CASE_QUERY_KEY } from './verification-query';

interface Attempt extends ProviderVerificationRequirement {
  file: File;
  resume?: EvidenceCheckpoint;
}

type Progress = 'preparing' | 'saving' | number;
interface Failure {
  issue: EvidenceUploadIssue;
  caseId: string;
  scope: string;
  retry?: Attempt;
}

/** Keep an interrupted document only in this screen's memory, scoped to the
 * same case and login. Neither the file nor its handle enters the query cache. */
export function useEvidenceUpload(caseId: string | undefined) {
  const qc = useQueryClient();
  const active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  const scope = authRequestScope();
  useEffect(() => () => active.current?.abort(), [caseId, scope]);

  const current = failure && failure.caseId === caseId && failure.scope === scope ? failure : null;

  async function send(attempt: Attempt) {
    if (!caseId || active.current) return;
    // Another tab can end this login between render and a Retry click.
    if (scope !== authRequestScope()) {
      setFailure(null);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setFailure(null);
    setProgress(attempt.resume?.step === 'finalize' ? 'saving' : 'preparing');
    let resume = attempt.resume;
    try {
      await uploadEvidence({
        ...attempt,
        signal: controller.signal,
        onCheckpoint: (checkpoint) => {
          resume = checkpoint;
          setProgress(checkpoint.step === 'content' ? 0 : 'saving');
        },
        onProgress: (percent) => setProgress(percent >= 100 ? 'saving' : percent),
      });
      if (!controller.signal.aborted && scope === authRequestScope()) {
        // Only the active case changed. Its scan state drives further polling.
        await qc.invalidateQueries({ queryKey: VERIFICATION_CASE_QUERY_KEY, exact: true });
      }
    } catch (error) {
      if (controller.signal.aborted || scope !== authRequestScope()) return;
      const issue = error instanceof EvidenceUploadError ? error.issue : 'uploadFailed';
      let retry: Attempt | undefined;
      if (error instanceof EvidenceUploadError && error.retryable) {
        retry = { ...attempt, resume };
      } else if (
        issue === 'uploadDifferentFile' &&
        resume &&
        current?.retry?.resume?.assetId === resume.assetId
      ) {
        // A second picker selection cannot replace a claimed file. Preserve
        // the original retry when we still hold the exact original bytes.
        retry = current.retry;
      }
      setFailure({ issue, caseId, scope, retry });
    } finally {
      active.current = null;
      setProgress(null);
    }
  }

  return { send, progress, failure: current, clearFailure: () => setFailure(null) };
}
