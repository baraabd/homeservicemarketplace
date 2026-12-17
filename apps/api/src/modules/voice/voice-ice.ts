import { createHmac, randomUUID } from 'node:crypto';
import type { VoiceIceResponse } from '@homeservicemarketplace/contracts';
import type { AppConfigService } from '../../config/app-config.service';
import { AppError } from '../../shared/errors/app-error';

export function voiceAvailable(config: AppConfigService): boolean {
  return (
    !!config.get('REALTIME_SOCKET_IO') &&
    (!config.isProduction ||
      !!(config.get('VOICE_TURN_URLS')?.length && config.get('VOICE_TURN_SECRET')))
  );
}

/** Provide short-lived coturn REST credentials. Only the API sees the
 * long-lived secret. An opaque nonce keeps account IDs out of relay logs. */
export function voiceIce(config: AppConfigService): VoiceIceResponse {
  if (!voiceAvailable(config))
    throw new AppError('DEPENDENCY_UNAVAILABLE', 'Voice calling is currently unavailable.', 503, {
      reason:
        config.isProduction && config.get('REALTIME_SOCKET_IO')
          ? 'VOICE_RELAY_REQUIRED'
          : 'VOICE_UNAVAILABLE',
    });
  const urls = config.get('VOICE_TURN_URLS');
  const secret = config.get('VOICE_TURN_SECRET');
  if (urls.length && secret) {
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    const username = String(expiry) + ':' + randomUUID();
    // The HMAC algorithm is part of the coturn shared-secret protocol.
    const credential = createHmac('sha1', secret).update(username).digest('base64');
    return { iceServers: [{ urls, username, credential }], iceTransportPolicy: 'relay' };
  }

  // Local development only. No implicit public STUN requests or relay fees.
  const stun = config.get('VOICE_STUN_URL');
  return { iceServers: stun ? [{ urls: [stun] }] : [], iceTransportPolicy: 'all' };
}
