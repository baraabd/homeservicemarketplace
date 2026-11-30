import { httpsOrigin } from './vercel-release.mjs';

/** Only trusted production release inputs can enable the browser redirect. */
export function productionWebOrigin(env, command) {
  if (
    command !== 'build' ||
    env.DEPLOY_TARGET !== 'production' ||
    (env.VERCEL_ENV !== undefined && env.VERCEL_ENV !== 'production')
  )
    return '';
  const origin = httpsOrigin(env.HSM_WEB_ORIGIN, 'HSM_WEB_ORIGIN');
  if (origin.port || origin.hostname === 'vercel.app' || origin.hostname.endsWith('.vercel.app'))
    throw new Error('HSM_WEB_ORIGIN must be the production custom HTTPS domain');
  return origin.origin;
}
