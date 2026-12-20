import { ProviderCapability } from '@homeservicemarketplace/contracts';

import { ConversationParticipantGate } from './conversation-participant.gate';

// R12 — who may receive a conversation's realtime events. The same answer the
// REST read routes give: a seeker-side participant needs only a live session
// (checked by the gateway); a provider-side participant must also be allowed
// to manage bookings, as /v1/provider/conversations requires.

function gate(participant: unknown, canManageBookings: boolean) {
  const participants = { findByConversationAndUser: jest.fn().mockResolvedValue(participant) };
  const capabilities = { can: jest.fn().mockResolvedValue(canManageBookings) };
  const g = new ConversationParticipantGate(
    { findByUserId: jest.fn().mockResolvedValue({ id: 'prof-9' }) } as never,
    participants as never,
    {} as never,
    capabilities as never,
  );
  return { g, participants, capabilities };
}

describe('ConversationParticipantGate.mayReceiveConversation (R12)', () => {
  it('refuses someone who is not a participant', async () => {
    const { g, capabilities } = gate(null, true);
    await expect(g.mayReceiveConversation('u-x', 'c-1')).resolves.toEqual({ allowed: false });
    expect(capabilities.can).not.toHaveBeenCalled();
  });

  it('admits the seeker-side participant without a provider check (dual-role users acting as customers)', async () => {
    const { g, capabilities } = gate({ role: 'SEEKER', providerProfileId: null }, false);
    await expect(g.mayReceiveConversation('u-1', 'c-1')).resolves.toEqual({
      allowed: true,
      side: 'SEEKER',
    });
    expect(capabilities.can).not.toHaveBeenCalled();
  });

  it('admits the provider-side participant who may manage bookings', async () => {
    const { g, capabilities } = gate({ role: 'PROVIDER', providerProfileId: 'prof-9' }, true);
    await expect(g.mayReceiveConversation('u-2', 'c-1')).resolves.toEqual({
      allowed: true,
      side: 'PROVIDER',
      providerProfileId: 'prof-9',
    });
    expect(capabilities.can).toHaveBeenCalledWith('u-2', ProviderCapability.ManageBookings);
  });

  it('refuses the provider-side participant who may not (e.g. suspended)', async () => {
    const { g } = gate({ role: 'PROVIDER', providerProfileId: 'prof-9' }, false);
    await expect(g.mayReceiveConversation('u-2', 'c-1')).resolves.toEqual({ allowed: false });
  });

  it.each([
    { role: 'UNKNOWN', providerProfileId: 'prof-9' },
    { role: 'PROVIDER', providerProfileId: null },
    { role: 'PROVIDER', providerProfileId: 'another-profile' },
  ])('refuses a stale or unsupported participant binding (%p)', async (participant) => {
    const { g, capabilities } = gate(participant, true);
    await expect(g.mayReceiveConversation('u-2', 'c-1')).resolves.toEqual({ allowed: false });
    expect(capabilities.can).not.toHaveBeenCalled();
  });
});

describe('Concurrent room authorization', () => {
  it('pairs each user and room, checks current provider facts, and rechecks private inquiry visibility', async () => {
    const booking = { bookingId: 'b1', requestId: 'r1' };
    const seeker = {
      conversationId: 'c1',
      userId: 'seeker',
      role: 'SEEKER',
      conversation: booking,
    };
    const provider = {
      conversationId: 'c1',
      userId: 'owner',
      role: 'PROVIDER',
      providerProfileId: 'p1',
      provider: { id: 'p1', userId: 'owner' },
      conversation: booking,
    };
    const participants = {
      realtimeParticipants: jest.fn().mockResolvedValue([
        provider,
        seeker,
        {
          ...seeker,
          conversationId: 'draft',
          conversation: { bookingId: null, requestId: 'r2' },
        },
        { ...provider, userId: 'former' },
        { ...provider, userId: 'suspended', provider: { id: 'p1', userId: 'suspended' } },
      ]),
      findByConversationAndUser: jest.fn().mockResolvedValue(null),
    };
    const capabilities = { canFromProjection: jest.fn(({ userId }) => userId === 'owner') };
    const gate = new ConversationParticipantGate(
      {} as never,
      participants as never,
      {} as never,
      capabilities as never,
    );
    const result = await Promise.all([
      gate.mayReceiveConversation('seeker', 'c1'),
      gate.mayReceiveConversation('owner', 'c1'),
      gate.mayReceiveConversation('former', 'c1'),
      gate.mayReceiveConversation('suspended', 'c1'),
      gate.mayReceiveConversation('owner', 'draft'),
      gate.mayReceiveConversation('seeker', 'draft'),
    ]);
    expect(result).toEqual([
      { allowed: true, side: 'SEEKER' },
      { allowed: true, side: 'PROVIDER', providerProfileId: 'p1' },
      ...Array(4).fill({ allowed: false }),
    ]);
    expect(participants.realtimeParticipants).toHaveBeenCalledTimes(1);
    expect(participants.findByConversationAndUser).toHaveBeenCalledWith('draft', 'seeker');
    expect(capabilities.canFromProjection).toHaveBeenCalledTimes(2);
    expect(capabilities.canFromProjection).toHaveBeenCalledWith(
      provider.provider,
      ProviderCapability.ManageBookings,
    );
  });
});
