import type { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import type { PlatformSettingRepository } from '../../../infrastructure/persistence/settings/platform-setting.repository';
import type { TransactionRunner } from '../../../infrastructure/prisma/transaction.runner';
import type { AppConfigService } from '../../../config/app-config.service';
import type { StoragePort } from '../../../infrastructure/storage/storage.port';
import { LIVE_PORTFOLIO_ASSET } from '../../media/portfolio-media.service';
import { ProviderPortfolioService } from './provider-portfolio.service';

function fixture() {
  const rows = ['present', 'missing', 'retired'].map((id, position) => ({
    id,
    position,
    title: id,
    description: null,
    serviceCategoryId: null,
    moderationState: 'APPROVED',
    moderationReason: null,
    createdAt: new Date(),
    mediaAsset: { storageKey: `portfolio-staging/ref/${id}.png`, declaredMimeType: 'image/png' },
  }));
  const client = {
    providerProfile: { findFirst: jest.fn(async () => ({ id: 'profile' })) },
    providerPortfolioItem: {
      findMany: jest
        .fn()
        .mockResolvedValueOnce(rows)
        .mockResolvedValueOnce([{ id: 'present' }, { id: 'missing' }]),
    },
  };
  const storage = {
    readObjectHead: jest.fn(async (key: string) =>
      key.endsWith('/present.png') ? { sizeBytes: 16, head: new Uint8Array([0x89]) } : null,
    ),
  };
  const service = new ProviderPortfolioService(
    { client } as unknown as PrismaService,
    { findByKey: async () => null } as unknown as PlatformSettingRepository,
    {} as TransactionRunner,
    { get: () => 'local' } as unknown as AppConfigService,
    storage as unknown as StoragePort,
  );
  return { client, storage, service };
}

describe('owner portfolio media availability', () => {
  it('keeps unavailable items manageable while marking only live readable images available', async () => {
    const f = fixture();
    const page = await f.service.list('owner');
    expect(page.items.map((item) => [item.id, item.media.available])).toEqual([
      ['present', true],
      ['missing', false],
      ['retired', false],
    ]);
    expect(page.remainingSlots).toBe(page.maxItems - 3);
    expect(f.client.providerPortfolioItem.findMany.mock.calls[0][0].where).toEqual({
      providerProfileId: 'profile',
      deletedAt: null,
    });
    expect(f.client.providerPortfolioItem.findMany.mock.calls[1][0].where.mediaAsset).toEqual(
      LIVE_PORTFOLIO_ASSET,
    );
    expect(f.storage.readObjectHead).not.toHaveBeenCalledWith(
      'portfolio-staging/ref/retired.png',
      expect.anything(),
    );
  });

  it('does not turn a storage outage into a gallery failure or claim unreadable images are available', async () => {
    const f = fixture();
    f.storage.readObjectHead.mockRejectedValue(new Error('private storage endpoint down'));
    const page = await f.service.list('owner');
    expect(page.items).toHaveLength(3);
    expect(page.items.every((item) => item.media.available === false)).toBe(true);
    expect(JSON.stringify(page)).not.toContain('private storage endpoint');
  });
});
