import { randomUUID } from 'node:crypto';
import type { Server, Socket } from 'socket.io';

import { RealtimeIncidentReporter } from './realtime-incident-reporter';
import { VoiceChannel } from './voice-channel';
import type { PublishVoice, VoiceSignalingService } from './voice-signaling.service';

function socket(userId: string): Socket {
  return {
    id: randomUUID(),
    connected: true,
    data: { userId },
    emit: jest.fn(),
  } as unknown as Socket;
}

function setup() {
  const caller = socket('seeker');
  const first = socket('provider');
  const second = socket('provider');
  const other = socket('other');
  const clients = new Map([caller, first, second, other].map((client) => [client.id, client]));
  const server = { on: jest.fn(), serverSideEmitWithAck: jest.fn().mockResolvedValue([]) };
  const authorized = jest.fn().mockResolvedValue(true);
  const calls = {
    command: jest.fn(),
    disconnect: jest.fn(),
    mayReceive: jest.fn().mockResolvedValue(true),
  };
  const captureBestEffort = jest.fn();
  const channel = new VoiceChannel(
    calls as unknown as VoiceSignalingService,
    server as unknown as Server,
    clients,
    authorized,
    new RealtimeIncidentReporter({ captureBestEffort } as never),
  );
  return {
    caller,
    first,
    second,
    other,
    clients,
    calls,
    channel,
    authorized,
    server,
    captureBestEffort,
  };
}

describe('voice endpoint delivery', () => {
  const start = { type: 'start', conversationId: 'conversation-id' };
  const callId = randomUUID();

  it('reports registry failures without disclosing calls or the error payload', async () => {
    const { caller, channel, calls, captureBestEffort } = setup();
    calls.command.mockRejectedValueOnce(new Error('private ICE data'));
    await expect(channel.handle(caller, start)).resolves.toEqual({
      ok: false,
      code: 'UNAVAILABLE',
    });
    expect(captureBestEffort.mock.calls).toEqual([
      [
        {
          source: 'SERVER',
          route: '/voice',
          operation: 'voice_connection',
          code: 'DEPENDENCY_UNAVAILABLE',
        },
      ],
    ]);
  });

  it('only rings eligible tabs, even when a sibling tab fails authorization', async () => {
    const { caller, first, second, other, channel, calls } = setup();
    calls.mayReceive.mockRejectedValueOnce(new Error('Unavailable'));
    const event = {
      type: 'incoming',
      callId,
      conversationId: start.conversationId,
      callerName: 'Caller',
    } as const;
    calls.command.mockImplementation(async (_actor, _command, publish: PublishVoice) => {
      return (await publish({ userId: 'provider', event })) ? { ok: true, callId } : { ok: false };
    });
    expect(await channel.handle(caller, start)).toEqual({ ok: true, callId });
    expect(second.emit).toHaveBeenCalledWith('voice.event', event);
    for (const blocked of [first, caller, other]) expect(blocked.emit).not.toHaveBeenCalled();
  });

  it('bounds a lost Redis response so pending commands still complete', async () => {
    jest.useFakeTimers();
    try {
      const { caller, channel, calls, server, captureBestEffort } = setup();
      server.serverSideEmitWithAck.mockReturnValue(new Promise(() => {}));
      calls.command.mockImplementation(async (_actor, _command, publish: PublishVoice) => {
        const sent = await publish({ userId: 'remote', event: { type: 'accepted', callId } });
        return sent ? { ok: true, callId } : { ok: false, code: 'UNAVAILABLE' };
      });
      const result = channel.handle(caller, { type: 'accept', callId });
      await jest.advanceTimersByTimeAsync(2_500);
      expect(await result).toEqual({ ok: false, code: 'UNAVAILABLE' });
      expect(captureBestEffort).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('requires an authenticated, connected endpoint for every queued command', async () => {
    const { caller, clients, authorized, channel, calls } = setup();
    authorized.mockResolvedValue(false);
    expect(await channel.handle(caller, start)).toEqual({ ok: false, code: 'UNAVAILABLE' });
    clients.delete(caller.id);
    expect(await channel.handle(caller, start)).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(authorized).toHaveBeenCalledTimes(1);
    expect(calls.command).not.toHaveBeenCalled();
  });

  it('serializes ICE bursts, bounds queued work and cleans up a disconnect racing acceptance', async () => {
    const { caller, channel, calls } = setup();
    const accept = { type: 'accept', callId };
    calls.command.mockResolvedValue({ ok: true, callId });
    const pending = Array.from({ length: 25 }, (_, i) =>
      channel.handle(caller, i ? { type: 'ice', callId, candidate: 'candidate:' + i } : accept),
    );
    channel.disconnect(caller);
    const results = await Promise.all(pending);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(results.at(-1)).toEqual({ ok: false, code: 'RATE_LIMITED' });
    expect(calls.command).toHaveBeenCalledTimes(24);
    expect(calls.command.mock.calls[0][1]).toEqual(accept);
    expect(calls.command.mock.calls[23][1].candidate).toBe('candidate:23');
    expect(calls.disconnect).toHaveBeenCalledWith(
      { socketId: caller.id, userId: 'seeker' },
      callId,
      expect.any(Function),
    );
  });
});
