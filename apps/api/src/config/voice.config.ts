import { isIP } from 'node:net';
import { z } from 'zod';

// ICE URLs use the scheme:host:port grammar. Do not allow arbitrary URLs,
// userinfo, paths or query strings to cross into the browser's RTC config.
function validEndpoint(value: string, type: 'turn' | 'stun'): boolean {
  const match =
    /^(turns?|stun):(\[[\da-fA-F:]+\]|[\w.-]+)(?::(\d{1,5}))?(?:\?transport=(tcp|udp))?$/u.exec(
      value,
    );
  if (!match) return false;
  const [, scheme, host, port, transport] = match;
  if (type === 'stun' ? scheme !== 'stun' || !!transport : scheme === 'stun') return false;
  if (scheme === 'turns' && transport === 'udp') return false;
  if (port && (Number(port) < 1 || Number(port) > 65535)) return false;
  if (host.startsWith('[')) return isIP(host.slice(1, -1)) === 6;
  if (/^[.\d]+$/u.test(host)) return isIP(host) === 4;
  return (
    host.length <= 253 &&
    host.split('.').every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/iu.test(label))
  );
}

export const voiceFields = {
  VOICE_TURN_URLS: z
    .string()
    .max(2048)
    .default('')
    .transform((raw) => (raw.trim() ? raw.split(',').map((value) => value.trim()) : []))
    .refine(
      (urls) => urls.length <= 4 && urls.every((url) => validEndpoint(url, 'turn')),
      'Configure at most four valid TURN endpoints.',
    ),
  VOICE_TURN_CREDENTIALS_URL: z
    .string()
    .trim()
    .max(1024)
    .default('')
    .refine((value) => {
      if (!value) return true;
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      );
    }, 'Configure an HTTPS TURN credential endpoint without embedded credentials or query.'),
  VOICE_TURN_TOKEN: z
    .string()
    .default('')
    .refine(
      (value) => !value || /^[!-~]{32,2048}$/u.test(value),
      'Configure a private TURN issuer token of at least 32 characters.',
    ),
  VOICE_STUN_URL: z
    .string()
    .trim()
    .max(320)
    .default('')
    .refine((value) => !value || validEndpoint(value, 'stun'), 'Configure a valid STUN endpoint.'),
};
