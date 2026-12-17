import { Injectable } from '@nestjs/common';
import { RedisService } from '../../infrastructure/redis/redis.service';

// Neither media, SDP, ICE, TURN credentials nor names are ever stored.
export interface VoiceCall {
  id: string;
  conversationId: string;
  caller: string;
  callerSocket: string;
  callee: string;
  calleeSocket: string | null;
  phase: 'ringing' | 'accepted' | 'offered' | 'answered';
}

const RING_SECONDS = 35;
const LEASE_SECONDS = 30;
const prefix = 'hsm:{voice}:';
const record = (id: string) => prefix + 'call:' + id;
const busy = (userId: string) => prefix + 'busy:' + userId;
const keys = (call: VoiceCall) => [record(call.id), busy(call.caller), busy(call.callee)];

const LIMIT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end
return count
`;

// One atomic reservation for both accounts, even if they dial each other on
// different replicas. Ringing cannot be extended by sending heartbeats.
const CLAIM = `
if redis.call('EXISTS', KEYS[1], KEYS[2], KEYS[3]) > 0 then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
redis.call('SET', KEYS[3], ARGV[2], 'EX', ARGV[3])
return 1
`;

// Compare-and-set prevents two devices from answering or applying the same
// offer twice. Only acceptance grants both endpoints a new initial lease.
// Each heartbeat subsequently renews *its own* lease, never an absent peer's.
const ADVANCE = `
local state = redis.call('GET', KEYS[1])
if not state or redis.call('GET', KEYS[2]) ~= ARGV[1] or redis.call('GET', KEYS[3]) ~= ARGV[1] then return 0 end
if ARGV[2] ~= '' then
  if state ~= ARGV[2] then return 0 end
  redis.call('SET', KEYS[1], ARGV[3], 'KEEPTTL')
end
local index = tonumber(ARGV[4])
if index > 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[5])
  if index == 1 or index == 2 then redis.call('EXPIRE', KEYS[2], ARGV[5]) end
  if index == 1 or index == 3 then redis.call('EXPIRE', KEYS[3], ARGV[5]) end
end
return 1
`;

// A delayed decline cannot close a call already picked up in another tab.
// A delayed disconnect cannot remove a newer call's reservation.
const RELEASE = `
local state = redis.call('GET', KEYS[1])
if not state or (ARGV[2] ~= '' and state ~= ARGV[2]) then return 0 end
redis.call('DEL', KEYS[1])
for i = 2, 3 do
  if redis.call('GET', KEYS[i]) == ARGV[1] then redis.call('DEL', KEYS[i]) end
end
return 1
`;

@Injectable()
export class VoiceRegistry {
  constructor(private readonly redis: RedisService) {}

  private get client() {
    if (!this.redis.isReady()) throw new Error('Voice registry unavailable');
    return this.redis.getClient();
  }

  async withinLimit(userId: string, dialing: boolean) {
    const key = prefix + (dialing ? 'dial:' : 'signal:') + userId;
    const count = await this.client.eval(LIMIT, 1, key);
    return Number(count) <= (dialing ? 6 : 180);
  }

  async claim(call: VoiceCall): Promise<boolean> {
    return (
      (await this.client.eval(
        CLAIM,
        3,
        ...keys(call),
        JSON.stringify(call),
        call.id,
        RING_SECONDS,
      )) === 1
    );
  }

  async find(id: string): Promise<VoiceCall | null> {
    const value = await this.client.get(record(id));
    return value ? (JSON.parse(value) as VoiceCall) : null;
  }

  async advance(call: VoiceCall, next?: VoiceCall, heartbeat?: 'caller' | 'callee') {
    const renew = next?.phase === 'accepted' ? 1 : heartbeat === 'caller' ? 2 : heartbeat ? 3 : 0;
    const result = await this.client.eval(
      ADVANCE,
      3,
      ...keys(call),
      call.id,
      next ? JSON.stringify(call) : '',
      next ? JSON.stringify(next) : '',
      renew,
      LEASE_SECONDS,
    );
    return result === 1;
  }

  async release(call: VoiceCall, onlyIfRinging = false) {
    return (
      (await this.client.eval(
        RELEASE,
        3,
        ...keys(call),
        call.id,
        onlyIfRinging ? JSON.stringify(call) : '',
      )) === 1
    );
  }
}
