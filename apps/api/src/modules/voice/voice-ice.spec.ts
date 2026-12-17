import { createHmac } from 'node:crypto';
import type { AppConfigService } from '../../config/app-config.service';
import { envSchema, type AppEnv } from '../../config/env.schema';
import type { ConversationVoiceAccess } from '../conversations/conversation-voice-access';
import { voiceAvailable, voiceIce } from './voice-ice';
import { VoiceIceController } from './voice-ice.controller';

const baseline = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://localhost/disposable',
  JWT_ACCESS_SECRET: 't'.repeat(32),
  REALTIME_SOCKET_IO: 'true',
};
const relay = {
  VOICE_TURN_URLS:
    'turn:relay.example.test:3478?transport=udp, turns:relay.example.test:5349?transport=tcp',
  VOICE_TURN_SECRET: 'x'.repeat(48),
};
function config(raw: Record<string, string>, hardened = true) {
  const values = envSchema.parse({ ...baseline, ...raw });
  return { get: (key: keyof AppEnv) => values[key], isProduction: hardened } as AppConfigService;
}

describe('voice transport configuration', () => {
  it('only allows direct calls in development, without contacting any default external service', () => {
    expect(voiceIce(config({}, false))).toEqual({ iceTransportPolicy: 'all', iceServers: [] });
    const dev = config({ VOICE_STUN_URL: 'stun:127.0.0.1:3478' }, false);
    expect(voiceIce(dev).iceServers).toEqual([{ urls: ['stun:127.0.0.1:3478'] }]);
    expect(voiceAvailable(config({ VOICE_STUN_URL: 'stun:relay.example.test' }))).toBe(false);
    expect(() => voiceIce(config({}))).toThrow(
      expect.objectContaining({
        status: 503,
        details: { reason: 'VOICE_RELAY_REQUIRED' },
      }),
    );
    expect(voiceAvailable(config({ ...relay, REALTIME_SOCKET_IO: 'false' }, false))).toBe(false);
  });

  it('issues time-limited, independently signed coturn credentials and requires relay candidates', () => {
    const now = Math.floor(Date.now() / 1000);
    const settings = config({ ...relay, VOICE_STUN_URL: 'stun:ignored.example.test' });
    const ice = voiceIce(settings);
    expect(ice.iceTransportPolicy).toBe('relay');
    expect(ice.iceServers).toHaveLength(1);
    const [{ urls, username, credential }] = ice.iceServers;
    expect(urls).toEqual(relay.VOICE_TURN_URLS.split(', '));
    expect(username).toMatch(/^\d+:[a-f0-9-]+$/u);
    const expiry = Number(username!.split(':')[0]);
    expect(expiry).toBeGreaterThanOrEqual(now + 3600);
    expect(expiry).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 3600);
    expect(credential).toBe(
      createHmac('sha1', relay.VOICE_TURN_SECRET).update(username!).digest('base64'),
    );
    expect(voiceIce(settings).iceServers[0].username).not.toEqual(username);
    expect(JSON.stringify(ice)).not.toContain(relay.VOICE_TURN_SECRET);
  });

  it.each([
    { VOICE_TURN_URLS: relay.VOICE_TURN_URLS },
    { VOICE_TURN_SECRET: relay.VOICE_TURN_SECRET },
    { ...relay, VOICE_TURN_SECRET: 'too-short' },
    ...[
      'turn:user@host',
      'turn://host',
      'stun:host',
      'turns:host?transport=udp',
      'turn:a:65536',
      'turn:a,turn:b,turn:c,turn:d,turn:e',
      'turn:host?secret=x',
    ].map((VOICE_TURN_URLS) => ({ ...relay, VOICE_TURN_URLS })),
    { VOICE_STUN_URL: 'https://example.test' },
  ])('rejects partial or malformed ICE configuration %#', (overrides) => {
    expect(envSchema.safeParse({ ...baseline, ...overrides }).success).toBe(false);
  });
});

describe('ICE credential authorization', () => {
  it('hides unknown rooms and checks the signed-in user before issuing relay credentials', async () => {
    const authorize = jest.fn().mockResolvedValue(null);
    const controller = new VoiceIceController(
      { authorize } as unknown as ConversationVoiceAccess,
      config(relay),
    );
    const user = { id: 'alice', roles: [], sessionId: 'session', jti: 'jti' };
    await expect(controller.ice(user, 'bad id')).rejects.toMatchObject({ status: 404 });
    expect(authorize).not.toHaveBeenCalled();
    await expect(controller.ice(user, 'room')).rejects.toMatchObject({ status: 404 });
    expect(authorize).toHaveBeenCalledWith('alice', 'room', { answering: true });
    authorize.mockResolvedValue({ peerUserId: 'bob' });
    await expect(controller.ice(user, 'room')).resolves.toMatchObject({
      iceTransportPolicy: 'relay',
    });
  });
});
