# PROVIDER-UX-03 — Keep application startup independent of the font service

## Observed failure and scope

Browser verification exposed a production startup failure when Google Fonts could not be reached. The application bootstrap stylesheet imported remote CSS from `fonts.googleapis.com`. A failed import caused Vite's stylesheet preload to reject, so `main.tsx` displayed the application startup error before any onboarding screen could render. A typography dependency was therefore able to interrupt the whole provider journey.

This task removes that external startup dependency while preserving the existing typography. It is separate from the media-service outage and from browser-extension console messages.

## Delivered behavior

- Cairo and Inter are bundled and served from the application's own origin. All existing weights from 300 through 900, Unicode ranges, family names and `font-display: swap` behavior remain unchanged.
- The ten WOFF2 files are byte-for-byte copies of the repository's existing pinned font assets. Their source URLs, sizes and SHA-256 hashes are recorded in `apps/web/src/assets/fonts/manifest.json`; no font binary was modified.
- Vite fingerprints the files as normal production assets. No external font CSS request is made during startup, and a failed individual font download leaves the application usable with fallback typography.
- The full original Cairo and Inter SIL Open Font License texts are shipped under `/licenses/fonts/`. Their upstream sources are [Cairo](https://github.com/google/fonts/blob/main/ofl/cairo/OFL.txt) and [Inter](https://github.com/google/fonts/blob/main/ofl/inter/OFL.txt).

## Acceptance and evidence

The production build passed on Node 24.21.0 / pnpm 10.32.1. The browser-test TypeScript gate, scoped ESLint and `git diff --check` passed.

The production browser run passed **31 of 31 cases** in Chromium 158.0.8127.0:

- English and Arabic startup with both Google Fonts hosts explicitly blocked; no requests reached either host, the provider application entry remained visible, and every existing font weight loaded from the application origin.
- Arabic startup with local WOFF2 requests deliberately failed; the application remained usable and did not display the startup error.
- All 28 service/phone cases, including Arabic national-number entry, immutable verified phones, keyboard service selection, actual image processing and 320px/430px layouts.

The browser uses an external local-runtime configuration pointing to the available Chromium executable; browser web security remains enabled. No required CI check, application authorization rule or test assertion was disabled. The original remote-font failure was observed before this change; the new failure-injection cases exercise the production build without the font interception helper used by legacy UI tests.

## Rollout

No database, API, authentication, deployment setting or package dependency changes. The production artifact includes the fonts and licenses automatically. Existing required CI gates remain the merge requirement; rollback is an ordinary source revert.
