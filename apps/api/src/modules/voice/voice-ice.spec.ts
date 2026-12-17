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
  VOICE_TURN_TOKEN: 'x'.repeat(48),
  VOICE_TURN_CREDENTIALS_URL: 'https://issuer.example.test/ice',
};
function config(raw: Record<string, string>, hardened = true) {
  const values = envSchema.parse({ ...baseline, ...raw });
  return { get: (key: keyof AppEnv) => values[key], isProduction: hardened } as AppConfigService;
}

const approved = relay.VOICE_TURN_URLS.split(', ');
const pair = { username: 'ephemeral-user', credential: 'ephemeral-password' };
const validReply = () =>
  Response.json({
    iceServers: [
      { urls: ['stun:ignored.example.test'] },
      { urls: [...approved, 'turn:unapproved.test'], ...pair },
    ],
  });
afterEach(() => jest.restoreAllMocks());

describe('voice transport configuration', () => {
  it('only allows direct calls in development, without contacting any default external service', async () => {
    expect(await voiceIce(config({}, false))).toEqual({
      iceTransportPolicy: 'all',
      iceServers: [],
    });
    const dev = config({ VOICE_STUN_URL: 'stun:127.0.0.1:3478' }, false);
    expect((await voiceIce(dev)).iceServers).toEqual([{ urls: ['stun:127.0.0.1:3478'] }]);
    expect(voiceAvailable(config({ VOICE_STUN_URL: 'stun:relay.example.test' }))).toBe(false);
    await expect(voiceIce(config({}))).rejects.toThrow(
      expect.objectContaining({
        status: 503,
        details: { reason: 'VOICE_RELAY_REQUIRED' },
      }),
    );
    expect(voiceAvailable(config({ ...relay, REALTIME_SOCKET_IO: 'false' }, false))).toBe(false);
  });

  it('requests fresh short-lived credentials and returns only approved relay endpoints', async () => {
    const post = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => validReply());
    const settings = config({ ...relay, VOICE_STUN_URL: 'stun:ignored.example.test' });
    const ice = await voiceIce(settings);
    expect(ice).toEqual({ iceTransportPolicy: 'relay', iceServers: [{ urls: approved, ...pair }] });
    expect(post).toHaveBeenCalledWith(
      relay.VOICE_TURN_CREDENTIALS_URL,
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + relay.VOICE_TURN_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 3600 }),
        redirect: 'error',
      }),
    );
    expect(JSON.stringify(ice)).not.toContain(relay.VOICE_TURN_TOKEN);
    await voiceIce(settings);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it.each([
    () => new Response(null, { status: 503 }),
    () => new Response('invalid'),
    () => new Response('x'.repeat(17 * 1024)),
    () => Response.json({ iceServers: [{ urls: approved }] }),
    () =>
      Response.json({
        iceServers: [{ urls: approved, ...pair, credential: relay.VOICE_TURN_TOKEN }],
      }),
    () => Response.json({ iceServers: [{ urls: 'turn:wrong.example.test', ...pair }] }),
    () => {
      throw new Error('connection lost');
    },
  ])('does not downgrade to direct calls on issuer errors %#', async (reply) => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => reply());
    await expect(voiceIce(config(relay, false))).rejects.toMatchObject({
      status: 503,
      details: { reason: 'VOICE_RELAY_UNAVAILABLE' },
    });
  });

  it.each([
    { VOICE_TURN_URLS: relay.VOICE_TURN_URLS },
    { VOICE_TURN_TOKEN: relay.VOICE_TURN_TOKEN },
    { ...relay, VOICE_TURN_TOKEN: 'too-short' },
    { ...relay, VOICE_TURN_CREDENTIALS_URL: '' },
    { ...relay, VOICE_TURN_CREDENTIALS_URL: 'http://example.test/ice' },
    { ...relay, VOICE_TURN_CREDENTIALS_URL: 'https://user@example.test/ice' },
    { ...relay, VOICE_TURN_CREDENTIALS_URL: 'https://example.test/ice?token=forbidden' },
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
    const post = jest.spyOn(globalThis, 'fetch').mockResolvedValue(validReply());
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
    expect(post).not.toHaveBeenCalled();
    authorize.mockResolvedValue({ peerUserId: 'bob' });
    await expect(controller.ice(user, 'room')).resolves.toMatchObject({
      iceTransportPolicy: 'relay',
    });
  });
});
