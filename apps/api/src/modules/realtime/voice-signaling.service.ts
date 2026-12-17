import { Injectable } from '@nestjs/common';
import type {
  VoiceAck,
  VoiceCommand,
  VoiceEndReason,
  VoiceEvent,
  VoiceSignal,
} from '@homeservicemarketplace/contracts';
import { randomUUID } from 'node:crypto';
import { AppConfigService } from '../../config/app-config.service';
import { ConversationVoiceAccess } from '../conversations/conversation-voice-access';
import { voiceAvailable } from '../voice/voice-ice';
import { relayOnly } from './voice-command';
import { VoiceRegistry, type VoiceCall } from './voice-registry';

export interface VoiceEndpoint {
  userId: string;
  socketId: string;
}

export interface VoiceDelivery {
  userId: string;
  socketId?: string;
  exceptSocketId?: string;
  event: VoiceEvent;
}

export type PublishVoice = (delivery: VoiceDelivery) => Promise<boolean>;

const inactive: VoiceAck = { ok: false, code: 'NOT_ACTIVE' };
const forbidden: VoiceAck = { ok: false, code: 'FORBIDDEN' };
const unavailable: VoiceAck = { ok: false, code: 'UNAVAILABLE' };

function participant(call: VoiceCall, actor: VoiceEndpoint) {
  if (actor.userId === call.caller && actor.socketId === call.callerSocket) return 'caller';
  if (actor.userId === call.callee && (!call.calleeSocket || actor.socketId === call.calleeSocket))
    return 'callee';
  return null;
}

function destination(call: VoiceCall, side: 'caller' | 'callee') {
  return side === 'caller'
    ? { userId: call.caller, socketId: call.callerSocket }
    : { userId: call.callee, socketId: call.calleeSocket ?? undefined };
}

@Injectable()
export class VoiceSignalingService {
  constructor(
    private readonly registry: VoiceRegistry,
    private readonly access: ConversationVoiceAccess,
    private readonly config: AppConfigService,
  ) {}

  async command(
    actor: VoiceEndpoint,
    command: VoiceCommand,
    publish: PublishVoice,
  ): Promise<VoiceAck> {
    if (!(await this.registry.withinLimit(actor.userId, command.type === 'start')))
      return { ok: false, code: 'RATE_LIMITED' };
    if (command.type === 'start') return this.start(actor, command.conversationId, publish);

    const call = await this.registry.find(command.callId);
    if (!call) return inactive;
    const side = participant(call, actor);
    if (!side) return inactive;

    // Ending a call never depends on a still-valid booking or paid plan.
    if (command.type === 'decline') {
      if (call.phase !== 'ringing' || side !== 'callee') return inactive;
      return this.finish(call, 'DECLINED', publish, true);
    }
    if (command.type === 'end') {
      if (call.phase === 'ringing' && side === 'callee') return inactive;
      return this.finish(call, 'ENDED', publish);
    }
    if (!(await this.eligible(call, side))) {
      await this.finish(call, 'FORBIDDEN', publish);
      return forbidden;
    }

    if (command.type === 'accept') {
      if (side !== 'callee' || call.phase !== 'ringing') return inactive;
      const accepted: VoiceCall = { ...call, phase: 'accepted', calleeSocket: actor.socketId };
      if (!(await this.registry.advance(call, accepted))) return inactive;
      await publish({
        userId: call.callee,
        exceptSocketId: actor.socketId,
        event: { type: 'ended', callId: call.id, reason: 'ANSWERED_ELSEWHERE' },
      });
      return this.forward(accepted, 'caller', { type: 'accepted', callId: call.id }, publish);
    }

    if (command.type === 'heartbeat') {
      if (call.phase === 'ringing')
        return side === 'caller' ? { ok: true, callId: call.id } : inactive;
      if (!(await this.registry.advance(call, undefined, side))) {
        await this.finish(call, 'TIMEOUT', publish);
        return inactive;
      }
      return { ok: true, callId: call.id };
    }

    // Only the initiating device can offer, and only the accepting device can
    // answer. Trickle ICE can arrive before SDP, but never before acceptance.
    if (call.phase === 'ringing') return inactive;
    if (!this.permittedSignal(command)) return { ok: false, code: 'INVALID' };
    let next: VoiceCall | undefined;
    if (command.type === 'offer') {
      if (side !== 'caller' || call.phase !== 'accepted') return inactive;
      next = { ...call, phase: 'offered' };
    } else if (command.type === 'answer') {
      if (side !== 'callee' || call.phase !== 'offered') return inactive;
      next = { ...call, phase: 'answered' };
    }
    if (!(await this.registry.advance(call, next))) return inactive;
    return this.forward(next ?? call, side === 'caller' ? 'callee' : 'caller', command, publish);
  }

