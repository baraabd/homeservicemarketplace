import { describe, expect, it } from 'vitest';
import { ownerPortfolioImageUrl } from './portfolio-image-url';

describe('private owner portfolio previews', () => {
  const url = '/v1/me/provider/portfolio/item-1/media';
  const media = { url, contentType: 'image/png' };
  const pending = { id: 'item-1', moderationState: 'PENDING', media } as const;

  it('uses the owner resource for the pending item only', () => {
    expect(ownerPortfolioImageUrl(pending)).toBe(url);
    expect(ownerPortfolioImageUrl({ ...pending, id: 'item-2' })).toBeUndefined();
    expect(ownerPortfolioImageUrl({ ...pending, moderationState: 'REJECTED' })).toBeUndefined();
  });

  it.each(['https://cdn.test/photo.jpg', '/v1/media/files/photo.png', url + '?query=1'])(
    'does not use %s for an unapproved photo',
    (candidate) => {
      const item = { ...pending, media: { ...media, url: candidate } };
      expect(ownerPortfolioImageUrl(item)).toBeUndefined();
      expect(ownerPortfolioImageUrl({ ...item, moderationState: 'APPROVED' })).toBe(candidate);
    },
  );
});
