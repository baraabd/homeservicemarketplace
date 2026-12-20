import { watchClientAction } from '../technical/technical-handled';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);

export function createPortfolioPreviewUrl(data: Blob): string {
  if (
    !(data instanceof Blob) ||
    !IMAGE_TYPES.has(data.type.split(';')[0].trim().toLowerCase()) ||
    data.size === 0 ||
    data.size > 20 * 1024 * 1024
  )
    throw new Error('Unsupported image response');
  return URL.createObjectURL(data);
}

// Private object URLs are excluded from the global asset observer. Bind both
// the read and browser decode to the same initiating page and fixed route.
export function watchPortfolioPreview(surface: 'owner' | 'review', signal: AbortSignal) {
  const report = watchClientAction(
    'asset_load',
    surface === 'owner'
      ? '/v1/me/provider/portfolio/:id/media'
      : '/v1/admin/providers/:id/portfolio/:id/media',
  );
  return (error: unknown = new Error('Image decode failed')) => {
    if (!signal.aborted) report(error);
  };
}
