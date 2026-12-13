import { useEffect, useRef, useState } from 'react';

import { downloadEvidenceDocument } from './evidence-download';

/** A click triggers one authorized read. An older response must not start a
 * download after the reviewer leaves the case, loses access or signs out. */
export function useEvidenceDownload(viewableIds: readonly string[]) {
  const request = useRef<AbortController | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const authorized = openingId === null || viewableIds.includes(openingId);

  useEffect(() => {
    const cancel = () => request.current?.abort();
    window.addEventListener('auth:session-expired', cancel);
    return () => {
      window.removeEventListener('auth:session-expired', cancel);
      cancel();
    };
  }, []);
  useEffect(() => {
    if (!authorized) request.current?.abort();
  }, [authorized]);

  function open(documentId: string) {
    if (request.current || !viewableIds.includes(documentId)) return;
    const controller = new AbortController();
    request.current = controller;
    setFailedId(null);
    setOpeningId(documentId);
    void downloadEvidenceDocument(documentId, controller.signal)
      .catch(() => {
        if (!controller.signal.aborted) setFailedId(documentId);
      })
      .finally(() => {
        request.current = null;
        setOpeningId(null);
      });
  }
  return { open, openingId, failed: failedId !== null && viewableIds.includes(failedId) };
}
