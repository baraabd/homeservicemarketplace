import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TechnicalIncidentsService } from '../../src/modules/technical-monitor/technical-incidents.service';
import { r24MoneyHttpFixture } from '../support/r24-money-http.fixture';

const run =
  process.env.RUN_DB_INTEGRATION === '1' && process.env.RUN_REDIS_INTEGRATION === '1'
    ? describe
    : describe.skip;

run('Technical incident shutdown in the real AppModule', () => {
  jest.setTimeout(180_000);

  it('commits an admitted 503 report before Prisma disconnects and the owned database is dropped', async () => {
    const fixture = await r24MoneyHttpFixture({ isolateRateLimits: true });
    const incidents = fixture.app.get(TechnicalIncidentsService);
    const prisma = fixture.app.get(PrismaService);
    const order: string[] = [];
    let release!: () => void;
    let complete!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const completed = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const originalRecord = incidents.record.bind(incidents);
    const record = jest.spyOn(incidents, 'record').mockImplementation(async (...args) => {
      await gate;
      try {
        const result = await originalRecord(...args);
        order.push('record committed');
        return result;
      } finally {
        complete();
      }
    });
    const originalDisconnect = prisma.client.$disconnect.bind(prisma.client);
    const disconnect = jest.spyOn(prisma.client, '$disconnect').mockImplementation(async () => {
      order.push('database disconnected');
      await originalDisconnect();
    });
    let closing: Promise<void> | undefined;
    try {
      // The real route intentionally returns 503 when no Stripe account exists.
      // Its global exception observer must not delay that response for telemetry.
      const response = await fixture.session().request('/v1/money/webhooks/stripe', {
        method: 'POST',
        body: { id: 'synthetic-shutdown-event' },
        headers: { 'stripe-signature': 't=1,v1=synthetic-negative-fixture' },
      });
      expect(response.status).toBe(503);
      expect(record).toHaveBeenCalledTimes(1);
      closing = fixture.app.close();
      await new Promise<void>((resolve) => setImmediate(resolve));
      // No sleep, FORCE DROP, or mocked Prisma hook: a held producer exposes the
      // ordering even when the real database would otherwise complete quickly.
      expect(disconnect).not.toHaveBeenCalled();
      release();
      await closing;
      expect(order).toEqual(['record committed', 'database disconnected']);
    } finally {
      release();
      if (record.mock.calls.length) await completed;
      await closing;
      record.mockRestore();
      disconnect.mockRestore();
      await fixture.dispose();
    }
  });
});
