import type { Prisma } from '@homeservicemarketplace/database';
import type { PrismaService } from '../../prisma/prisma.service';
import { AuditEventRepository } from './audit-event.repository';

describe('AuditEventRepository.list', () => {
  it('projects text labels in a single page query while preserving typed filters', async () => {
    const client = { $queryRaw: jest.fn().mockResolvedValue([]) };
    const events = new AuditEventRepository({ client } as unknown as PrismaService);
    await events.list({ type: 'STAFF_REQUEST', types: ['STAFF_REQUEST'], take: 51 });

    expect(client.$queryRaw).toHaveBeenCalledTimes(1);
    const query = client.$queryRaw.mock.calls[0][0] as Prisma.Sql;
    expect(query.text).toContain('a."type"::text AS "type"');
    expect(query.text).toContain('a."type" = $1::"AuditEventType"');
    expect(query.text).toContain('a."type" IN ($2::"AuditEventType")');
    expect(query.values).toEqual(['STAFF_REQUEST', 'STAFF_REQUEST', 51]);
  });
});
