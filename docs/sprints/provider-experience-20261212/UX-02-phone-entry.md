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
