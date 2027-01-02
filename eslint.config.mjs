import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import eslintConfigPrettier from 'eslint-config-prettier';

const transportMessage =
  'Use the monitored API or realtime client. Register and test new direct transports in their adapter.';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.native/**',
      '**/build/**',
      '**/coverage/**',
      '**/.turbo/**',
      '**/.next/**',
      '**/generated/**',
      '**/*.d.ts',
      // Sprint 09B.29 — build outputs that live beside `dist` rather than in
      // it, because two Playwright configurations must not share one output
      // directory. `**/dist/**` does not cover them, and without these the
      // web package linted its own minified bundle: 4,034 errors in generated
      // code, which buries the 35 real warnings the gate exists to watch.
      '**/dist-realapi/**',
      '**/dist-phase2-e2e/**',
      // Phase 3 adds three more, for the same reason: proving a BUILD-TIME
      // feature flag needs two web bundles that cannot overwrite each other,
      // and the API serving them cannot share an output with either the
      // developer's watcher or the still-running Phase 2 build.
      '**/dist-phase3-e2e/**',
      '**/dist-phase3-v2/**',
      '**/dist-phase3-v1/**',
      // Sprint 09B.29 Phase 5B — Playwright's own output, for the third time
      // the same reason. These are gitignored but were never ignored HERE, and
      // the two lists are read by different tools: run any browser suite and
      // then lint, and eslint parses the trace viewer's minified CodeMirror
      // bundle — 3,664 errors, none of them in this repository's code.
      //
      // CI never saw it because lint runs before any browser job, so the only
      // person this ever hit was whoever ran the suite locally and then tried
      // to lint. That is a worse place to leave a trap than CI.
      '**/playwright-report/**',
      '**/test-results/**',
      // Third-party assets vendored byte-for-byte so the visual gate is
      // deterministic (lucide, floating-ui, the font stylesheet). They are
      // pinned upstream builds recorded with SHA-256 in `manifest.json`;
      // linting them would report on code this repository must not edit.
      'apps/web/e2e/assets/vendor/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  eslintConfigPrettier,

  {
    // Sprint 09B.29 — Node scripts under `e2e/` that carry in-page callbacks.
    //
    // `diff-regions.mjs` runs in Node but its comparison body is handed to
    // `page.evaluate()` and executes in Chromium, so `document` and `Image`
    // are legitimately in scope there. Node globals stay available because the
    // script's own body reads files and argv.
    files: ['apps/web/e2e/**/*.mjs'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },

  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,

      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-unused-expressions': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': false,
          'ts-expect-error': 'allow-with-description',
        },
      ],

      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/static-components': 'warn',
      'react-hooks/exhaustive-deps': 'warn',

      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },

  // Keep the incident observers on the path of future app requests.
  // Startup and guest event reporting omit cookies and page headers.
  // Their isolated transports never trigger recursive incident reports.
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: [
      '**/*.test.{ts,tsx}',
      '**/__tests__/**',
      'apps/web/src/lib/api.ts',
      'apps/web/src/lib/media-api.ts',
      'apps/web/src/lib/signed-upload.ts',
      'apps/web/src/lib/reverse-geocode.ts',
      'apps/web/src/lib/realtime/socket-client.ts',
      'apps/web/src/lib/voice/voice-media.ts',
      'apps/web/src/lib/technical/technical-startup.ts',
      'apps/web/src/lib/startup-policy.ts',
      'apps/web/src/lib/seeker/guest-funnel.ts',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          checkGlobalObject: true,
          globals: ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'RTCPeerConnection'].map(
            (name) => ({ name, message: transportMessage }),
          ),
        },
      ],
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'axios',
              importNames: ['default', 'Axios', 'create', 'request'],
              message: transportMessage,
            },
            { name: 'socket.io-client', allowTypeImports: true, message: transportMessage },
          ],
        },
      ],
    },
  },

  {
    files: ['apps/api/**/*.ts', 'packages/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-unused-expressions': 'error',
    },
  },

  // CommonJS config files (jest.config.cjs, etc.) — Node globals,
  // no TS type-checking rules apply. .cjs files legitimately use
  // require() so the TS-eslint rule that bans require imports is
  // disabled for this glob.
  {
    files: ['**/*.{js,cjs,mjs}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
