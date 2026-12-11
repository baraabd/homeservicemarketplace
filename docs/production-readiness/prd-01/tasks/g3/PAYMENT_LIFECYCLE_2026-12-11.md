# G3 payment session and Payment Element lifecycle repair

Status: **local regression checks passed; G3 acceptance remains BLOCKED**.

Base source: `83989c484dae4c53b0fce96735bb29738559b3d9`.
Task date: 2026-12-11. Toolchain: Node 24.21.0 and pnpm 10.32.1.

## Problems and changes

The session API checked that a payment attempt was `STARTED` before calling
Stripe, then discarded the attempt status read after that call. Collection
dispatch can mark an attempt `FAILED` while its intent is still `PROCESSING`.
A delayed Stripe response could therefore expose a client secret for an attempt
that was no longer payable. The API now requires the fresh attempt to remain
`STARTED` before exposing a secret. A fresh, authorized `SUCCEEDED` intent still
returns `CONFIRMED` with no client secret or publishable key.

The purchase component recreated Payment Element when the language changed but
retained readiness from the old element. It also retained readiness after an
element load error, and silently ignored an unavailable SDK. Readiness now
belongs to the exact session/language element context. Replacing the context
disables confirmation immediately, until the new element emits `ready`.
Load errors invalidate readiness and report the existing localized failure
message. An unavailable SDK reports that same failure. Events and delayed SDK
responses belonging to a disposed element remain ignored.

The regression tests preserve the original intent and attempt through language
changes and recovery. A successful Stripe.js response is followed by the same
server session read; it does not activate a subscription or offer another
purchase while the server still reports a pending result.

## Reproduction and verification

New tests were run against the unchanged application files before the fixes.

| Check                                      | Before repair           | After repair                       |
| ------------------------------------------ | ----------------------- | ---------------------------------- |
| API Stripe session suite                   | 14 passed, 3 failed     | 17 passed, 0 failed                |
| New Payment Element lifecycle suite        | 2 passed, 4 failed      | 6 passed, 0 failed                 |
| All subscription component/API/copy suites | Not run in the RED step | 67 passed across 7 files, 0 failed |

There were no skipped tests in those runs. The failures reproduced lost attempt
authority after provider I/O, both language-remount directions, readiness after
`loaderror`, and missing feedback when the SDK returned `null`.

The sanitized verification record lists the executed commands, source file
digests and reporter-derived results. Its scope is **local unit/component
regression evidence**. HTTP and Stripe.js are doubled; no real external payment,
database acceptance, hosted browser acceptance, or production readiness is
claimed. The test runner emits an existing `ts-jest` configuration deprecation
warning; this change does not modify that configuration.

## Remaining acceptance inputs

The authoritative G3 requirements and real external runner remain in
`docs/production-readiness/post-r18/gates/g3/SANDBOX_RUNBOOK.md` and
`scripts/production/stripe-sandbox/verify-external.cjs`. This repair does not
replace their evidence or change `SOURCE_MANIFEST.json`.

Required owner/operator inputs still include the selected Stripe sandbox,
approved immutable plan version and entitlements, price/currency/interval,
refund window and reasons, partial-refund and reviewer-separation rules,
effective policy dates, and the explicit `SUSPEND_SUBSCRIPTION` or
`CANCEL_SUBSCRIPTION` consequence. Account configuration and authentic webhook
secrets belong in the authorized secret configuration, not this document.

No prices, approvals, policy defaults, provider account settings, SDK versions,
schema changes, or acceptance decisions are introduced here. The real sandbox
exercise, official Payment Element browser acceptance, integrated R30–R33
evidence, final-source checks and the remaining G3 evidence must still pass.
