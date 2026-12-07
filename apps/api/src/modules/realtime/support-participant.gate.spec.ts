import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { RealtimeIdentityResolver } from './realtime-identity.resolver';
import { SupportParticipantGate } from './support-participant.gate';

function fixture() {
  const findUnique = jest.fn().mockResolvedValue({
    requesterUserId: 'owner',
    assignedToUserId: 'staff',
    status: 'IN_PROGRESS',
  });
  const resolve = jest
    .fn()
    .mockResolvedValue({ roles: ['admin'], permissions: ['support:read', 'support:respond'] });
  const gate = new SupportParticipantGate(
    { client: { supportTicket: { findUnique } } } as unknown as PrismaService,
    { resolve } as unknown as RealtimeIdentityResolver,
  );
  return { gate, findUnique, resolve };
}

describe('Support realtime authority', () => {
  it('lets the owner read their ticket but checks current role and support grant for other readers', async () => {
    const f = fixture();
    expect(await f.gate.mayRead('owner', 'ticket')).toBe(true);
    expect(f.resolve).not.toHaveBeenCalled();
    expect(await f.gate.mayRead('staff', 'ticket')).toBe(true);
    f.resolve.mockResolvedValue({ roles: ['admin'], permissions: [] });
    expect(await f.gate.mayRead('staff', 'ticket')).toBe(false);
    f.resolve.mockResolvedValue({ roles: ['customer'], permissions: ['support:read'] });
    expect(await f.gate.mayRead('stranger', 'ticket')).toBe(false);
    f.findUnique.mockResolvedValue(null);
    expect(await f.gate.mayRead('owner', 'missing')).toBe(false);
  });

  it('rejects spoofed typing roles and requires the current assigned responder', async () => {
    const f = fixture();
    expect(await f.gate.mayType('owner', 'ticket', 'REQUESTER')).toBe(true);
    expect(await f.gate.mayType('owner', 'ticket', 'SUPPORT')).toBe(false);
    expect(await f.gate.mayType('other-staff', 'ticket', 'SUPPORT')).toBe(false);
    expect(await f.gate.mayType('staff', 'ticket', 'REQUESTER')).toBe(false);
    expect(await f.gate.mayType('staff', 'ticket', 'SUPPORT')).toBe(true);
    f.resolve.mockResolvedValue({ roles: ['admin'], permissions: ['support:read'] });
    expect(await f.gate.mayType('staff', 'ticket', 'SUPPORT')).toBe(false);
  });

  it('does not publish typing after closure or permission authority failure', async () => {
    const f = fixture();
    f.findUnique.mockResolvedValue({
      requesterUserId: 'owner',
      assignedToUserId: 'staff',
      status: 'CLOSED',
    });
    expect(await f.gate.mayType('owner', 'ticket', 'REQUESTER')).toBe(false);
    expect(await f.gate.mayType('staff', 'ticket', 'SUPPORT')).toBe(false);
    f.findUnique.mockResolvedValue({
      requesterUserId: 'owner',
      assignedToUserId: 'staff',
      status: 'PENDING',
    });
    f.resolve.mockRejectedValue(new Error('authority unavailable'));
    await expect(f.gate.mayType('staff', 'ticket', 'SUPPORT')).rejects.toThrow(
      'authority unavailable',
    );
  });
});
