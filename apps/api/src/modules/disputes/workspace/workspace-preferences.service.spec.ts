import type { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { WorkspacePreferences } from './workspace-preferences.service';

describe('WorkspacePreferences finite response contract', () => {
  const upsert = jest.fn().mockResolvedValue({});
  const findUnique = jest.fn();
  const service = new WorkspacePreferences({
    client: { disputeNotificationPreference: { upsert, findUnique } },
  } as unknown as PrismaService);

  beforeEach(() => jest.clearAllMocks());

  it.each([
    { enabled: true, language: 'en' },
    { enabled: false, language: 'en' },
    { enabled: true, language: 'ar' },
    { enabled: false, language: 'ar' },
  ])('persists and returns only the allowed values: %j', async (input) => {
    const result = await service.save('preference-owner', input);
    expect(result).toEqual(input);
    expect(result).not.toBe(input);
    expect(Object.keys(result).sort()).toEqual(['enabled', 'language']);
    expect(upsert).toHaveBeenCalledWith({
      where: { userId: 'preference-owner' },
      create: { userId: 'preference-owner', ...input },
      update: input,
    });
  });

  it.each([
    '<script>alert(1)</script>',
    null,
    [],
    {},
    { enabled: '<img src=x onerror=alert(1)>', language: 'en' },
    { enabled: 'true', language: 'en' },
    { enabled: 1, language: 'en' },
    { enabled: true, language: '<svg onload=alert(1)>' },
    { enabled: true, language: ['ar'] },
    { enabled: true, language: 'ar', html: '<script>alert(1)</script>' },
    { enabled: true, language: 'ar', userId: 'another-owner' },
    JSON.parse('{"enabled":true,"language":"en","__proto__":{"polluted":true}}'),
  ])('rejects malformed or extra input before persistence: %j', async (input) => {
    await expect(service.save('preference-owner', input)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('does not acknowledge persistence failure', async () => {
    upsert.mockRejectedValueOnce(new Error('unavailable'));
    await expect(
      service.save('preference-owner', { enabled: true, language: 'en' }),
    ).rejects.toThrow('unavailable');
  });

  it('returns the established defaults for a missing preference', async () => {
    findUnique.mockResolvedValueOnce(null);
    await expect(service.read('preference-owner')).resolves.toEqual({
      enabled: true,
      language: 'en',
    });
  });
});
