import type { VoiceAck } from '@homeservicemarketplace/contracts';
import type { Server, Socket } from 'socket.io';

import type { RealtimeIncidentReporter } from './realtime-incident-reporter';
import { parseVoiceCommand } from './voice-command';
import type { VoiceDelivery, VoiceSignalingService } from './voice-signaling.service';

const INTERNAL_VOICE_EVENT = 'hsm.realtime.voice.v1';
const MAX_PENDING = 24;
const REMOTE_ACK_TIMEOUT_MS = 2_200;
const unavailable: VoiceAck = { ok: false, code: 'UNAVAILABLE' };

class EndpointQueue {
  tail: Promise<void> = Promise.resolve();
  pending = 0;
  active?: string;
}

/** Never place WebRTC negotiation data in the persistent notification,
 * conversation, SSE or recovery paths. Only selected live endpoints receive it. */
export class VoiceChannel {
  private readonly queues = new WeakMap<Socket, EndpointQueue>();

  constructor(
    private readonly calls: VoiceSignalingService,
    private readonly server: Server,
    private readonly clients: Map<string, Socket>,
    private readonly authenticated: (client: Socket) => Promise<boolean>,
    private readonly incidents?: RealtimeIncidentReporter,
  ) {
    server.on(INTERNAL_VOICE_EVENT, (packet: VoiceDelivery, reply: (ok: boolean) => void) => {
      void this.deliver(packet).then(reply, () => reply(false));
    });
  }

  async handle(client: Socket, input: unknown): Promise<VoiceAck> {
    if (this.clients.get(client.id) !== client) return unavailable;
    const queue = this.queues.get(client) ?? new EndpointQueue();
    if (queue.pending >= MAX_PENDING) return { ok: false, code: 'RATE_LIMITED' };
    const command = parseVoiceCommand(input);
    if (!command) return { ok: false, code: 'INVALID' };
    const actor = endpoint(client);

    // WebSocket preserves arrival order but concurrent asynchronous handlers
    // can overtake each other during an ICE burst. Bound and serialize per device.
    this.queues.set(client, queue);
    queue.pending++;
    const work = queue.tail.then(async (): Promise<VoiceAck> => {
      if (!(await this.authenticated(client))) return unavailable;
      const result = await this.calls.command(actor, command, this.publish);
      if (result.ok) {
        if (command.type === 'start' || command.type === 'accept') queue.active = result.callId;
        if (command.type === 'end' && queue.active === result.callId) queue.active = undefined;
      }
      return result;
    });
    const bounded = work.catch((error) => {
      this.incidents?.capture('voice', error);
      return unavailable;
    });
    queue.tail = bounded.then(() => {
      queue.pending--;
    });
    return bounded;
  }

  disconnect(client: Socket): void {
    const queue = this.queues.get(client);
    if (!queue) return;
    this.queues.delete(client);
    // A disconnect may win the race with a Redis reservation or an answer.
    void queue.tail
      .then(async () => {
        if (queue.active) await this.calls.disconnect(endpoint(client), queue.active, this.publish);
      })
      .catch((error) => this.incidents?.capture('voice', error));
  }

  private readonly publish = async (packet: VoiceDelivery): Promise<boolean> => {
    // Keep negotiation on this replica when the selected socket is local.
    if (packet.socketId && this.clients.has(packet.socketId)) return this.deliver(packet);
    const [local, remote] = await Promise.all([this.deliver(packet), this.remote(packet)]);
    return local || remote;
  };

  private async remote(packet: VoiceDelivery): Promise<boolean> {
    // The adapter's own timeout starts after Redis counts subscribers.
    // Bound a lost count response too, so disconnect cleanup can still run.
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        this.incidents?.capture('voice');
        resolve(false);
      }, REMOTE_ACK_TIMEOUT_MS);
    });
    try {
      const delivery = this.server
        .serverSideEmitWithAck(INTERNAL_VOICE_EVENT, packet)
        .then((replies) => replies.some((reply: unknown) => reply === true));
      return await Promise.race([delivery, timeout]);
    } catch (error) {
      this.incidents?.capture('voice', error);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async deliver(packet: VoiceDelivery): Promise<boolean> {
    const targets = packet.socketId
      ? [this.clients.get(packet.socketId)]
      : [...this.clients.values()].filter((client) => endpoint(client).userId === packet.userId);
    // A failed authorization check on one tab must neither authorize it
    // nor invalidate a successful delivery to another tab.
    const delivered = await Promise.allSettled(
      targets.map(async (client) => {
        if (!client || !client.connected || client.id === packet.exceptSocketId) return false;
        const actor = endpoint(client);
        if (actor.userId !== packet.userId) return false;
        if (!(await this.calls.mayReceive(actor, packet.event))) return false;
        // Final async gate uses the original authenticated session on this replica.
        if (!(await this.authenticated(client))) return false;
        const queue = this.queues.get(client);
        if (packet.event.type === 'ended' && queue?.active === packet.event.callId)
          queue.active = undefined;
        client.emit('voice.event', packet.event);
        return true;
      }),
    );
    for (const result of delivered) {
      if (result.status === 'rejected') this.incidents?.capture('voice', result.reason);
    }
    return delivered.some((result) => result.status === 'fulfilled' && result.value);
  }
}

function endpoint(client: Socket) {
  return { userId: (client.data as { userId: string }).userId, socketId: client.id };
}
