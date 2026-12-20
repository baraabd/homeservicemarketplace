import { ValidationPipe } from '@nestjs/common';
import { ListAvailableRequestsQueryDto } from './list-available-requests.query';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const read = (input: Record<string, unknown>) =>
  pipe.transform(input, { type: 'query', metatype: ListAvailableRequestsQueryDto });

describe('provider scoped map read', () => {
  it('accepts a bounded set of request IDs with the existing scan filters', async () => {
    const ids = Array.from({ length: 32 }, (_, i) => 'request_' + i + '-a').join(',');
    await expect(read({ ids, limit: '32', category: 'plumbing' })).resolves.toMatchObject({
      ids,
      limit: 32,
      category: 'plumbing',
    });
  });
  it.each([
    { ids: '' },
    { ids: 'a,' },
    { ids: 'a,,b' },
    { ids: 'x'.repeat(65) },
    { ids: 'a b' },
    { ids: ['a', 'b'] },
    { ids: Array(33).fill('a').join(',') },
    { ids: 'a', providerId: 'other' },
  ])('rejects invalid or unscoped query %j', async (input) => {
    await expect(read(input)).rejects.toMatchObject({ status: 400 });
  });
});
