import type { Plugin } from 'vite';

import apps from './mobile-apps.json';

export function associationFiles(env: Record<string, string>) {
  const files: Record<string, unknown> = {};
  const team = env.APPLE_TEAM_ID;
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
    if (!env[sha]) return [];
    const prints = env[sha].split(',').map((p) => p.trim().toUpperCase());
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
