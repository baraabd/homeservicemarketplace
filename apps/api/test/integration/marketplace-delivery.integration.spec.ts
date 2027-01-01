import { seedWithTx, type OutboxEvent, type PrismaClient } from '@homeservicemarketplace/database';

import type { AppConfigService } from '../../src/config/app-config.service';
import { WhatsAppAuthAdapter } from '../../src/infrastructure/auth-channel/whatsapp-auth.adapter';
import { DurableMailService } from '../../src/infrastructure/mail/durable-mail.service';
import { EmailDeliveryRepository } from '../../src/infrastructure/mail/email-delivery.repository';
import { InMemoryMailAdapter } from '../../src/infrastructure/mail/in-memory-mail.adapter';
import { MailEnvelopeCipher } from '../../src/infrastructure/mail/mail-envelope.cipher';
import { MailDispatcher } from '../../src/infrastructure/mail/mail.dispatcher';
import { MailMetrics } from '../../src/infrastructure/mail/mail.metrics';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { MetricsService } from '../../src/infrastructure/telemetry/metrics.service';
import { enqueueMarketplaceEvent } from '../../src/modules/notifications/marketplace/events';
import { MarketplaceNotificationHandler } from '../../src/modules/notifications/marketplace/marketplace.handler';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(90_000);

