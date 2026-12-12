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

## Current-head visual review and icon correction

PR 281 CI run `48942265194`, job `150548524099`, produced artifact
`16606165959` with 106/108 passing Phase 5 cases. The two state-4 differences
were not blindly accepted: visual inspection showed the literal catalogue
value `paintbrush` overlapping the selection marker. The original component
treated every nonempty icon string as displayable text. The launch catalogue
uses emoji, but supported legacy/admin data also uses named icons such as
`wrench`, `zap` and `paintbrush`; earlier emoji-only tests did not cover that
distinction.

`ServiceSelectionIcon` now explicitly maps supported names to local SVGs.
One bounded pictograph with an optional presentation/skin-tone modifier and
the launch glyph `▣` remain displayable symbols. Unknown names, prototype keys,
markup, multiple emoji and unsupported ZWJ sequences receive the generic
wrench SVG. A ZWJ sequence is not presumed to be a supported single glyph:
independent Chromium review reproduced a 270 px-wide repeated wrench string
inside the former 44 px icon slot. The regression now rejects that input.
Named-icon tests assert the matching SVG class, so mapping every service to
the fallback cannot pass them. All 24 launch catalogue symbols remain covered.

The owner requested the icon-toggle redesign on 2026-12-12. Its independent,
hand-authored reference is now
`docs/provider-experience-v2/reference/provider-service-toggles-20261212.html`,
recorded as D5-03 in the Phase 5 deviation register. The historical prototype
is unchanged; only state 4 selects the new source. This is a new expected
design, not an exemption from comparison: the 0.005 pixel ceiling, viewport,
font pipeline, axes, copy and Axe rules stay intact. No application DOM is
serialized into the expected reference.

Corrected application screenshots were reviewed in English and Arabic before
the reference was accepted for engineering verification. The new comparison
ratios are EN `0.00008202697776157492` and AR `0.00009721715882853324`, with
clear icons and preserved RTL, button state and touch geometry. The reference
identity `SERVICE_TOGGLES_2026_12` is recorded in artifacts and required by the
ledger; stale evidence and real differences above 0.005 are rejected.

Focused component and Phase 5 evidence/registry tests pass **259 cases in 9
files**. Web and E2E TypeScript checks pass. The production bundle measurement
passes all **10 existing budgets** without changing a limit; the onboarding
increment is **69.4 KB Brotli** against its 75 KB ceiling. The original
historical-reference hash has a cross-platform regression guard.

The full combined-source Phase 5 run enumerated and executed all 108 cases:
106 passed, and only the separate state-3 phone redesign differed from its
older reference. This service change does not alter or waive that state.
The combined integration must rerun the complete gate after the independently
reviewed phone reference is incorporated. Required current-head CI remains
the merge gate.
