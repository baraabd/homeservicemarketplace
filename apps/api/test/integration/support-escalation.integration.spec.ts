import { randomUUID } from 'node:crypto';
import type { AdminSupportTicketDetailView } from '@homeservicemarketplace/contracts';
import { setupSupportDesk } from '../support/support-desk.fixture';

const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
run('Support escalation to an eligible dispute over real HTTP and PostgreSQL', () => {
  const getDesk = setupSupportDesk();

  it('checks activation without exposing pilot identities and blocks invitations outside the rollout', async () => {
    const { h, customer, operator, action, fixtureTicket } = getDesk();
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
    const { h, customer, provider, operator, otherOperator, mine, desk, action, fixtureTicket } =
      getDesk();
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
    const submit = (session: typeof customer) =>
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
