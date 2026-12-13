import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../../../../lib/api';
import { resolveMediaUrl } from '../../../../lib/media-url';
import { useLang } from '../../../i18n/LanguageContext';
import { PORTFOLIO_COPY, type Lang } from './portfolio-copy';

const MISSING_IMAGES_KEY = ['provider', 'portfolio-media-missing'] as const;
const MISSING_IMAGE_TTL_MS = 30_000;
const MAX_MISSING_IMAGES = 64;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);

function rememberMissing(client: QueryClient, resource: string) {
  // Only short-lived failure timestamps enter the existing session cache.
  // clearAuthSession removes them together with other provider queries. No
  // image bytes, object URL, or authenticated response is cached here.
  client.setQueryDefaults(MISSING_IMAGES_KEY, { gcTime: MISSING_IMAGE_TTL_MS });
  const entries = client.getQueryCache().findAll({ queryKey: MISSING_IMAGES_KEY });
  if (entries.length >= MAX_MISSING_IMAGES) {
    entries
      .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)
      .slice(0, entries.length - MAX_MISSING_IMAGES + 1)
      .forEach((query) => client.removeQueries({ queryKey: query.queryKey, exact: true }));
  }
  client.setQueryData([...MISSING_IMAGES_KEY, resource], Date.now() + MISSING_IMAGE_TTL_MS);
}

interface PortfolioImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  /** A missing-object verdict from the portfolio response suppresses automatic reads. */
  available?: boolean;
  /** A gallery-level retry lives outside the reorder button wrapping this image. */
  retryKey?: number;
  itemId?: string;
  onReadError?: (itemId: string) => void;
  onReadSuccess?: (itemId: string) => void;
  locale?: Lang;
  /** Small onboarding tiles retain the full recovery copy as their accessible name. */
  compact?: boolean;
  /** Leave room for an overlaid cover label on placeholders, never on photo bytes. */
  reserveCaption?: boolean;
}

type Preview = {
  resource: string;
  attempt: number;
  available?: boolean;
  url?: string;
  failedStatus?: number;
  failed?: boolean;
};

/** Uses the existing cookie/refresh API client; private images never become durable URLs. */
export function PortfolioImage({
  src,
  alt,
  available,
  retryKey = 0,
  itemId = '',
  onReadError,
  onReadSuccess,
  onLoad,
  locale,
  compact = false,
  reserveCaption = false,
  onError,
  ...props
}: PortfolioImageProps) {
  const client = useQueryClient();
  const { lang } = useLang();
  const copy = PORTFOLIO_COPY[locale ?? lang];
  const protectedResource =
    typeof src === 'string' && /^\/v1\/me\/provider\/portfolio\/[^/]+\/media$/.test(src);
  const [image, setImage] = useState<Preview | null>(null);
  const previousAttempt = useRef(retryKey);
  useEffect(() => {
    if (!protectedResource || !src) return;
    // A gallery can preserve its attempt counter while this tile unmounts
    // between task parts. Only a new click on a mounted tile bypasses a fresh
    // missing verdict; a positive counter is not permanent retry permission.
    const forceRetry = previousAttempt.current !== retryKey;
    previousAttempt.current = retryKey;
    const abort = new AbortController();
    let objectUrl: string | undefined;
    const identity = { resource: src, attempt: retryKey, available };
    const missingKey = [...MISSING_IMAGES_KEY, src];
    const release = () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
    };
    const expire = () => {
      release();
      setImage({ ...identity, failed: true, failedStatus: 401 });
    };
    window.addEventListener('auth:session-expired', expire);
    window.addEventListener('auth:credentials-reset', expire);

    async function readPreview(): Promise<Preview | null> {
      // The listing already checked this object. Only an explicit retry can
      // bypass its missing verdict, retaining recovery after bytes are restored.
      if (available === false && !forceRetry)
        return { ...identity, failed: true, failedStatus: 404 };
      const missingUntil = client.getQueryData<number>(missingKey) ?? 0;
      if (!forceRetry && missingUntil > Date.now())
        return { ...identity, failed: true, failedStatus: 404 };
      client.removeQueries({ queryKey: missingKey, exact: true });
      try {
        const { data } = await api.get<Blob>(identity.resource, {
          responseType: 'blob',
          signal: abort.signal,
          timeout: 30_000,
        });
        if (abort.signal.aborted) return null;
        if (
          !IMAGE_TYPES.has(data.type.split(';')[0].trim().toLowerCase()) ||
          data.size === 0 ||
          data.size > 20 * 1024 * 1024
        )
          throw new Error('Unsupported image response');
        objectUrl = URL.createObjectURL(data);
        return { ...identity, url: objectUrl };
      } catch (error: unknown) {
        if (abort.signal.aborted) return null;
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status === 404) rememberMissing(client, identity.resource);
        return { ...identity, failed: true, failedStatus: status };
      }
    }
    void readPreview().then((preview) => {
      if (!preview || abort.signal.aborted) return;
      setImage(preview);
      if (preview.failed) onReadError?.(itemId);
    });
    return () => {
      window.removeEventListener('auth:session-expired', expire);
      window.removeEventListener('auth:credentials-reset', expire);
      release();
    };
  }, [client, protectedResource, src, available, retryKey, itemId, onReadError]);
  const current =
    image && image.resource === src && image.attempt === retryKey && image.available === available
      ? image
      : available === false
        ? { resource: src ?? '', attempt: retryKey, available, failed: true, failedStatus: 404 }
        : null;
  const url = current?.failed
    ? undefined
    : protectedResource
      ? current?.url
      : (resolveMediaUrl(typeof src === 'string' ? src : null) ?? undefined);
  if (!url) {
    const message = current?.failed
      ? current.failedStatus === 404
        ? copy.imageUnavailable
        : copy.imageLoadFailed
      : copy.imageLoading;
    const visibleMessage = compact
      ? current?.failed
        ? current.failedStatus === 404
          ? copy.imageUnavailableShort
          : copy.imageLoadFailedShort
        : copy.imageLoadingShort
      : message;
    return (
      <span
        role="img"
        aria-label={alt ? `${alt}: ${message}` : message}
        className={`${props.className ?? ''} inline-flex items-center justify-center bg-muted ${reserveCaption ? 'px-2 pt-2 pb-8' : 'p-2'} text-center text-xs text-muted-foreground`}
      >
        {visibleMessage}
      </span>
    );
  }
  return (
    <img
      {...props}
      src={url}
      alt={alt ?? ''}
      onLoad={(event) => {
        onReadSuccess?.(itemId);
        onLoad?.(event);
      }}
      onError={(event) => {
        setImage({ resource: src ?? '', attempt: retryKey, available, failed: true });
        onReadError?.(itemId);
        onError?.(event);
      }}
    />
  );
}
