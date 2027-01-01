import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { PublicCodePipe } from './public-code.pipe';

describe('PublicCodePipe', () => {
  const findUnique = jest.fn<Promise<{ id: string } | null>, [unknown]>();
  let pipe: PublicCodePipe;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        PublicCodePipe,
        { provide: PrismaService, useValue: { client: { serviceRequest: { findUnique } } } },
      ],
    }).compile();
    pipe = moduleRef.get(PublicCodePipe);
  });
  beforeEach(() => {
    findUnique.mockReset();
  });
  it('resolves a pasted label to just its key for existing scoped handlers', async () => {
    findUnique.mockResolvedValueOnce({ id: 'private' });
    const key = await pipe.transform('r27- 8k4m2p', { type: 'param', data: 'requestId' });
    expect(key).toBe('private');
    expect(findUnique).toHaveBeenCalledWith({
      where: { publicCode: 'R278K4M2P' },
      select: { id: true },
    });
  });
  it('preserves a missing key for the normal scoped not-found path', async () => {
    findUnique.mockResolvedValueOnce(null);
    await expect(pipe.transform('R278K4M2P', { type: 'param', data: 'requestId' })).resolves.toBe(
      'R278K4M2P',
    );
  });
  it.each([
    ['param', 'requestId', 'legacy-key'],
    ['param', 'requestId', 'U278K4M2P'],
    ['param', 'id', 'R278K4M2P'],
    ['query', 'requestId', 'R278K4M2P'],
    ['body', 'requestId', 'R278K4M2P'],
  ] as const)('leaves %s %s %s untouched', async (type, data, key) => {
    await expect(pipe.transform(key, { type, data })).resolves.toBe(key);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
