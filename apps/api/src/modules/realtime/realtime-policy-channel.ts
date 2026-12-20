import { isRealtimePolicy, type RealtimePolicy } from '@homeservicemarketplace/contracts';
import type { Server, Socket } from 'socket.io';

const POLICY_EVENT = 'hsm.realtime.policy.v1';
const BATCH_SIZE = 8;

/** Broadcast only scheduling rules, never audit history or monitor data.
 * Each replica rechecks its own sessions. Keep one in-flight snapshot and
 * collapse concurrent saves to the highest revision still awaiting delivery. */
export class RealtimePolicyChannel {
  private pending?: RealtimePolicy;
  private running = false;
  private revision = -1;

  constructor(
    private readonly server: Server,
    private readonly clients: ReadonlyMap<string, Socket>,
    private readonly authenticated: (client: Socket) => Promise<boolean>,
  ) {
    server.on(POLICY_EVENT, (value: unknown) => this.receive(value));
  }

  publish(policy: RealtimePolicy): void {
    if (!isRealtimePolicy(policy)) return;
    this.receive(policy);
    this.server.serverSideEmit(POLICY_EVENT, policy);
  }

  private receive(value: unknown): void {
    if (!isRealtimePolicy(value) || value.version <= this.revision) return;
    this.revision = value.version;
    this.pending = value;
    if (!this.running) void this.deliver();
  }

  private async deliver(): Promise<void> {
    this.running = true;
    try {
      while (this.pending) {
        const policy = this.pending;
        this.pending = undefined;
        const recipients = [...this.clients.values()];
        for (
          let i = 0;
          i < recipients.length && this.revision === policy.version;
          i += BATCH_SIZE
        ) {
          await Promise.allSettled(
            recipients.slice(i, i + BATCH_SIZE).map(async (client) => {
              if (
                (await this.authenticated(client)) &&
                this.revision === policy.version &&
                client.connected &&
                this.clients.get(client.id) === client
              ) {
                client.emit('realtime.policy', policy);
              }
            }),
          );
        }
      }
    } finally {
      this.running = false;
    }
  }
}