  private async start(
    actor: VoiceEndpoint,
    conversationId: string,
    publish: PublishVoice,
  ): Promise<VoiceAck> {
    if (!voiceAvailable(this.config)) return unavailable;
    const allowed = await this.access.authorize(actor.userId, conversationId);
    if (!allowed || allowed.peerUserId === actor.userId) return forbidden;
    const call: VoiceCall = {
      id: randomUUID(),
      conversationId,
      caller: actor.userId,
      callerSocket: actor.socketId,
      callee: allowed.peerUserId,
      calleeSocket: null,
      phase: 'ringing',
    };
    if (!(await this.registry.claim(call))) return { ok: false, code: 'BUSY' };
    return this.forward(
      call,
      'callee',
      {
        type: 'incoming',
        callId: call.id,
        conversationId,
        callerName: allowed.callerName,
      },
      publish,
    );
  }

  private permittedSignal(signal: VoiceSignal) {
    return !this.config.get('VOICE_TURN_URLS')?.length || relayOnly(signal);
  }

  private async eligible(call: VoiceCall, side: 'caller' | 'callee') {
    const allowed = await this.access.authorize(call[side], call.conversationId, {
      answering: side === 'callee',
    });
    return allowed?.peerUserId === (side === 'caller' ? call.callee : call.caller);
  }

  /** The receiving API instance independently authorizes its own endpoints.
   * End events carry only an opaque call id and a fixed reason and must reach
   * the old endpoints even after the job has closed. */
  async mayReceive(actor: VoiceEndpoint, event: VoiceEvent) {
    if (event.type === 'ended') return true;
    if (!voiceAvailable(this.config)) return false;
    if (event.type !== 'accepted' && event.type !== 'incoming' && !this.permittedSignal(event))
      return false;
    const call = await this.registry.find(event.callId);
    if (!call) return false;
    const side = participant(call, actor);
    if (!side) return false;
    if (event.type === 'incoming') {
      if (
        side !== 'callee' ||
        call.phase !== 'ringing' ||
        event.conversationId !== call.conversationId
      )
        return false;
    } else {
      if (call.phase === 'ringing') return false;
      if (event.type === 'offer' && side !== 'callee') return false;
      if ((event.type === 'accepted' || event.type === 'answer') && side !== 'caller') return false;
    }
    return this.eligible(call, side);
  }

  async disconnect(actor: VoiceEndpoint, callId: string, publish: PublishVoice) {
    const call = await this.registry.find(callId);
    if (!call || !participant(call, actor)) return;
    if (actor.userId === call.callee && !call.calleeSocket) return;
    await this.finish(call, 'DISCONNECTED', publish);
  }

  private async forward(
    call: VoiceCall,
    side: 'caller' | 'callee',
    event: VoiceEvent,
    publish: PublishVoice,
  ): Promise<VoiceAck> {
    if (await publish({ ...destination(call, side), event })) return { ok: true, callId: call.id };
    await this.finish(call, 'UNAVAILABLE', publish);
    return unavailable;
  }

  private async finish(
    call: VoiceCall,
    reason: VoiceEndReason,
    publish: PublishVoice,
    onlyIfRinging = false,
  ): Promise<VoiceAck> {
    if (!(await this.registry.release(call, onlyIfRinging))) return inactive;
    const event: VoiceEvent = { type: 'ended', callId: call.id, reason };
    await Promise.all([
      publish({ ...destination(call, 'caller'), event }),
      publish({ ...destination(call, 'callee'), event }),
    ]);
    return { ok: true, callId: call.id };
  }
}
