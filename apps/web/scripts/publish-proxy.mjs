import { readFileSync, writeFileSync } from 'node:fs';
import { exactOrigin } from '../../../scripts/production/security-app/web-csp.cjs';

// Ship the SAME validated public origin as the browser. No request parameter or
// incoming Host header can influence the destination of the anonymous proxy.
const origin = exactOrigin(process.env.VITE_API_URL, 'VITE_API_URL');
if (!/^https?:\/\/(?:[a-z0-9.-]+|\[::1\])(?::[0-9]+)?$/u.test(origin))
  throw new Error('Unsupported publishing origin');
const config = readFileSync(new URL('../nginx.conf', import.meta.url), 'utf8');
if (!config.includes('https://publishing.invalid')) throw new Error('Missing publishing origin');
writeFileSync(process.argv[2], config.replace('https://publishing.invalid', origin));
