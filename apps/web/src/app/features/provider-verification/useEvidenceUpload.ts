import { progress as trackStep, registrationError } from '../../../lib/tracking/registration';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type {
  CurrentVerificationCaseResponse,
  ProviderVerificationCase,
  ProviderVerificationRequirement,
} from '@homeservicemarketplace/contracts';
import {
  startVerificationCase,
  uploadEvidence,
} from '../../../lib/provider/provider-verification-api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { currentDocument, identityRequirement } from './useVerificationCase';
import { awaitingAutomaticScan, usableDocument } from './verification-document';
import { VERIFICATION_CASE_QUERY_KEY } from './verification-query';

export const EVIDENCE_PHOTOS = ['image/jpeg', 'image/png'];
export const EVIDENCE_FILES = [...EVIDENCE_PHOTOS, 'application/pdf'];

type Target = 'identity' | ProviderVerificationRequirement;
type Case = ProviderVerificationCase | null;

function needsNewCase(current: Case) {
  return !current || current.state === 'REJECTED' || current.state === 'EXPIRED';
}

export function verificationPolicyUnavailable(error: unknown) {
  if (!isAxiosError(error) || error.response?.status !== 503) return false;
  const refusal = error.response.data?.error;
  return (
    refusal?.code === 'DEPENDENCY_UNAVAILABLE' &&
    ['NO_POLICY_IN_FORCE', 'AMBIGUOUS_POLICY', 'INVALID_POLICY'].includes(refusal.details?.reason)
  );
}

function uploadFailure(error: unknown) {
  if (verificationPolicyUnavailable(error)) return 'policyUnavailable';
  const response = isAxiosError(error) ? error.response : undefined;
  const reason = response?.data?.error?.details?.reason;
  if (response?.status === 413 || reason === 'TOO_LARGE') return 'uploadTooLarge';
  if (
    [
      'DISALLOWED_FORMAT',
      'DECLARED_TYPE_MISMATCH',
      'UNRECOGNISED_FORMAT',
      'INVALID_SIZE',
      'EMPTY_FILE',
    ].includes(reason)
  )
    return 'uploadInvalid';
  if (reason === 'TOO_MANY_DOCUMENTS') return 'uploadLimit';
  if (reason === 'MEDIA_STORAGE_ACCESS_DENIED' || reason === 'MEDIA_STORAGE_MISCONFIGURED')
    return 'uploadStorageBlocked';
  if (response?.status === 503 || reason === 'MEDIA_STORAGE_UNAVAILABLE')
    return 'uploadUnavailable';
  if (reason === 'NOT_REQUIRED' || [401, 403, 404].includes(response?.status ?? 0))
    return 'uploadRestricted';
  return 'uploadFailed';
}

function existingDocument(current: Case, target: Target) {
  return currentDocument(current, target === 'identity' ? identityRequirement(current) : target);
}

function editableSlot(current: Case, target: Target) {
  if (current?.state !== 'DRAFT' && current?.state !== 'ACTION_REQUIRED') return null;
  const slot = target === 'identity' ? identityRequirement(current) : target;
  const document = currentDocument(current, slot);
  return document && awaitingAutomaticScan(document) ? null : slot;
}

export function canPickIdentity(current: Case) {
  return needsNewCase(current) || !!editableSlot(current, 'identity');
}

function retryable(reason?: ReturnType<typeof uploadFailure>) {
  return (
    reason === 'uploadFailed' ||
    reason === 'uploadUnavailable' ||
    reason === 'uploadStorageBlocked' ||
    reason === 'policyUnavailable'
  );
}

interface UploadFailure {
  reason: ReturnType<typeof uploadFailure>;
  target: Target;
  caseId?: string;
  documentId?: string;
}

interface UploadOptions {
  current: Case;
  enabled: boolean;
  /** Onboarding tracks failed and pending work across navigation. */
  track?: (work: Promise<void>) => void;
}

/** One private upload at a time. A retry is tied to this case and the same
 * document slot. Keep bytes out of the draft, query cache and public media. */
