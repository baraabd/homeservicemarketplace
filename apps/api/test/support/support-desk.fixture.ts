import { randomUUID } from 'node:crypto';
import type { AdminSupportTicketDetailView } from '@homeservicemarketplace/contracts';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from './dispute-http-app';

type Session = Awaited<ReturnType<ReturnType<typeof httpSession>['login']>>;

// Register isolated real HTTP sessions, cleanup and transaction fixtures per suite.
// Read the context only inside tests, after authentication completes.
export function setupSupportDesk() {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  let customer: Session, provider: Session, operator: Session, otherOperator: Session;

  const mine = '/v1/me/support/tickets';
  const desk = '/v1/admin/support/tickets';

  async function cleanup() {
    const db = h.fixture.db;
    const fixtureIds = Object.values(h.fixture.users);
    const tickets = await db.supportTicket.findMany({
      where: { requesterUserId: { in: fixtureIds } },
      select: { id: true },
    });
    const ticketIds = tickets.map((row) => row.id);
    const notifications = await db.notification.findMany({
      where: { userId: { in: fixtureIds } },
      select: { id: true },
    });
    const events = await db.outboxEvent.findMany({
      where: {
        OR: [
          { aggregateType: 'SupportTicket', aggregateId: { in: ticketIds } },
          {
            aggregateType: 'Notification',
            aggregateId: { in: notifications.map((row) => row.id) },
          },
        ],
      },
      select: { id: true },
    });
    await db.outboxHandlerRun.deleteMany({
      where: { eventId: { in: events.map((row) => row.id) } },
    });
    await db.outboxEvent.deleteMany({ where: { id: { in: events.map((row) => row.id) } } });
    await db.notification.deleteMany({ where: { id: { in: notifications.map((row) => row.id) } } });
    await db.supportTicket.deleteMany({ where: { id: { in: ticketIds } } });
    await db.supportAgentAvailability.deleteMany({ where: { userId: { in: fixtureIds } } });
    await db.auditEvent.deleteMany({ where: { userId: { in: fixtureIds } } });
  }

  beforeAll(async () => {
    // Isolate the ticket throttle from the unrelated R13 HTTP suite.
    h = await disputeHttpApp({ env: { REDIS_DB: '15' } });
    customer = await httpSession(h).login(h.fixture.users.seeker);
    provider = await httpSession(h).login(h.fixture.users.provider);
    operator = await httpSession(h).login(h.fixture.users.reviewer);
    otherOperator = await httpSession(h).login(h.fixture.users.independent);
  });
  beforeEach(async () => {
    await cleanup();
  });
  afterAll(async () => {
    if (!h) return;
    try {
      await cleanup();
    } finally {
      await h.dispose();
    }
  });

  async function fixtureTicket(owner = h.fixture.users.seeker) {
    // Setup for decision/race tests; the first test independently verifies
    // public creation, owner authority and transactional announcements.
    return h.fixture.db.supportTicket.create({
      data: {
        requesterUserId: owner,
        subject: 'Synthetic service desk question',
        creationKey: randomUUID(),
        messages: {
          create: {
            authorUserId: owner,
            authorRole: 'REQUESTER',
            body: 'Please help',
            idempotencyKey: randomUUID(),
          },
        },
      },
    });
  }
  const action = (
    session: Session,
    id: string,
    command: string,
    revision: number,
    extra: Record<string, unknown> = {},
  ) =>
    session.request<AdminSupportTicketDetailView>(`${desk}/${id}/${command}`, {
      method: 'POST',
      body: { expectedRevision: revision, ...extra },
    });

  return () => ({
    h,
    customer,
    provider,
    operator,
    otherOperator,
    mine,
    desk,
    action,
    fixtureTicket,
  });
}
