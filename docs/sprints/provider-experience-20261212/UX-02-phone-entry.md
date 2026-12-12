# PROVIDER-UX-02 — Phone country and calling-code entry

## Goal and scope

Make phone entry practical for providers who do not know international notation, while preserving the verified sign-in phone as the account's authoritative identity.

## Delivered behavior

- Reuses the existing localized country selector, searchable country names and local flag assets.
- Selecting a phone country displays and adds its calling code. Providers enter national digits; country-specific national trunk zeroes are normalized without dropping Italy's significant zero.
- Accepts Arabic/Persian digits and pasted international numbers, including surrounding RTL formatting marks. A coherent country/number callback avoids saving an old national number under a newly detected international prefix.
- The selected work country suggests a phone country only for a new empty phone field. It never rewrites an existing or verified phone.
- An authenticated, verified sign-in phone remains read-only, populated from `/me` even when the draft is stale. The UI explains that changing the work location does not change this phone identity.
- Canonical E.164 values are sent through the existing versioned IDENTITY autosave. Invalid input stays local with an associated inline message. Verification is neither claimed nor synthesized for entered contact values.

## Acceptance and evidence

The combined services/phone regression run passed 178 tests across 7 Vitest files, including Syria/Saudi Arabia/Sweden/Italy national entry, localized digits, pasted international numbers, account restoration, stale-draft precedence, immutability and correction-link focus. Existing shared sign-in phone tests also passed. Web and browser-test TypeScript checks, scoped ESLint and production Vite build passed on Node 24.21.0 / pnpm 10.32.1.

The combined services/phone browser suite passed all 28 cases on the production build in Chromium 158.0.8127.0. Cases cover Arabic country selection and saved values, verified-phone locking, keyboard focus, 44px controls, actual canvas uploads and narrow-screen overflow. The browser test harness serves the existing pinned fonts and asserts their availability; web security remains enabled. Required exact-head CI remains the merge gate.

## API and rollout

No database, API authentication, role or phone-verification changes. Optional shared input props preserve existing auth callers. No new dependency. Review through a separate task PR; rollback is an ordinary source revert.

## R27 performance regression follow-up

The exact phone PR graph initially measured 78,494 Brotli bytes (76.654 KiB) for the provider-onboarding route, exceeding its unchanged 75 KiB ceiling. Its eager basic-details import made every onboarding route download the photo pipeline and editable phone-country controls.

The basic-details form now loads at its existing task route boundary. The onboarding shell, navigation, correction-focus observer and autosave coordinator remain mounted. Local loading feedback is translated and announced; a failed task chunk offers the established reload action while leaving the return-to-tasks action usable. Phone parsing, country selection, verified identity and save contracts are unchanged.

Using the unchanged R27 `bundle-report.mjs` and `check-budgets.mjs` tools, the repaired graph measured 65.385 KiB for provider onboarding; all 10 bundle checks passed. Auth remained under its separate 20 KiB ceiling (19.947 KiB), and the shell remained under 185 KiB (182.6 KiB). No budget, measurement harness, dependency, compression setting or feature coverage changed.

Focused regression checks passed 121 tests across five Vitest files. The production Chromium matrix passed 96 cases across desktop, tablet and mobile, including English/Arabic delayed and failed task downloads, deferred correction-link focus, national/localized phone input, immutable verified phones, keyboard interaction, canvas uploads and overflow. Web and E2E TypeScript, scoped ESLint and the production build passed. These browser scenarios use explicit API fixtures; they do not substitute for real-service authorization and persistence gates.

The R08 real-service negative fixture now uses a genuinely too-short phone (`12`). National notation is intentionally accepted by the new UX, so the former `0944 123` fixture no longer represented invalid input. The test explicitly observes that no IDENTITY PATCH is issued and still checks unchanged draft version and stored phone. The full R08 real-service lane remains an exact-head CI gate.

## Phase 5 reference review for the requested phone design

PR282's visual gate passed 104 of 108 cases before the new references were
recorded. The four differences were the two requested service-button states
and the two basic-details phone states; other visual, responsive and
accessibility cases passed. Review of the exact EN/AR basics captures in artifact
`16606560938` confirmed that the new country/calling-code card, search control,
telephone direction, field sizing and instructions implement the owner's
2026-12-12 request without overlapping controls or horizontal overflow.

The canonical fixture's existing national number has no recorded phone country.
Its explicit country choice is preserved. No number is reinterpreted from the
work country or language to make a picture match, and no production behavior is
changed by this acceptance update.

`reference/provider-phone-entry-20261212.html` is a separate, hand-authored
state-3 design source under D5-04 in the Phase 5 deviation register. It imports
neither application components/CSS nor captured React DOM. The historical
prototype remains byte-for-byte unchanged, and the service reference introduced
by D5-03 still applies only to state 4. Both new references use the existing
font/icon assets and capture geometry.

The evidence ledger now records and requires `PHONE_ENTRY_2026_12` for state 3.
It independently recomputes pixel differences and retains the **0.005** ceiling,
copy checks, full axe scan and responsive requirements. Regressions reject
missing or stale reference identities, an identity belonging to the service
design, and a real difference above the ceiling. State 3 receives no semantic
exemption from pixel comparison.

### Measured validation

On Node 24.21.0 / pnpm 10.32.1, the exact published phone source plus the reviewed
service fix and this reference update passed:

- **108/108** real Chromium Phase 5 reference, responsive and canonical
  visual/accessibility cases across all 18 states and both languages.
- **133** evidence-ledger and reference regression cases across three Vitest
  files, including historical-source preservation and forged/stale reference
  rejection.
- Production build, web and E2E TypeScript checks, scoped ESLint and diff checks.

State-3 measured ratios are EN **0.00025823307813829143** and AR
**0.00027038522299185805**, with the original **0.005** ceiling. The complete
Phase 5 evidence run is `phase5-94919456-7b8d-43e7-b794-daa7ef419662`.
The independent reference preserves its declared photo-caption weight when the
shared historical harness resets inherited text weights.

These are controlled-fixture UI comparisons. Existing phone normalization,
verified identity and real-API assertions remain active, and publication starts
fresh acceptance checks on each exact remote head. No release or merge is
claimed by this local evidence.
