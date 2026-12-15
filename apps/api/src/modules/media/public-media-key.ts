import {
  AVATAR_MIME_TYPES,
  extensionForAvatarMime,
} from '../../infrastructure/storage/image-signature';

const avatarExtensions = AVATAR_MIME_TYPES.map(extensionForAvatarMime);

// Only current server-minted avatar/request keys can use this read authority.
// Legacy objects without a durable finalized claim must be reuploaded or
// migrated with verified provenance; a matching prefix alone is not publication.
export const PUBLIC_KEY =
  /^(avatars|requests)\/[a-f0-9]{24}\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.[a-z0-9]+$/;

/**
 * Local and object storage can use different origins. Publish only our own
 * media route for a server-minted avatar, never the supplied host or query.
 */
export function publicAvatarUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, 'https://media.invalid/');
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const key = decodeURIComponent(url.pathname).split('/').slice(-3).join('/');
    return key.startsWith('avatars/') &&
      PUBLIC_KEY.test(key) &&
      avatarExtensions.includes(key.slice(key.lastIndexOf('.') + 1))
      ? '/v1/media/files/' + key
      : null;
  } catch {
    return null;
  }
}
