import { Controller, Get, Post, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { EventEmitter } from 'node:events';
import type { AdminAuditService } from '../admin-audit.service';
import { StaffRequestInterceptor } from './staff-request.interceptor';

@Controller('admin/support/tickets')
class Tickets {
  @Get(':ticketId') detail() {}
  @Post(':ticketId/messages') reply() {}
  @Post('availability') heartbeat() {}
}

@Controller('admin/annual-plans/payments')
class Payments {
  @Get('count') count() {}
}

@Controller('verification/documents')
class Documents {
  @Get(':documentId/content') read() {}
}

const first = 'c123456789012345678901234';
const second = 'c123456789012345678901235';

function harness(requestId?: string) {
  const response = Object.assign(new EventEmitter(), { statusCode: 200 });
  const record = jest.fn().mockResolvedValue(undefined);
  const interceptor = new StaffRequestInterceptor(new Reflector(), {
    record,
  } as unknown as AdminAuditService);
  const handle = jest.fn(() => of(null));
  function run(
    action: keyof Tickets | 'read' | 'count',
    id = first,
    sessionId = 's',
    roles = ['admin'],
    intent?: string,
    query = { email: 'private' },
  ) {
    const req = {
      id: requestId,
      user: { id: 'actor', sessionId, roles },
      params: { ticketId: id, documentId: id },
      query,
      headers: { authorization: 'private', 'x-evidence-intent': intent },
      body: { message: 'private', actor: 'spoofed' },
      url: 'untrusted',
    };
    return interceptor.intercept(
      {
        getType: () => 'http',
        switchToHttp: () => ({ getRequest: () => req, getResponse: () => response }),
        getClass: () => (action === 'read' ? Documents : action === 'count' ? Payments : Tickets),
        getHandler: () =>
          action === 'read'
            ? Documents.prototype.read
            : action === 'count'
              ? Payments.prototype.count
              : Tickets.prototype[action],
      } as unknown as ExecutionContext,
      { handle },
    );
  }
  return { record, run, handle, response };
}

describe('StaffRequestInterceptor', () => {
  it('links action responses to attempts without gathering request or response content', async () => {
    const { run, record, response } = harness('req-7');
    await run('reply');
    expect(record.mock.calls[0][0].metadata).not.toHaveProperty('httpStatus');
    response.statusCode = 409;
    response.emit('finish');
    expect(record.mock.calls[1][0]).toMatchObject({
      requestId: 'req-7',
      metadata: { method: 'POST', httpStatus: 409 },
    });
    expect(JSON.stringify(record.mock.calls)).not.toContain('private');
  });

  it('groups the payment badge only within the same authenticated session', async () => {
    const { run, record, handle } = harness();
    await run('count');
    await run('count');
    await run('count', first, 'other');
    expect(handle).toHaveBeenCalledTimes(3);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[0][0].metadata.route).toBe('admin/annual-plans/payments/count');
  });

  it('coalesces periodic reads only for the same session and target, with no content copied', async () => {
    const { run, record, handle } = harness();
    await run('detail');
    await run('detail');
    await run('detail', second);
    await run('detail', first, 'other');
    expect(handle).toHaveBeenCalledTimes(4);
    expect(record).toHaveBeenCalledTimes(3);
    expect(record.mock.calls[0][0]).toEqual({
      adminUserId: 'actor',
      type: 'STAFF_REQUEST',
      metadata: { method: 'GET', route: 'admin/support/tickets/:ticketId', targets: [first] },
    });
  });

  it('distinguishes filters in memory without storing search terms and expires repeat reads', async () => {
    const { run, record, handle } = harness();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      await run('detail');
      await run('detail', first, 's', ['admin'], undefined, { email: 'another-private' });
      await run('detail');
      clock.mockReturnValue(1_000 + 5 * 60_000);
      await run('detail');
      expect(handle).toHaveBeenCalledTimes(4);
      expect(record).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(record.mock.calls)).not.toContain('private');
    } finally {
      clock.mockRestore();
    }
  });

  it('never coalesces writes or restricted staff document reads, and excludes owner reads and heartbeats', async () => {
    const { run, record } = harness();
    await run('reply');
    await run('reply');
    await run('read');
    await run('read');
    await run('read', first, 'owner', ['provider']);
    await run('heartbeat');
    expect(record).toHaveBeenCalledTimes(4);
    expect(record.mock.calls[0][0].metadata.method).toBe('POST');
    expect(record.mock.calls[3][0].metadata.route).toBe(
      'verification/documents/:documentId/content',
    );
  });

  it('records only known document intents, without trusting arbitrary client labels', async () => {
    const { run, record } = harness();
    for (const intent of ['preview', 'download', 'untrusted']) {
      await run('read', first, 'session', ['admin'], intent);
    }
    await run('reply', first, 'session', ['admin'], 'preview');
    expect(record.mock.calls.map(([event]) => event.metadata.intent)).toEqual([
      'preview',
      'download',
      undefined,
      undefined,
    ]);
    expect(JSON.stringify(record.mock.calls)).not.toContain('untrusted');
  });

  it('does not dispatch or suppress a retry when the initial write fails', async () => {
    const { run, record, handle } = harness();
    record.mockRejectedValueOnce(new Error('sensitive database failure'));
    await expect(run('detail')).rejects.toMatchObject({ status: 503 });
    expect(handle).not.toHaveBeenCalled();
    await run('detail');
    await run('reply', 'private@example.test');
    expect(record).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(record.mock.calls)).not.toContain('private');
  });
});
