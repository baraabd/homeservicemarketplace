# PROVIDER-UX-01 — Service selection buttons

## Goal and scope

The provider chooses services through icon buttons with a clear selected/unselected state. The catalog remains the source of service IDs, labels, icons and selectable leaves. This task changes presentation and accessibility; it does not grant service approval.

## Delivered behavior

- Two-column, Arabic RTL-compatible service cards with catalog icons, a visible check mark, and `aria-pressed=true/false` on native buttons.
- Native Enter, Space and touch interaction; stable accessible names and separately associated moderation information.
- Live selected-count feedback and an explanation when the configured ceiling is reached. Removing a selection remains possible at the ceiling.
- Existing search, pending-intention autosave, catalog IDs, primary service and retired/rejected specialty explanations remain intact.
- Persisted-field browser acceptance now reads button state rather than a removed checkbox element.

## Acceptance and evidence

The combined services/phone regression run passed 178 tests across 7 Vitest files. It includes catalog identity, rapid selection before save, removal, configured limits, moderation states and form routing. Web and browser-test TypeScript checks, scoped ESLint and the production Vite build passed on Node 24.21.0 / pnpm 10.32.1.

The combined services/phone browser suite passed all 28 cases on the actual production build in Chromium 158.0.8127.0. Coverage includes native Enter/Space activation, focus retention, Arabic rendering, 320px/430px overflow, touch targets and catalog identity across provider/customer flows. Existing pinned font assets are served by the browser test harness, with font availability asserted; web security remains enabled. The initial local browser/CDN installation problem was resolved through separate test tooling. Required exact-head CI remains the merge gate; no skip or gate exemption was added.

## API and rollout

No schema, migration, API or feature-flag change. Existing `SPECIALTIES` autosave payloads remain unchanged. Review source through its own PR; rollback is an ordinary source revert.
