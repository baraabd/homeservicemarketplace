import {
  createPortfolioPreviewUrl,
  watchPortfolioPreview,
} from '../../../../lib/provider/portfolio-preview';
import { useEffect, useState } from 'react';
import type { AdminPortfolioItem } from '@homeservicemarketplace/contracts';
import { api } from '../../../../lib/api';
import { requestStatus } from '../api';

type Preview = {
  providerId: string;
  itemId: string;
  revision: number;
  openId: number;
  url?: string;
  reportDecodeFailure?: () => void;
  failed?: boolean;
  failedStatus?: number;
};

/** Explicit authenticated reads only. Bytes never enter query caches or browser storage. */
export function usePrivatePortfolioImage(
  providerId: string,
  item: AdminPortfolioItem | null,
  openId: number,
) {
  const [state, setState] = useState<Preview | null>(null);
  useEffect(() => {
    if (!item) return;
    const controller = new AbortController();
    const identity = { providerId, itemId: item.id, revision: item.revision, openId };
    let objectUrl: string | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    function release() {
      controller.abort();
      if (expiry) clearTimeout(expiry);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
    }
    function expire() {
      release();
      setState({ ...identity, failed: true });
    }
    function sessionExpired() {
      release();
      setState({ ...identity, failed: true, failedStatus: 401 });
    }
    window.addEventListener('auth:session-expired', sessionExpired);
    const path = `/v1/admin/providers/${encodeURIComponent(providerId)}/portfolio/${encodeURIComponent(item.id)}/media`;
    const report = watchPortfolioPreview('review', controller.signal);
    void api
      .get<Blob>(path, { responseType: 'blob', signal: controller.signal, timeout: 30000 })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        objectUrl = createPortfolioPreviewUrl(data);
        setState({ ...identity, url: objectUrl, reportDecodeFailure: report });
        // Like identity previews, retained bytes expire; reopening requires a new authorized read.
        expiry = setTimeout(expire, 5 * 60 * 1000);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        report(failure);
        setState({ ...identity, failed: true, failedStatus: requestStatus(failure) });
      });
    return () => {
      window.removeEventListener('auth:session-expired', sessionExpired);
      release();
    };
  }, [providerId, item, openId]);
  return item &&
    state?.providerId === providerId &&
    state.itemId === item.id &&
    state.revision === item.revision &&
    state.openId === openId
    ? state
    : null;
}
