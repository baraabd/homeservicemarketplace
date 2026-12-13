import { useRef, useState } from 'react';
import {
  portfolioErrorCode,
  useCreatePortfolioItem,
} from '../../../hooks/provider/useProviderPortfolio';
import {
  preparePortfolioUpload,
  uploadPortfolioFile,
} from '../../../../lib/provider/provider-portfolio-api';

export type PortfolioProgress = 'preparing' | number | 'saving' | null;
type FailureReporter = (error: unknown, route: string) => void;

/** Shared by the profile gallery and onboarding. The two screens retain their
 * own consent and exit flows. No signed upload URL is persisted for retries. */
export function usePortfolioUpload() {
  const create = useCreatePortfolioItem();
  const [progress, setProgress] = useState<PortfolioProgress>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const uploaded = useRef<{ file: File; storageKey: string } | null>(null);
  const active = useRef<Promise<void> | null>(null);

  function reset() {
    uploaded.current = null;
    setErrorCode(null);
  }

  async function save(file: File, version: string, reportFailure?: FailureReporter) {
    setErrorCode(null);
    let route = '/v1/media/presigned-url';
    try {
      if (uploaded.current?.file !== file) {
        uploaded.current = null;
        setProgress('preparing');
        const prepared = await preparePortfolioUpload(file);
        route = '/v1/media/uploads/:id';
        setProgress(0);
        await uploadPortfolioFile(prepared.uploadUrl, file, setProgress);
        uploaded.current = { file, storageKey: prepared.storageKey };
      }
      route = '/v1/me/provider/portfolio';
      setProgress('saving');
      await create.mutateAsync({
        storageKey: uploaded.current.storageKey,
        contentType: file.type,
        sizeBytes: file.size,
        publicationRightAck: true,
        publicationRightAckVersion: version,
      });
      uploaded.current = null;
    } catch (error) {
      const code = portfolioErrorCode(error) ?? 'UPLOAD_FAILED';
      // A completed PUT is write-once. A lost attach response must retry the
      // same server-issued key, including if the gallery has since reached its limit.
      if (
        [
          'INVALID_IMAGE',
          'UPLOAD_NOT_RESERVED',
          'MEDIA_MIGRATION_REQUIRED',
          'UPLOAD_EXPIRED',
        ].includes(code)
      ) {
        uploaded.current = null;
      }
      setErrorCode(code);
      reportFailure?.(error, route);
      throw error;
    } finally {
      setProgress(null);
    }
  }

  function upload(file: File, version: string, reportFailure?: FailureReporter) {
    if (!active.current) {
      active.current = save(file, version, reportFailure).finally(() => {
        active.current = null;
      });
    }
    return active.current;
  }

  return { progress, errorCode, upload, reset };
}