export function useEvidenceUpload({ current, enabled, track }: UploadOptions) {
  const client = useQueryClient();
  const active = useRef<AbortController | null>(null);
  const retryFile = useRef<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState<UploadFailure | null>(null);

  useEffect(
    () => () => {
      active.current?.abort();
      retryFile.current = null;
      setFailure(null);
    },
    [enabled],
  );

  async function send(file: File, target: Target, signal: AbortSignal) {
    let source = current;
    let reason: ReturnType<typeof uploadFailure> | undefined;
    try {
      if (target === 'identity' && needsNewCase(source)) {
        source = (await startVerificationCase()).case;
        // A concurrent visit may have already supplied the requested ID.
        const existing = existingDocument(source, target);
        if (existing && (usableDocument(existing) || existing.manualReview)) return;
      }
      const slot = editableSlot(source, target);
      if (signal.aborted || !slot) return;

      await uploadEvidence({
        file,
        kind: slot.kind,
        serviceCategoryId: slot.serviceCategoryId,
        onProgress: (percent) => {
          if (!signal.aborted) setProgress(percent);
        },
        signal,
      });
      if (!signal.aborted) void trackStep('provider', 'documents_uploaded');
    } catch (error) {
      reason = uploadFailure(error);
      if (!signal.aborted)
        registrationError(
          'provider',
          {
            step_name: 'documents_uploaded',
            error_code: 'document_upload_failed',
            error_category: reason,
            field_name: 'document',
          },
          error,
        );
    } finally {
      // A refused checklist is a definitive failure before any bytes or case
      // changes. Save the private file for manual retry without extra reads.
      if (!signal.aborted && reason !== 'policyUnavailable') {
        // Even a lost finalize response can mean a saved document. Read the
        // case before offering another upload or reporting a rejected save.
        await client.invalidateQueries({ queryKey: VERIFICATION_CASE_QUERY_KEY });
        void client.invalidateQueries({ queryKey: providerQueryKeys.capabilities.get() });
      }
    }

    if (!reason || signal.aborted) return;
    const latest =
      client.getQueryData<CurrentVerificationCaseResponse>(VERIFICATION_CASE_QUERY_KEY)?.case ??
      null;
    // Do not carry private bytes into a different case or offer to replace
    // a file the server has already received.
    if (source && source.id !== latest?.id) return;
    const received = existingDocument(latest, target);
    if (
      received &&
      received.id !== existingDocument(source, target)?.id &&
      ['CLEAN', 'PENDING', 'SCAN_FAILED'].includes(received.scanState)
    )
      return;

    if (retryable(reason)) retryFile.current = file;
    setFailure({ reason, target, caseId: latest?.id, documentId: received?.id });
    if (track) throw new Error(reason);
  }

  function pick(file: File, target: Target) {
    if (!enabled || active.current) return;
    retryFile.current = null;
    const types = target === 'identity' ? EVIDENCE_PHOTOS : EVIDENCE_FILES;
    if (!file.size || !types.includes(file.type)) {
      registrationError('provider', {
        step_name: 'documents_uploaded',
        error_code: 'document_upload_failed',
        error_category: 'uploadInvalid',
        field_name: 'document',
      });
      setFailure({
        reason: 'uploadInvalid',
        target,
        caseId: current?.id,
        documentId: existingDocument(current, target)?.id,
      });
      return;
    }

    const controller = new AbortController();
    active.current = controller;
    setFailure(null);
    setProgress(0);
    const work = send(file, target, controller.signal).finally(() => {
      active.current = null;
      setProgress(null);
    });
    track?.(work);
  }

  const applicable =
    enabled &&
    failure &&
    failure.caseId === current?.id &&
    failure.documentId === existingDocument(current, failure.target)?.id
      ? failure
      : null;
  const retry =
    applicable && retryable(applicable.reason)
      ? () => {
          if (retryFile.current) pick(retryFile.current, applicable.target);
        }
      : undefined;

  return { progress, failure: applicable?.reason, pick, retry };
}