suite('marketplace mail and WhatsApp on PostgreSQL', () => {
  let db: IsolatedDatabase;
  let client: PrismaClient;
  let handler: MarketplaceNotificationHandler;
  let dispatcher: MailDispatcher;
  const smtp = new InMemoryMailAdapter();
  const whatsapp = jest.fn().mockResolvedValue({ provider: 'greenapi', messageId: 'test' });
  const processEvent = (row: OutboxEvent) => client.$transaction((tx) => handler.handle(row, tx));

  beforeAll(async () => {
    db = await createIsolatedDatabase('marketplace_delivery');
    client = db.prisma;
    await client.$transaction((tx) => seedWithTx(tx, 'access-only'), { timeout: 30000 });
    const prisma = { client } as PrismaService;
    const values: Record<string, unknown> = {
      FRONTEND_URL: 'https://app.example.test',
      SMTP_FROM: 'hello@example.test',
      MAIL_DISPATCH_LEASE_MS: 90000,
    };
    const config = { get: (key: string) => values[key] } as AppConfigService;
    const repo = new EmailDeliveryRepository(prisma);
    const metrics = new MailMetrics(new MetricsService());
    const adapter = new WhatsAppAuthAdapter(config);
    adapter.sendNotice = whatsapp;
    const service = new DurableMailService(
      smtp,
      MailEnvelopeCipher.ephemeral(),
      repo,
      prisma,
      config,
      metrics,
      adapter,
    );
    dispatcher = new MailDispatcher(repo, service, config, metrics);
    handler = new MarketplaceNotificationHandler(service);
  });
  afterAll(async () => db?.dispose());
  beforeEach(async () => {
    smtp.clear();
    whatsapp.mockClear();
    await client.emailDelivery.deleteMany();
    await client.outboxEvent.deleteMany();
    await client.providerProfile.deleteMany();
    await client.user.deleteMany();
    for (const [index, id] of ['customer', 'provider', 'admin', 'disabled'].entries()) {
      await client.user.create({
        data: {
          id,
          firstName: 'Test',
          lastName: 'User',
          email: id + '@example.test',
          emailVerifiedAt: new Date(),
          phoneNumber: '+96650000000' + index,
          phoneVerifiedAt: new Date(),
          isActive: id !== 'disabled',
          status: 'ACTIVE',
          userRoles: { create: { role: { connect: { name: id === 'disabled' ? 'admin' : id } } } },
          ...(id === 'provider'
            ? {
                providerProfile: {
                  create: { id: 'pro', initials: 'AB', displayName: 'Test Provider' },
                },
              }
            : {}),
        },
      });
    }
  });

  it('commits two independent intents per intended account and replays without duplicate sends', async () => {
    const { publicCode: requestCode } = await client.serviceRequest.create({
      data: {
        id: 'r1',
        seekerUserId: 'customer',
        scheduleType: 'ASAP',
        addressSnapshot: {},
        description: 'private-note',
      },
    });
    const publication = await client.outboxEvent.create({
      data: {
        aggregateId: 'r1',
        aggregateType: 'ServiceRequest',
        eventType: 'request.available',
        payload: { requestId: 'r1', seekerUserId: 'disabled' },
      },
    });
    await processEvent({ ...publication, payload: { requestId: 'r1', reopenEventId: 'again' } });
    expect(await client.emailDelivery.count()).toBe(0);
    await client.userMailPreference.create({ data: { userId: 'customer', locale: 'en' } });
    await processEvent(publication);
    // A replay must retain the choice captured when the message was queued.
    await client.userMailPreference.update({
      where: { userId: 'customer' },
      data: { locale: 'ar' },
    });
    await processEvent(publication);
    expect(await dispatcher.runOnce()).toBe(4);
    expect(smtp.lastSentTo('customer@example.test')?.html).toContain('<html lang="en" dir="ltr">');
    expect(smtp.lastSentTo('admin@example.test')?.html).toContain('<html lang="ar" dir="rtl">');
    expect(smtp.lastSentTo('customer@example.test')?.html).toContain(
      `/home/requests/${requestCode}`,
    );
    expect(smtp.lastSentTo('admin@example.test')?.html).toContain(
      `/admin/marketplace/requests/${requestCode}`,
    );

    const { publicCode: bidCode } = await client.bid.create({
      data: {
        id: 'b1',
        requestId: 'r1',
        providerId: 'pro',
        currency: 'SAR',
        amount: 1500,
        amountScale: 2,
        pricingType: 'FIXED',
        note: 'private-note',
      },
    });
    await enqueueMarketplaceEvent(client, { event: 'bidReceived', bidId: 'b1' });
    const bid = await client.outboxEvent.findFirstOrThrow({ where: { aggregateId: 'b1' } });
    await processEvent(bid);
    await processEvent(bid);
    expect(await dispatcher.runOnce()).toBe(4);
    expect(whatsapp).toHaveBeenCalledWith(
      '+966500000000',
      expect.objectContaining({
        url: `https://app.example.test/home/requests/${requestCode}/bids/${bidCode}`,
      }),
    );
    expect(whatsapp).toHaveBeenCalledWith(
      '+966500000002',
      expect.objectContaining({
        url: `https://app.example.test/admin/marketplace/bids/${bidCode}`,
      }),
    );
    expect(smtp.lastSentTo('provider@example.test')).toBeUndefined();

    await client.bid.update({ where: { id: 'b1' }, data: { status: 'ACCEPTED' } });
    const { publicCode: bookingCode } = await client.booking.create({
      data: {
        id: 'k1',
        requestId: 'r1',
        bidId: 'b1',
        seekerUserId: 'customer',
        providerId: 'pro',
        priceAmount: 1500,
        amountScale: 2,
        currency: 'SAR',
      },
    });
    await enqueueMarketplaceEvent(client, { event: 'bidAccepted', bookingId: 'k1' });
    const accepted = await client.outboxEvent.findFirstOrThrow({ where: { aggregateId: 'k1' } });
    await processEvent(accepted);
    await processEvent(accepted);
    expect(await dispatcher.runOnce()).toBe(6);
    expect(smtp.lastSentTo('provider@example.test')?.text).toContain(
      `/provider/bookings/${bookingCode}`,
    );
    expect(smtp.lastSentTo('customer@example.test')?.text).toContain(
      `/home/bookings/${bookingCode}`,
    );
    expect(smtp.lastSentTo('admin@example.test')?.text).toContain(
      `/admin/marketplace/bookings/${bookingCode}`,
    );
    expect(smtp.outbox).toHaveLength(7);
    expect(whatsapp).toHaveBeenCalledTimes(7);
    expect(JSON.stringify([smtp.outbox, whatsapp.mock.calls])).not.toContain('private-note');
    expect(
      await client.emailDelivery.count({ where: { status: 'ACCEPTED', envelope: null } }),
    ).toBe(14);
  });

  it('skips cancelled records and refuses a batch lease taken by another replica', async () => {
    await client.serviceRequest.create({
      data: { id: 'r2', seekerUserId: 'customer', scheduleType: 'ASAP', addressSnapshot: {} },
    });
    const event = await client.outboxEvent.create({
      data: {
        aggregateId: 'r2',
        aggregateType: 'ServiceRequest',
        eventType: 'request.available',
        payload: { requestId: 'r2' },
      },
    });
    await processEvent(event);
    const repo = new EmailDeliveryRepository({ client } as PrismaService);
    const [claimed] = await repo.claimBatch('first', 1, 90000);
    await client.emailDelivery.update({
      where: { id: claimed.id },
      data: { leaseUntil: new Date(0) },
    });
    const taken = await repo.claimOne(claimed.id, 'second', 90000);
    expect(taken?.id).toBe(claimed.id);
    expect(await repo.renewClaim(claimed.id, 'first', 90000)).toBe(false);
    expect(await repo.renewClaim(claimed.id, 'second', 90000)).toBe(true);
    await client.serviceRequest.update({ where: { id: 'r2' }, data: { status: 'CANCELLED' } });
    expect(await dispatcher.runOnce()).toBe(3);
    expect(await client.emailDelivery.count({ where: { status: 'SUPPRESSED' } })).toBe(3);
    expect(whatsapp).not.toHaveBeenCalled();
    expect(smtp.outbox).toHaveLength(0);
  });

  it('rolls back the entire intent set and retries only a failed channel', async () => {
    await enqueueMarketplaceEvent(client, {
      event: 'registered',
      userId: 'customer',
      registeredAs: 'customer',
    });
    const event = await client.outboxEvent.findFirstOrThrow();
    await expect(
      client.$transaction(async (tx) => {
        await handler.handle(event, tx);
        throw new Error('forced rollback');
      }),
    ).rejects.toThrow('forced rollback');
    expect(await client.emailDelivery.count()).toBe(0);
    expect(smtp.outbox).toHaveLength(0);
    expect(whatsapp).not.toHaveBeenCalled();

    await processEvent(event);
    whatsapp.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    expect(await dispatcher.runOnce()).toBe(4);
    expect(smtp.lastSentTo('customer@example.test')?.subject).toContain('أهلًا بك');
    expect(smtp.lastSentTo('admin@example.test')?.subject).toContain('عميل جديد');
    expect(await client.emailDelivery.count({ where: { status: 'QUEUED' } })).toBe(1);
    await client.emailDelivery.updateMany({
      where: { status: 'QUEUED' },
      data: { nextAttemptAt: new Date(0) },
    });
    expect(await dispatcher.runOnce()).toBe(1);
    expect(smtp.outbox).toHaveLength(2);
    expect(whatsapp).toHaveBeenCalledTimes(3);
    expect(await client.emailDelivery.count({ where: { status: 'ACCEPTED' } })).toBe(4);
  });

  it('paginates staff, skips unverified channels and sends the new admin one welcome per channel', async () => {
    for (let i = 0; i < 17; i++) {
      await client.user.create({
        data: {
          id: 'staff-' + i,
          firstName: 'Test',
          lastName: 'Staff',
          status: 'ACTIVE',
          email: 'staff' + i + '@example.test',
          emailVerifiedAt: new Date(),
          phoneNumber: '+9665000010' + String(i).padStart(2, '0'),
          phoneVerifiedAt: null,
          userRoles: { create: { role: { connect: { name: 'admin' } } } },
        },
      });
    }
    await enqueueMarketplaceEvent(client, {
      event: 'registered',
      userId: 'admin',
      registeredAs: 'admin',
    });
    const first = await client.outboxEvent.findFirstOrThrow();
    await processEvent(first);
    const next = await client.outboxEvent.findFirstOrThrow({ where: { id: { not: first.id } } });
    await processEvent(next);
    await processEvent(next);
    expect(await dispatcher.runOnce()).toBe(19);
    expect(smtp.outbox).toHaveLength(18);
    expect(whatsapp).toHaveBeenCalledTimes(1);
    expect(smtp.lastSentTo('admin@example.test')?.subject).toContain('أهلًا بك في فريق');
    expect(smtp.lastSentTo('staff16@example.test')?.subject).toContain('حساب إداري جديد');
  });

  it('suppresses an overlapping welcome and checks contacts and authorization again after queueing', async () => {
    await enqueueMarketplaceEvent(client, {
      event: 'registered',
      userId: 'provider',
      registeredAs: 'customer',
    });
    await processEvent(await client.outboxEvent.findFirstOrThrow());
    expect(await client.emailDelivery.count()).toBe(0);
    await enqueueMarketplaceEvent(client, {
      event: 'registered',
      userId: 'provider',
      registeredAs: 'provider',
    });
    const registration = await client.outboxEvent.findFirstOrThrow({
      where: { dedupeKey: { contains: 'registered:provider' } },
    });
    await processEvent(registration);
    expect(await client.emailDelivery.count()).toBe(4);
    await client.user.update({ where: { id: 'provider' }, data: { phoneVerifiedAt: null } });
    await client.userRole.deleteMany({ where: { userId: 'admin' } });
    expect(await dispatcher.runOnce()).toBe(4);
    expect(await client.emailDelivery.count({ where: { status: 'SUPPRESSED' } })).toBe(3);
    expect(smtp.outbox).toHaveLength(1);
    expect(smtp.lastSentTo('provider@example.test')?.text).toContain('أكمل ملفك');
    expect(whatsapp).not.toHaveBeenCalled();
  });
});
