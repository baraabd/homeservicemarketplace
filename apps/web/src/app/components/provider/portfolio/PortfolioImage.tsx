import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { api } from '../../../../lib/api';
import { resolveMediaUrl } from '../../../../lib/media-url';
import { useLang } from '../../../i18n/LanguageContext';

/** Uses the existing cookie/refresh API client; private images never become durable URLs. */
export function PortfolioImage({
  src,
  alt,
  available,
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & { available?: boolean }) {
  const { lang } = useLang();
  const protectedResource =
    typeof src === 'string' && /^\/v1\/me\/provider\/portfolio\/[^/]+\/media$/.test(src);
  const [image, setImage] = useState<{ resource: string; url: string } | null>(null);
  const [failedResource, setFailedResource] = useState<string | null>(null);
  useEffect(() => {
    if (!protectedResource || !src || available === false) return;
    const abort = new AbortController();
    let objectUrl: string | undefined;
    void api
      .get<Blob>(src, { responseType: 'blob', signal: abort.signal, timeout: 30_000 })
      .then(({ data }) => {
        if (abort.signal.aborted) return;
        if (
          !['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'].includes(
            data.type.split(';')[0].trim().toLowerCase(),
          ) ||
          data.size === 0 ||
          data.size > 20 * 1024 * 1024
        )
          throw new Error('Unsupported portfolio image response');
        objectUrl = URL.createObjectURL(data);
        setFailedResource(null);
        setImage({ resource: src, url: objectUrl });
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailedResource(src);
      });
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [protectedResource, src, available]);
  const failed = available === false || failedResource === src;
  const url = failed
    ? undefined
    : protectedResource
      ? image?.resource === src
        ? image.url
        : undefined
      : (resolveMediaUrl(typeof src === 'string' ? src : null) ?? undefined);
  if (!url)
    return (
      <span
        role="img"
        aria-label={alt || undefined}
        className={`${props.className ?? ''} inline-flex items-center justify-center bg-muted p-2 text-center text-xs text-muted-foreground`}
      >
        {failed
          ? lang === 'ar'
            ? 'الصورة غير متاحة'
            : 'Image unavailable'
          : lang === 'ar'
            ? 'جارٍ تحميل الصورة'
            : 'Loading image'}
      </span>
    );
  return (
    <img
      {...props}
      src={url}
      alt={alt ?? ''}
      onError={(event) => {
        if (typeof src === 'string') setFailedResource(src);
        props.onError?.(event);
      }}
    />
  );
}
