import { SPLASH_DURATION } from '../../packages/contracts/src/startup';
import { publishingProxy } from './publishing-proxy';
import { searchBuild } from './search-build';
import { PUBLIC_MARKETING_PAGES } from '../../packages/contracts/src/tracking';
import { hasStaffRole, STAFF_ROLES } from '../../packages/contracts/src/staff';
import { appAssociations } from './app-associations';
import {
  TECHNICAL_ROUTE_OPERATIONS,
  TECHNICAL_ROUTE_SEGMENTS,
} from '../../packages/contracts/src/technical-routing';
import {
  TECHNICAL_ONBOARDING_STEPS,
  TECHNICAL_OPERATIONS,
} from '../../packages/contracts/src/technical-monitor';
import { defineConfig, loadEnv } from 'vite';
import path from 'path';
import { createRequire } from 'node:module';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { csrfCookieName } from './src/lib/auth-cookie-names';
import { buildWebCsp, injectWebCsp } from '../../scripts/production/security-app/web-csp.cjs';
// Keep filesystem-backed development configuration in Node; Vite's bundled
// ESM config must not inline this CommonJS helper's require calls.
const { webApiEndpoint, webRealtimeDefines } = createRequire(import.meta.url)(
  '../../scripts/dev/api-endpoint.cjs',
);
const { productionWebOrigin } = createRequire(import.meta.url)(
  '../../scripts/deploy/production-web-origin.mjs',
);

// The browser API origin is baked into production artifacts and must be
// explicit there. Local development may follow the backend's configured PORT.
export default defineConfig(async ({ mode, command, isPreview }) => {
  // Keep the build gate in the application source. Historical measurement
  // controls use the same manifests with their own original build sources.
  if (command === 'build') {
    createRequire(import.meta.url)('../../scripts/hybrid/boundaries.mjs').checkRepository();
  }
  const env = loadEnv(mode, process.cwd(), '');
  const endpoint = await webApiEndpoint({
    root: path.resolve(__dirname, '../..'),
    webEnvironment: env,
    apiEnvironment: process.env,
    command,
    mode,
    isPreview,
  });
  // Fail the build on an invalid namespace, before it can break every mutation.
  csrfCookieName(env.VITE_AUTH_COOKIE_PREFIX);

  const documentPolicy = command === 'build' ? buildWebCsp(env) : null;

  return {
    server: { proxy: publishingProxy(endpoint.origin) },
    preview: { proxy: publishingProxy(endpoint.origin) },
    // Derive only a missing development origin from the same PORT contract as
    // Nest. An explicit VITE_API_URL always wins; production still requires it.
    define: {
      // Only data, no CommonJS or runtime contracts dependency during session restore.
      __HSM_SPLASH__: JSON.stringify({
        min: SPLASH_DURATION.min,
        max: SPLASH_DURATION.max,
        default: SPLASH_DURATION.default,
      }),
      __HSM_PUBLIC_PATHS__: JSON.stringify(PUBLIC_MARKETING_PAGES),
      __HSM_STAFF_OCCUPATIONS__: JSON.stringify(STAFF_ROLES.filter((role) => hasStaffRole([role]))),
      __HSM_DIAGNOSTICS__: JSON.stringify({
        segments: TECHNICAL_ROUTE_SEGMENTS,
        operations: TECHNICAL_OPERATIONS,
        steps: TECHNICAL_ONBOARDING_STEPS,
        routes: TECHNICAL_ROUTE_OPERATIONS,
      }),
      ...webRealtimeDefines({ origin: endpoint.origin, command, mode, isPreview }),
      'import.meta.env.VITE_CANONICAL_WEB_ORIGIN': JSON.stringify(
        productionWebOrigin(env, command),
      ),
      ...(command === 'serve' && !isPreview && mode !== 'test' && endpoint.origin
        ? { 'import.meta.env.VITE_API_URL': JSON.stringify(endpoint.origin) }
        : {}),
    },
    plugins: [
      appAssociations(env),
      ...(env.VITE_APP_SURFACE
        ? []
        : [searchBuild(productionWebOrigin(env, command) || undefined)]),
      // The React and Tailwind plugins are both required for Make, even if
      // Tailwind is not being actively used – do not remove them
      react(),
      tailwindcss(),
      ...(documentPolicy
        ? [
            {
              name: 'r26-enforced-document-csp',
              transformIndexHtml: {
                order: 'post' as const,
                handler: (html: string) => injectWebCsp(html, documentPolicy),
              },
            },
          ]
        : []),
    ],
    resolve: {
      alias: [
        { find: '@', replacement: path.resolve(__dirname, './src') },
        // The shared contracts package is emitted as CommonJS for Nest, but
        // browser code must never execute that CommonJS barrel directly.
        // Resolve the web app to the TypeScript source barrel instead so Vite
        // handles it as native ESM in BOTH dev and production builds.
        {
          find: '@homeservicemarketplace/contracts/intake',
          replacement: path.resolve(__dirname, '../../packages/contracts/src/intake/index.ts'),
        },
        {
          find: '@homeservicemarketplace/contracts',
          replacement: path.resolve(__dirname, '../../packages/contracts/src/index.ts'),
        },
        // Leaflet 1.9 publishes ESM but its package main points at the full
        // CommonJS distribution. Resolve only the bare import so Vite can
        // remove unused map APIs; CSS/image subpaths retain their own assets.
        {
          find: /^leaflet$/,
          replacement: path.resolve(__dirname, 'node_modules/leaflet/dist/leaflet-src.esm.js'),
        },
      ],
    },
    // Seed the dependencies observed by the real cold-start scanner directly.
    // Scanning index.html walked the entire eagerly imported app before React
    // could be served (36.262s in the supplied Windows trace). An empty entries
    // list removes that up-front source scan, NOT dependency optimization.
    // Runtime discovery remains enabled for future/new imports not listed here.
    optimizeDeps: {
      entries: [],
      noDiscovery: false,
      include: [
        // Import analysis discovers the native adapters even in browser dev.
        // Pre-bundle them to avoid a full reload while filling the login form.
        '@aparajita/capacitor-secure-storage',
        '@capacitor/app',
        '@capacitor/camera',
        '@capacitor/core',
        '@capacitor/geolocation',
        '@capacitor/network',
        '@capacitor/push-notifications',
        '@revenuecat/purchases-capacitor',
        '@radix-ui/react-alert-dialog',
        '@radix-ui/react-dialog',
        '@radix-ui/react-label',
        '@radix-ui/react-progress',
        '@radix-ui/react-slot',
        '@radix-ui/react-tabs',
        '@tanstack/react-query',
        'axios',
        'class-variance-authority',
        'clsx',
        'leaflet',
        'lucide-react',
        'motion/react',
        'next-themes',
        'pdfjs-dist',
        'qrcode.react',
        'react',
        'react-dom/client',
        'react-leaflet',
        'react-router',
        'react-router/dom',
        'react/jsx-dev-runtime',
        'react/jsx-runtime',
        'recharts',
        'socket.io-client',
        'sonner',
        'tailwind-merge',
      ],
      // Preserve the browser ESM source boundary; never optimize the CJS barrel.
      exclude: ['@homeservicemarketplace/contracts'],
    },
    assetsInclude: ['**/*.svg', '**/*.csv'],
  };
});
