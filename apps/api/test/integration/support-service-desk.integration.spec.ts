import { randomUUID } from 'node:crypto';
import { SupportService } from '../../src/modules/support/support.service';
import { SupportRepository } from '../../src/infrastructure/persistence/support/support.repository';
import type {
  AdminSupportSummaryResponse,
  AdminSupportTicketDetailView,
  CreateSupportTicketResponse,
  SupportTicketDetailView,
} from '@homeservicemarketplace/contracts';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

// Real AppModule, cookie/OTP authentication, role/permission/CSRF guards,
// PostgreSQL transactions and Redis. Only documented test mail delivery is
// selected. All fixture rows are scoped to this suite's synthetic identities.
const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
run('Support service desk over real HTTP and PostgreSQL', () => {
  jest.setTimeout(240_000);
  let h: DisputeHttpApp;
  type Session = Awaited<ReturnType<ReturnType<typeof httpSession>['login']>>;
  let customer: Session, provider: Session, operator: Session, otherOperator: Session;
  let fixtureIds: string[];
  const mine = '/v1/me/support/tickets';
  const desk = '/v1/admin/support/tickets';

  async function cleanup() {
    const db = h.fixture.db;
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
    h = await disputeHttpApp();
    fixtureIds = Object.values(h.fixture.users);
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

  it('creates numbered tickets for both experiences, counts beyond pagination and refuses another owner', async () => {
    const numbers: number[] = [];
    for (const [session, experience, ownerId] of [
      [customer, 'seeker', h.fixture.users.seeker],
      [provider, 'provider', h.fixture.users.provider],
    ] as const) {
      const key = randomUUID();
      const created = await session.request<CreateSupportTicketResponse>(mine, {
        method: 'POST',
        body: {
          subject: 'My support issue',
          message: 'A real submitted question',
          idempotencyKey: key,
          experience,
        },
      });
      expect(created.status).toBe(201);
      expect(created.body.ticket).toMatchObject({
        status: 'OPEN',
        ticketNumber: expect.any(Number),
        revision: 0,
        queue: { position: expect.any(Number), estimatedWaitMinutes: null },
        actions: { canReply: true, canRate: false },
      });
      numbers.push(created.body.ticket.ticketNumber);
      const id = created.body.ticket.id;
      const replay = await session.request<CreateSupportTicketResponse>(mine, {
        method: 'POST',
        body: {
          subject: 'My support issue',
          message: 'A real submitted question',
          idempotencyKey: key,
          experience,
        },
      });
      expect(replay.body).toMatchObject({ replayed: true, ticket: { id } });
      expect(
        await h.fixture.db.outboxEvent.count({
          where: { aggregateType: 'SupportTicket', aggregateId: id },
        }),
      ).toBe(1);
      expect(
        (await h.fixture.db.supportTicket.findUniqueOrThrow({ where: { id } })).requesterUserId,
      ).toBe(ownerId);
      const outsider = session === customer ? provider : customer;
      expect((await outsider.request(`${mine}/${id}`)).status).toBe(404);
    }
    expect(new Set(numbers).size).toBe(2);
    await fixtureTicket();
    await fixtureTicket();
    const limited = await customer.request<{ items: unknown[]; counts: { unclosed: number } }>(
      `${mine}?limit=1`,
    );
    expect(limited.body.items).toHaveLength(1);
    expect(limited.body.counts.unclosed).toBe(3);
    const ownProvider = await provider.request<{ counts: { unclosed: number } }>(mine);
    expect(ownProvider.body.counts.unclosed).toBe(1);
  });

  it('serializes competing claims and enforces one active chat per operator in PostgreSQL', async () => {
    const first = await fixtureTicket(),
      second = await fixtureTicket();
    const [a, b] = await Promise.all([
      action(operator, first.id, 'claim', 0),
      action(operator, second.id, 'claim', 0),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const won = a.status === 200 ? a.body : b.body;
    const waiting = won.id === first.id ? second : first;
    expect(won).toMatchObject({
      status: 'IN_PROGRESS',
      revision: 1,
      assignedTo: { id: h.fixture.users.reviewer },
    });
    expect((await action(otherOperator, won.id, 'claim', 1)).status).toBe(409);
    await expect(
      h.fixture.db.supportTicket.update({
        where: { id: waiting.id },
        data: { status: 'IN_PROGRESS', assignedToUserId: h.fixture.users.reviewer },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(
      await h.fixture.db.supportTicket.count({
        where: { assignedToUserId: h.fixture.users.reviewer, status: 'IN_PROGRESS' },
      }),
    ).toBe(1);
    const paused = await action(operator, won.id, 'pending', won.revision);
    expect(paused.status).toBe(200);
    expect(paused.body).toMatchObject({
      status: 'PENDING',
      assignedTo: { id: h.fixture.users.reviewer },
    });
    expect((await action(operator, waiting.id, 'claim', 0)).status).toBe(200);
    expect((await action(operator, won.id, 'resume', paused.body.revision)).status).toBe(409);
    const ownerMessage = await customer.request(`${mine}/${won.id}/messages`, {
      method: 'POST',
      body: { body: 'More context while pending', idempotencyKey: randomUUID() },
    });
    expect(ownerMessage.status).toBe(201);
    expect(
      (await h.fixture.db.supportTicket.findUniqueOrThrow({ where: { id: won.id } })).status,
    ).toBe('PENDING');
  });

  it('allows audited handoff only with a reason and refuses stale decisions and another assignee’s reply', async () => {
    const ticket = await fixtureTicket();
    const claimed = await action(operator, ticket.id, 'claim', 0);
    expect(claimed.status).toBe(200);
    expect((await action(operator, ticket.id, 'close', 0)).status).toBe(409);
    const denied = await otherOperator.request(`${desk}/${ticket.id}/messages`, {
      method: 'POST',
      body: { body: 'Cannot take over silently', idempotencyKey: randomUUID() },
    });
    expect(denied.status).toBe(409);
    expect((await action(otherOperator, ticket.id, 'release', 1)).status).toBe(400);
    const released = await action(otherOperator, ticket.id, 'release', 1, {
      reason: 'Colleague left the shift; requeue for another operator.',
    });
    expect(released.status).toBe(200);
    expect(released.body).toMatchObject({ status: 'OPEN', assignedTo: null, revision: 2 });
    const audit = await h.fixture.db.auditEvent.findFirstOrThrow({
      where: {
        userId: h.fixture.users.independent,
        type: 'ADMIN_SUPPORT_RELEASED',
        metadata: { path: ['supportTicketId'], equals: ticket.id },
      },
    });
    expect(audit.metadata).toMatchObject({
      previousAssigneeUserId: h.fixture.users.reviewer,
      reason: 'Colleague left the shift; requeue for another operator.',
    });
    expect((await action(otherOperator, ticket.id, 'claim', 2)).status).toBe(200);
  });

  it.each(['IN_PROGRESS', 'PENDING'] as const)(
    'recovers an orphaned %s ticket by claiming it without a false closure or bypassing capacity',
    async (status) => {
      const db = h.fixture.db;
      const formerOperator = await db.user.create({
        data: {
          email: `support-deleted-operator-${randomUUID()}@example.test`,
          firstName: 'Deleted',
          lastName: 'Synthetic operator',
        },
      });
      try {
        const ticket = await fixtureTicket();
        const previousAssignment = new Date('2026-01-01T00:00:00Z');
        await db.supportTicket.update({
          where: { id: ticket.id },
          data: { status, assignedToUserId: formerOperator.id, assignedAt: previousAssignment },
        });
        // Exercise the real ON DELETE SET NULL behavior without deleting any
        // authenticated fixture identity or inventing an orphan in application code.
        await db.user.delete({ where: { id: formerOperator.id } });
        const orphan = await otherOperator.request<AdminSupportTicketDetailView>(
          `${desk}/${ticket.id}`,
        );
        expect(orphan.status).toBe(200);
        expect(orphan.body).toMatchObject({
          status,
          assignedTo: null,
          revision: 0,
          actions: { canClaim: true, canReply: true, canResume: false },
        });

        const active = await fixtureTicket();
        expect((await action(operator, active.id, 'claim', 0)).status).toBe(200);
        const busyView = await operator.request<AdminSupportTicketDetailView>(
          `${desk}/${ticket.id}`,
        );
        expect(busyView.body.actions).toMatchObject({ canClaim: false, canReply: false });
        expect((await action(operator, ticket.id, 'claim', 0)).status).toBe(409);

        const recovered = await action(otherOperator, ticket.id, 'claim', 0);
        expect(recovered.status).toBe(200);
        expect(recovered.body).toMatchObject({
          status: 'IN_PROGRESS',
          assignedTo: { id: h.fixture.users.independent },
          revision: 1,
          currentResolution: null,
          resolutions: [],
          actions: { canReply: true, canClaim: false, canSetPending: true },
        });
        const saved = await db.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } });
        expect(saved.assignedAt!.getTime()).toBeGreaterThan(previousAssignment.getTime());
        const assignment = await db.auditEvent.findFirstOrThrow({
          where: {
            type: 'ADMIN_SUPPORT_ASSIGNED',
            userId: h.fixture.users.independent,
            metadata: { path: ['supportTicketId'], equals: ticket.id },
          },
        });
        expect(assignment.metadata).toMatchObject({
          previousStatus: status,
          newStatus: 'IN_PROGRESS',
          previousAssigneeUserId: null,
          assignedToUserId: h.fixture.users.independent,
        });
        const reply = await otherOperator.request(`${desk}/${ticket.id}/messages`, {
          method: 'POST',
          body: { body: 'Continuing your existing case.', idempotencyKey: randomUUID() },
        });
        expect(reply.status).toBe(201);
        expect(await db.supportTicketResolution.count({ where: { ticketId: ticket.id } })).toBe(0);
      } finally {
        await db.user.deleteMany({ where: { id: formerOperator.id } });
      }
    },
  );

  it('calculates FIFO wait estimates from live available staff and expires absent or revoked staff', async () => {
    const busy = await fixtureTicket();
    expect(
      (
        await operator.request(`${desk}/availability`, {
          method: 'POST',
          body: { available: true },
        })
      ).status,
    ).toBe(200);
    expect((await action(operator, busy.id, 'claim', 0)).status).toBe(200);
    const first = await fixtureTicket(),
      second = await fixtureTicket();
    const firstView = await customer.request<SupportTicketDetailView>(`${mine}/${first.id}`);
    const secondView = await customer.request<SupportTicketDetailView>(`${mine}/${second.id}`);
    // The test database can contain other suites' OPEN tickets; our two
    // consecutive queue entries must differ by exactly one position/10 min.
    expect(firstView.body.queue).toMatchObject({
      availableAgents: 1,
      estimated: true,
      serviceMinutes: 10,
    });
    expect(secondView.body.queue.position).toBe(firstView.body.queue.position! + 1);
    expect(secondView.body.queue.estimatedWaitMinutes).toBe(
      firstView.body.queue.estimatedWaitMinutes! + 10,
    );
    await h.fixture.db.supportAgentAvailability.update({
      where: { userId: h.fixture.users.reviewer },
      data: { lastSeenAt: new Date(Date.now() - 91_000) },
    });
    expect(
      (await customer.request<SupportTicketDetailView>(`${mine}/${first.id}`)).body.queue,
    ).toMatchObject({ availableAgents: 0, estimatedWaitMinutes: null });
    const staleSummary = await operator.request<AdminSupportSummaryResponse>(`${desk}/summary`);
    expect(staleSummary.body.myAvailability).toMatchObject({
      available: true,
      effectiveAvailable: false,
      activeTicketId: busy.id,
    });
    expect(
      (
        await operator.request(`${desk}/availability`, {
          method: 'POST',
          body: { available: true },
        })
      ).status,
    ).toBe(200);
    const memberships = await h.fixture.db.userRole.findMany({
      where: { userId: h.fixture.users.reviewer },
    });
    try {
      await h.fixture.db.userRole.deleteMany({ where: { userId: h.fixture.users.reviewer } });
      expect(
        (
          await operator.request(`${desk}/availability`, {
            method: 'POST',
            body: { available: true },
          })
        ).status,
      ).toBe(403);
      expect(
        (await customer.request<SupportTicketDetailView>(`${mine}/${first.id}`)).body.queue,
      ).toMatchObject({ availableAgents: 0, estimatedWaitMinutes: null });
    } finally {
      await h.fixture.db.userRole.createMany({ data: memberships });
    }
  });

  it('retains per-closure feedback, rejects forged/stale ratings and records the resolving operator', async () => {
    const ticket = await fixtureTicket(h.fixture.users.provider);
    const closed = await action(operator, ticket.id, 'close', 0, {
      resolutionSummary: 'The account setting was corrected and verified.',
    });
    expect(closed.status).toBe(200);
    const resolution = closed.body.currentResolution!;
    expect(resolution).toMatchObject({
      id: expect.any(String),
      resolvedBy: { id: h.fixture.users.reviewer },
      summary: 'The account setting was corrected and verified.',
      rating: null,
    });
    expect(
      (
        await h.fixture.db.auditEvent.findFirstOrThrow({
          where: {
            type: 'ADMIN_SUPPORT_CLOSED',
            userId: h.fixture.users.reviewer,
            metadata: { path: ['supportTicketId'], equals: ticket.id },
          },
        })
      ).metadata,
    ).toMatchObject({
      supportResolutionId: resolution.id,
      assignedToUserId: h.fixture.users.reviewer,
    });
    expect(
      (await provider.request<SupportTicketDetailView>(`${mine}/${ticket.id}`)).body.actions
        .canRate,
    ).toBe(true);
    const feedback = { resolutionId: resolution.id, score: 5, comment: 'تم حل المشكلة بشكل واضح' };
    expect(
      (await customer.request(`${mine}/${ticket.id}/rating`, { method: 'POST', body: feedback }))
        .status,
    ).toBe(404);
    expect(
      (await operator.request(`${mine}/${ticket.id}/rating`, { method: 'POST', body: feedback }))
        .status,
    ).toBe(404);
    expect(
      (
        await provider.request(`${mine}/${ticket.id}/rating`, {
          method: 'POST',
          csrf: false,
          body: feedback,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await provider.request(`${mine}/${ticket.id}/rating`, {
          method: 'POST',
          body: { ...feedback, score: 6 },
        })
      ).status,
    ).toBe(400);
    const rated = await provider.request<SupportTicketDetailView>(`${mine}/${ticket.id}/rating`, {
      method: 'POST',
      body: feedback,
    });
    expect(rated.status).toBe(200);
    expect(rated.body).toMatchObject({
      actions: { canRate: false },
      currentResolution: { rating: { score: 5, comment: feedback.comment } },
    });
    expect(
      (
        await h.fixture.db.auditEvent.findFirstOrThrow({
          where: {
            type: 'SUPPORT_FEEDBACK_SUBMITTED',
            userId: h.fixture.users.provider,
            metadata: { path: ['supportTicketId'], equals: ticket.id },
          },
        })
      ).metadata,
    ).toEqual({ supportTicketId: ticket.id, supportResolutionId: resolution.id });
    expect(
      (await provider.request(`${mine}/${ticket.id}/rating`, { method: 'POST', body: feedback }))
        .status,
    ).toBe(200);
    expect(
      (
        await provider.request(`${mine}/${ticket.id}/rating`, {
          method: 'POST',
          body: { ...feedback, score: 1 },
        })
      ).status,
    ).toBe(409);
    expect(
      await h.fixture.db.supportTicketRating.count({ where: { resolutionId: resolution.id } }),
    ).toBe(1);
    const reopen = await action(operator, ticket.id, 'reopen', rated.body.revision);
    expect(reopen.status).toBe(200);
    expect(
      (await provider.request(`${mine}/${ticket.id}/rating`, { method: 'POST', body: feedback }))
        .status,
    ).toBe(409);
    const reclosed = await action(otherOperator, ticket.id, 'close', reopen.body.revision, {
      resolutionSummary: 'Confirmed the follow-up issue is resolved.',
    });
    expect(reclosed.status).toBe(200);
    expect(reclosed.body.resolutions).toHaveLength(2);
    expect(reclosed.body.resolutions[1].rating?.score).toBe(5);
    expect(reclosed.body.currentResolution?.id).not.toBe(resolution.id);
    expect(reclosed.body.currentResolution?.resolvedBy?.id).toBe(h.fixture.users.independent);
    expect(
      (await provider.request(`${mine}/${ticket.id}/rating`, { method: 'POST', body: feedback }))
        .status,
    ).toBe(409);
    const summary = await operator.request<AdminSupportSummaryResponse>(`${desk}/summary`);
    expect(
      summary.body.byAssignee.find((row) => row.user?.id === h.fixture.users.reviewer)?.resolved,
    ).toBe(1);
    expect(
      summary.body.byAssignee.find((row) => row.user?.id === h.fixture.users.independent)?.resolved,
    ).toBe(1);
  });

  it('commits only one event per revision and leaves no state/event after a refused action', async () => {
    const ticket = await fixtureTicket();
    const key = randomUUID();
    const first = await operator.request(`${desk}/${ticket.id}/messages`, {
      method: 'POST',
      body: { body: 'A single durable response', idempotencyKey: key },
    });
    expect(first.status).toBe(201);
    const replay = await operator.request(`${desk}/${ticket.id}/messages`, {
      method: 'POST',
      body: { body: 'A single durable response', idempotencyKey: key },
    });
    expect(replay.status).toBe(201);
    expect(replay.body).toMatchObject({ replayed: true });
    expect((await action(otherOperator, ticket.id, 'close', 1)).status).toBe(409);
    expect((await customer.request(`${desk}/summary`)).status).toBe(403);
    const events = await h.fixture.db.outboxEvent.findMany({
      where: { aggregateType: 'SupportTicket', aggregateId: ticket.id },
    });
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ ticketId: ticket.id, revision: 1 });
    expect(JSON.stringify(events[0].payload)).not.toContain('A single durable response');
    expect(
      (await h.fixture.db.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } })).revision,
    ).toBe(1);
  });

  it('serializes feedback against reopening without a rating on a stale closure', async () => {
    const ticket = await fixtureTicket();
    const service = h.app.get(SupportService);
    const closed = await service.closeAdmin(h.fixture.users.reviewer, ticket.id, {
      expectedRevision: 0,
      resolutionSummary: 'Synthetic issue resolved for the concurrency test.',
    });
    // HTTP ownership, CSRF, score validation and rating idempotency are covered
    // above. Exercise both real transactional paths concurrently in process so
    // the race does not depend on network request scheduling or throttle limits.
    const decisions = await Promise.allSettled([
      service.rateMine(h.fixture.users.seeker, ticket.id, {
        resolutionId: closed.currentResolution!.id,
        score: 4,
      }),
      service.reopenAdmin(h.fixture.users.reviewer, ticket.id, {
        expectedRevision: closed.revision,
      }),
    ]);
    expect(decisions.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = decisions.find((result) => result.status === 'rejected');
    expect(refused).toMatchObject({ status: 'rejected', reason: { status: 409 } });
    const saved = await h.fixture.db.supportTicket.findUniqueOrThrow({
      where: { id: ticket.id },
      include: { resolutions: { include: { rating: true } } },
    });
    expect(saved.revision).toBe(2);
    expect(saved.resolutions).toHaveLength(1);
    if (saved.status === 'OPEN') expect(saved.resolutions[0].rating).toBeNull();
    else {
      expect(saved.status).toBe('CLOSED');
      expect(saved.resolutions[0].rating?.score).toBe(4);
    }
    expect(
      await h.fixture.db.outboxEvent.count({
        where: { aggregateType: 'SupportTicket', aggregateId: ticket.id },
      }),
    ).toBe(2);
  });

  it('allows an operator who is also a requester to reply concurrently without an FK lock cycle', async () => {
    const ticket = await fixtureTicket(h.fixture.users.reviewer);
    const service = h.app.get(SupportService);
    const replies = await Promise.all([
      service.sendMine(h.fixture.users.reviewer, ticket.id, {
        body: 'Requester follow-up',
        idempotencyKey: randomUUID(),
      }),
      service.sendAdmin(h.fixture.users.reviewer, ticket.id, {
        body: 'Support follow-up',
        idempotencyKey: randomUUID(),
      }),
    ]);
    expect(replies.every((reply) => !reply.replayed)).toBe(true);
    const saved = await h.fixture.db.supportTicket.findUniqueOrThrow({
      where: { id: ticket.id },
      include: { messages: true },
    });
    expect(saved.revision).toBe(2);
    expect(saved.messages).toHaveLength(3);
    expect(saved.status).toBe('IN_PROGRESS');
    expect(saved.assignedToUserId).toBe(h.fixture.users.reviewer);
  });

  it.each(['support:read', 'support:respond'])(
    'refuses a response when %s is revoked while its ticket row is locked',
    async (permission) => {
      const ticket = await fixtureTicket();
      const db = h.fixture.db;
      const service = h.app.get(SupportService);
      const repository = h.app.get(SupportRepository);
      const grants = await db.rolePermission.findMany({
        where: {
          permission: { key: permission },
          role: { userRoles: { some: { userId: h.fixture.users.reviewer } } },
        },
      });
      expect(grants.length).toBeGreaterThan(0);
      let release!: () => void;
      let held!: () => void;
      let reached!: () => void;
      const releaseTicket = new Promise<void>((resolve) => {
        release = resolve;
      });
      const ticketHeld = new Promise<void>((resolve) => {
        held = resolve;
      });
      const decisionReachedTicket = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const lock = db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "SupportTicket" WHERE "id" = ${ticket.id} FOR UPDATE`;
        held();
        await releaseTicket;
      });
      await ticketHeld;
      const realLock = repository.lock.bind(repository);
      // Observe entry only; the original repository still acquires the real
      // PostgreSQL row lock. No auth, business or database result is mocked.
      const observedLock = jest.spyOn(repository, 'lock').mockImplementation(async (id, tx) => {
        if (id === ticket.id) reached();
        await realLock(id, tx);
      });
      const outcome = service
        .sendAdmin(h.fixture.users.reviewer, ticket.id, {
          body: 'Must not be persisted after revocation',
          idempotencyKey: randomUUID(),
        })
        .then(
          () => ({ status: 'accepted' as const }),
          (error: unknown) => ({ status: 'refused' as const, error }),
        );
      try {
        await Promise.race([
          decisionReachedTicket,
          outcome.then(() => {
            throw new Error('Decision finished before reaching the ticket lock');
          }),
        ]);
        await db.rolePermission.deleteMany({ where: { OR: grants } });
        release();
        await lock;
        expect(await outcome).toMatchObject({ status: 'refused', error: { status: 403 } });
        const saved = await db.supportTicket.findUniqueOrThrow({
          where: { id: ticket.id },
          include: { messages: true },
        });
        expect(saved.revision).toBe(0);
        expect(saved.messages).toHaveLength(1);
        expect(
          await db.outboxEvent.count({
            where: { aggregateType: 'SupportTicket', aggregateId: ticket.id },
          }),
        ).toBe(0);
      } finally {
        release();
        try {
          await lock;
          await outcome;
        } finally {
          observedLock.mockRestore();
          await db.rolePermission.createMany({ data: grants, skipDuplicates: true });
        }
      }
    },
  );
  it('checks activation without exposing pilot identities and blocks invitations outside the rollout', async () => {
    const route = '/v1/admin/dispute-workspaces/activation';
    expect((await customer.request(route)).status).toBe(403);
    const status = await operator.request(route);
    expect(status.status).toBe(200);
    expect(status.body).toEqual({
      intake: true,
      workspace: true,
      sharedCohort: true,
      privateStorage: true,
    });
    const outsider = await fixtureTicket(h.fixture.users.outsider);
    const claimed = await action(operator, outsider.id, 'claim', 0);
    expect(claimed.body.actions.canInviteDispute).toBe(false);
    expect((await action(operator, outsider.id, 'escalate', 1)).status).toBe(409);
  });

  it('only links a dispute when the invited owner submits an eligible booking, without copying private messages', async () => {
    const ticket = await fixtureTicket();
    const claimed = await action(operator, ticket.id, 'claim', 0);
    expect(claimed.body.actions.canInviteDispute).toBe(true);
    expect((await action(otherOperator, ticket.id, 'escalate', 1)).status).toBe(409);
    const invite = await action(operator, ticket.id, 'escalate', 1);
    expect(invite.status).toBe(200);
    expect(invite.body.escalation).toEqual({ status: 'INVITED' });
    expect((await action(operator, ticket.id, 'escalate', 2)).status).toBe(409);
    const bookingId = await h.fixture.booking();
    const context = await customer.request<{ policyVersion: string }>(
      '/v1/me/disputes/context/' + bookingId,
    );
    const body = {
      bookingId,
      supportTicketId: ticket.id,
      policyVersion: context.body.policyVersion,
      idempotencyKey: randomUUID(),
      issueCode: 'SERVICE_QUALITY',
      requestedOutcome: 'REPERFORM',
      statement: 'A private description of the service quality issue.',
    };
    const submit = (session: Session) =>
      session.request<{ dispute: { id: string }; replayed: boolean }>('/v1/me/disputes', {
        method: 'POST',
        body,
      });
    expect((await submit(provider)).status).toBe(404);
    expect(await h.fixture.db.dispute.count({ where: { bookingId } })).toBe(0);
    const submitted = await submit(customer);
    expect(submitted.status).toBe(200);
    expect((await submit(customer)).body.replayed).toBe(true);
    const link = { status: 'LINKED', disputeId: submitted.body.dispute.id };
    expect((await customer.request(mine + '/' + ticket.id)).body).toMatchObject({
      escalation: link,
    });
    const adminView = await operator.request<AdminSupportTicketDetailView>(desk + '/' + ticket.id);
    expect(adminView.body.escalation).toEqual(link);
    expect(adminView.body.messages).toHaveLength(1);
    expect(JSON.stringify(adminView.body)).not.toContain(body.statement);
    expect(await h.fixture.db.dispute.count({ where: { bookingId } })).toBe(1);
  });
});
