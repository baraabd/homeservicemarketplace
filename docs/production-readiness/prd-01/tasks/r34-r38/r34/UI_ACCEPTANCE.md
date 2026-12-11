# R34 administrator reconciliation workspace

## Delivery boundary

Prepared on 2026-12-11 in Product Feature Mode, against the backend contract
checkpoint `ce22bee536407e693ff92b016fe464954d8f7e2d`, normally integrated in
`3def2f887ed099d169bc648e37704e51ee023a9a`. The existing administration route and
design tokens remain the foundation. This document records source preparation;
it is not financial, hosted, visual, or production acceptance. The canonical G3
decision remains unchanged.

The existing route `/admin/financial-operations` now offers Records and reports
and Reconciliation. Its shareable reconciliation location is
`/admin/financial-operations?workspace=reconciliation`. The same administrator
route guard applies. Fresh server permissions control reads and every command;
the navigation itself confers no capability.

## Delivered behavior

- The workspace reads the actual reconciliation runs, current window status,
  exceptions, case revisions, immutable decisions, and stored proposals. A
  completed run can still contain unmatched observations. A verified status is
  explicitly limited to its sandbox currency and window.
- Starting a comparison uses only the configured source identity and currencies
  returned by the API. Input is a closed, second-aligned UTC window bounded by
  the server's maximum duration and latest end. There is no account override,
  invented balance, or arbitrary currency entry.
- A maker checks the exact action before executing. Resolution is submitted as
  an immutable server-held proposal, read by an independent checker, and executed
  by its original maker after approval. No JSON copying or client-supplied maker
  identity is used. Both UI and server reject self-approval.
- A transport failure retains the original command and idempotency key for an
  explicit identical retry. Conflicts require a fresh read and preview. Private
  state is scoped to the current user, aborts on identity changes, and disappears
  on a fresh permission denial. The UI never infers monetary success from a
  submitted request or a mismatched response.
- Expired, stale, and revoked proposals remain visible as historical receipts.
  The operator is told that an authorized acknowledge or recheck must advance the
  case revision before a replacement proposal can be submitted.
- Arabic and English use the existing language provider, logical layout
  direction, semantic controls, focus management, touch target sizes, and design
  tokens. Changing language within a review preserves entered fields.

The server rollout flag is `MONEY_RECONCILIATION_ENABLED`, default off. This
client creates no alternative flag or policy override. Starting a run also
requires approved sandbox provider configuration, an available source, and the
current run permission. Review, approval, and execution require their separate
current grants. See `API_HANDOFF.md` for the authoritative route and expiry
semantics. Disabling the server flag stops commands without deleting historical
evidence. Reverting this frontend extension removes its entry point while the
existing reports remain available; it is not a database rollback procedure.

## Local verification performed

All commands below used the repository's Node 24.21.0 and pnpm 10.32.1 pins.

| Check                                                                                                                                                                         | Result                                   | Scope                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm --filter @homeservicemarketplace/web exec vitest run src/app/features/reconciliation src/app/features/financial-operations --reporter=dot`                              | 91 passed, 0 failed, 0 skipped; 13 files | Component, command identity, response identity, transport, date boundaries, and existing financial reporting regressions. HTTP doubles are explicitly named. |
| `pnpm --filter @homeservicemarketplace/web typecheck:e2e`                                                                                                                     | Exit 0                                   | Existing and new real API spec type compatibility.                                                                                                           |
| ESLint on all changed frontend, config, and browser files with `--max-warnings=0`                                                                                             | Exit 0                                   | No lint warnings.                                                                                                                                            |
| `VITE_API_URL=http://127.0.0.1:4010 pnpm --filter @homeservicemarketplace/web build`                                                                                          | Exit 0                                   | Regenerated contracts, TypeScript build, and production Vite bundle. Vite retains its existing large-chunk advisory; its limit was not relaxed.              |
| `actionlint .github/workflows/reconciliation-acceptance.yml`                                                                                                                  | Exit 0                                   | Workflow syntax and contexts, actionlint 1.7.12.                                                                                                             |
| `R34_ACCEPTANCE_SCOPE=isolated-ci E2E_REAL_API=http://127.0.0.1:4010 pnpm --filter @homeservicemarketplace/web exec playwright test --config playwright.r34.config.ts --list` | Exactly 4 tests collected                | Collection only; no browser test executed.                                                                                                                   |

## Dedicated real API CI path

`reconciliation-acceptance.yml` builds API and web from one checked-out source
revision, creates fresh PostgreSQL, Redis and Mailpit services, applies actual
migrations, and starts the mounted API. The browser build explicitly points to
that loopback API. The shared email fixture accepts only the dedicated,
GitHub-hosted CI scope and exact disposable database. No user's local or hosted
database is addressed.

The workflow requires all ten isolated PostgreSQL integration cases and exactly
four Playwright journeys, with zero skipped, failed or retried tests:

1. The actual administrator route in both languages and widths 320, 390, 430,
   768, 1024 and 1440; keyboard dialog operation and focus return; retained fields
   across language changes; an accessibility scan; 200% zoom and narrow dark mode.
2. Genuine maker and checker logins, a side-effect-free preview, immutable proposal
   submission, rejected self-approval, independent approval, original-maker
   execution, persisted history after reload, and identical replay without a
   second decision or ledger transaction.
3. Anonymous, professional and customer rejection at the mounted administrator
   reconciliation endpoints.
4. Revocation of the current read grant during the same authenticated browser
   session, followed by removal of private workspace and case content.

Browser case/window rows are deliberately synthetic, inserted only after the
disposable fixture guard. The independent provider source is unavailable and
`MONEY_STRIPE_SANDBOX_JSON` is empty. The PostgreSQL suite uses controlled SDK
transport with real database invariants. Neither suite constitutes a real
Stripe request, reconciliation statement, financial policy approval, or G3 pass.

The dedicated spec is unconditionally excluded from the general Playwright
configuration so it cannot silently run against an unrelated API. The workflow
retains numeric summaries and explicitly captured synthetic-data screenshots.
It does not publish authentication state, cookies, traces, API logs, credentials,
or the raw browser result payload.

## Acceptance still required

| Evidence                                                                           | Status at this source checkpoint                                                         |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Dedicated ten-case PostgreSQL CI run on the published candidate                    | NOT_RUN locally; pending genuine CI execution                                            |
| Four actual API browser journeys                                                   | NOT_RUN locally; pending genuine CI execution                                            |
| Inspection of generated language, size, focus, theme and zoom screenshots          | NOT_RUN; no screenshot or visual acceptance is claimed                                   |
| Provider-enabled start-comparison screen against an approved Stripe sandbox source | NOT_RUN; requires the approved provider configuration and independent statement evidence |
| Hosted API and frontend built from the same accepted candidate                     | NOT_RUN; release/source alignment and hosted acceptance remain separate gates            |
| Financial policy, refund/subscription decision and G3 approval                     | BLOCKED by their independent owner/provider evidence; unchanged by this task             |

This preparation does not certify other administrator, professional, or customer
journeys, a backup restoration, a deployment, or a full production release. The
release collector must consume independently accepted evidence for each gate.
