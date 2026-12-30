import type { Plugin } from 'vite';

import apps from './mobile-apps.json' with { type: 'json' };

// Browsers may be deployed before native signing is configured. A store release
// verifies both surfaces and requires every public signing identifier.
function signingValue(env: Record<string, string | undefined>, key: string, required: boolean) {
  const value = env[key];
  if (required && !value) throw new Error('Missing ' + key);
  return value;
}

// The native manifest and AASA share this list. A typo here must never turn
// either installed app into a handler for login, administration or all paths.
function checkSurfaceScope() {
  const namespaces = new Map([
    ['seeker', /^(?:\/home\/(bookings|messages|requests)|\/r\/customer)\/\*$/],
    ['provider', /^(?:\/provider\/(bookings|messages|bids)|\/r\/provider)\/\*$/],
  ]);
  if (
    apps.length !== namespaces.size ||
    new Set(apps.map((app) => app.id)).size !== apps.length ||
    new Set(apps.map((app) => app.sha)).size !== apps.length
  )
    throw new Error('Expected distinct customer and professional signing identities');
  for (const { id, paths, surface } of apps) {
    const scope = namespaces.get(surface);
    if (
      !scope ||
      !/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/.test(id) ||
      !paths.length ||
      new Set(paths).size !== paths.length ||
      !paths.every((path) => scope.test(path))
    )
      throw new Error('Invalid mobile app identity or app-link scope');
    namespaces.delete(surface);
  }
}

export function associationFiles(
  env: Record<string, string | undefined>,
  { required = false } = {},
) {
  checkSurfaceScope();
  const files: Record<string, unknown> = {};
  const team = signingValue(env, 'APPLE_TEAM_ID', required);
  if (team) {
    if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('Invalid APPLE_TEAM_ID');
    files['apple-app-site-association'] = {
      applinks: {
        apps: [],
        details: apps.map(({ id, paths }) => ({ appID: team + '.' + id, paths })),
      },
    };
  }
  const android = apps.flatMap(({ id, sha }) => {
    const value = signingValue(env, sha, required);
    if (!value) return [];
    const prints = value.split(',').map((p) => p.trim().toUpperCase());
    if (new Set(prints).size !== prints.length) throw new Error('Duplicate digest in ' + sha);
    if (!prints.every((p) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(p)))
      throw new Error('Invalid ' + sha);
    return [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: id, sha256_cert_fingerprints: prints },
      },
    ];
  });
  if (android.length) files['assetlinks.json'] = android;
  return files;
}

export function appAssociations(env: Record<string, string>): Plugin {
  return {
    name: 'app-associations',
    apply: 'build',
    generateBundle() {
      for (const [name, value] of Object.entries(associationFiles(env))) {
        this.emitFile({
          type: 'asset',
          fileName: '.well-known/' + name,
          source: JSON.stringify(value),
        });
      }
    },
  };
}
