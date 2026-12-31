import { publicationTracker } from './publication-throttle';

describe('Anonymous publication quotas', () => {
  const ip = '192.0.2.7';
  const params = { slug: 'paint' };
  it('distinguishes content without trusting forwarded identities, query strings or cookies', () => {
    const first = publicationTracker({ ip, params });
    expect(
      publicationTracker({
        ip: '::ffff:' + ip,
        params,
        query: { utm_source: 'x' },
        headers: { 'x-forwarded-for': '192.0.2.9', cookie: 'session=test' },
      }),
    ).toBe(first);
    expect(publicationTracker({ socket: { remoteAddress: ip }, params })).toBe(first);
    expect(publicationTracker({ ip: '192.0.2.8', params })).not.toBe(first);
    expect(publicationTracker({ ip, params: { slug: 'cleaning' } })).not.toBe(first);
  });
  it('bounds extra keys per proxy and handler for arbitrary document requests', () => {
    for (const key of ['slug', 'handle']) {
      const keys = new Set(
        Array.from({ length: 500 }, (_, n) =>
          publicationTracker({ ip, params: { [key]: 'doc-' + n } }),
        ),
      );
      expect(keys.size).toBe(16);
    }
    expect(publicationTracker({ ip, params: { slug: 'a'.repeat(1000) } })).toBe(
      publicationTracker({ ip }),
    );
  });
});
