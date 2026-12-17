import type { VoiceIceResponse } from '@homeservicemarketplace/contracts';
import { z } from 'zod';
import type { AppConfigService } from '../../config/app-config.service';
import { AppError } from '../../shared/errors/app-error';
import { readBoundedResponse } from '../../shared/read-bounded-response';

const iceServer = z.object({
  urls: z.union([z.string(), z.array(z.string()).max(24)]),
  username: z
    .string()
    .regex(/^[!-~]{1,512}$/u)
    .optional(),
  credential: z
    .string()
    .regex(/^[!-~]{1,2048}$/u)
    .optional(),
});
const relayResponse = z.object({ iceServers: z.array(iceServer).max(12) });

export function voiceAvailable(config: AppConfigService): boolean {
  return (
    !!config.get('REALTIME_SOCKET_IO') &&
    (!config.isProduction ||
      !!(
        config.get('VOICE_TURN_URLS')?.length &&
        config.get('VOICE_TURN_CREDENTIALS_URL') &&
        config.get('VOICE_TURN_TOKEN')
      ))
  );
}

function unavailable(reason: string) {
  return new AppError('DEPENDENCY_UNAVAILABLE', 'Voice calling is currently unavailable.', 503, {
    reason,
  });
}

/** Only the server authenticates to the configured issuer. No session,
 * account or conversation identifiers leave the marketplace. */
async function relayCredentials(
  config: AppConfigService,
  approved: string[],
): Promise<VoiceIceResponse> {
  const token = config.get('VOICE_TURN_TOKEN');
  try {
    const response = await fetch(config.get('VOICE_TURN_CREDENTIALS_URL'), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 3600 }),
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw unavailable('VOICE_RELAY_UNAVAILABLE');
    }
    const body = relayResponse.parse(await readBoundedResponse(response, 16 * 1024));
    // Issuers may include public STUN servers or other relay addresses.
    // Forward only the operator-approved subset with temporary credentials.
    const iceServers = body.iceServers.flatMap(({ urls, username, credential }) => {
      const allowed = approved.filter((url) =>
        Array.isArray(urls) ? urls.includes(url) : urls === url,
      );
      if (
        !allowed.length ||
        !username ||
        !credential ||
        username.includes(token) ||
        credential.includes(token)
      )
        return [];
      return [{ urls: allowed, username, credential }];
    });
    if (iceServers.length) return { iceServers, iceTransportPolicy: 'relay' };
  } catch {
    // Never log a relay response, issuer headers or transport exception.
  }
  throw unavailable('VOICE_RELAY_UNAVAILABLE');
}

export async function voiceIce(config: AppConfigService): Promise<VoiceIceResponse> {
  if (!voiceAvailable(config))
    throw unavailable(
      config.isProduction && config.get('REALTIME_SOCKET_IO')
        ? 'VOICE_RELAY_REQUIRED'
        : 'VOICE_UNAVAILABLE',
    );
  const urls = config.get('VOICE_TURN_URLS');
  if (urls.length) return relayCredentials(config, urls);
  // Local development only. No implicit public STUN requests or relay fees.
  const stun = config.get('VOICE_STUN_URL');
  return { iceServers: stun ? [{ urls: [stun] }] : [], iceTransportPolicy: 'all' };
}
