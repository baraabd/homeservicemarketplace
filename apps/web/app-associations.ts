import type { Plugin } from 'vite';

import apps from './mobile-apps.json' with { type: 'json' };

type AssociationRequirement = boolean | 'android' | 'ios';

// The website may go live before either store. Each signed binary requires its
// own public identity. When both are configured we verify both documents.
function signingValue(env: Record<string, string | undefined>, key: string, required: boolean) {
  const value = env[key];
  if (required && !value) throw new Error('Missing ' + key);
  return value;
}

// Keep the OS link allowlist independent from the editable manifest. Broad
// prefixes would let a future typo capture login or administrative routes.
function checkSurfaceScope() {
  const app = apps[0];
  const allowed =
    /^\/(?:home\/(?:bookings|messages|requests)|provider\/(?:bookings|messages|bids|requests)|r\/(?:customer|provider))\/\*$/;
  if (
    apps.length !== 1 ||
    app.surface !== 'unified' ||
    app.id !== 'com.bamrak.client' ||
    app.sha !== 'CLIENT_ANDROID_SHA256' ||
    app.paths.length !== 11 ||
    new Set(app.paths).size !== app.paths.length ||
    !app.paths.every((path) => path === '/home' || path === '/provider' || allowed.test(path))
  )
    throw new Error('Invalid BAmrak application identity or app-link scope');
}

export function associationFiles(
  env: Record<string, string | undefined>,
  { required = false }: { required?: AssociationRequirement } = {},
) {
  checkSurfaceScope();
  const files: Record<string, unknown> = {};
  const team = signingValue(env, 'APPLE_TEAM_ID', required === true || required === 'ios');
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
    const value = signingValue(env, sha, required === true || required === 'android');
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
