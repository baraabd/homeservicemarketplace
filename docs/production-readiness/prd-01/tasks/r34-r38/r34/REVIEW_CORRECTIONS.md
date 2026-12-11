# R34 source review corrections — 2026-12-11

These corrections address the payment comparison and historical-exception defects
found in review of PR #272, and harden the decision boundary identified by
CodeQL alert #51. They do not establish financial, hosted or production acceptance.

## Corrected behavior

- Collection reconciliation uses the same economic identity as
  `MoneyCommandService.processExternalEvent`: the canonical digest of adapter,
  mode, provider account and provider confirmation, with the existing `r24c_`
  prefix. A pure shared builder preserves the existing activation and idempotency
  identities. A raw provider ID or a digest for another account is not a match.
- Inspection first reads the existing authorized financial-report detail. Its
  server-owned `operation` identifies an R34 case. Historical exceptions without
  a case display localized read-only details; they do not request nonexistent
  case/proposal routes or offer decision actions. A 401/403 hides the private view.
- A closed, frozen server policy now binds each permitted decision to its
  authorization requirement, recorded action, resolution effect and recheck
  effect. The mutation path does not separately trust the request's action for
  these decisions. Resolution retains its submitted proposal, independent current
  checker, exact payload, revision and expiry checks. Other actions keep their
  existing review capability; no role receives new grants.

The previous action enum already rejected unknown values. No successful forged
resolution was demonstrated. The policy change makes the authorization/effect
binding explicit; a new CodeQL run is required before claiming alert closure.
No suppression, scanner exclusion or relaxed authorization was added.

## Local evidence

Toolchain: Node 24.21.0 and pnpm 10.32.1.

The payment tests were first run against the previous comparison. Three failed:
the canonical fixture and a confirmation actually produced by the real
`processExternalEvent` method were incorrectly unmatched, while a raw provider ID
was incorrectly accepted. After the shared-identity correction, all passed.

The joined UI test first failed all three new historical/authorization cases.
After the authoritative read-only inspection change, all passed. The regression
also checks Arabic text and the absence of mutation requests and nonexistent
case/proposal requests.

Validation on the corrected source:

| Check                                                                                 | Result                             |
| ------------------------------------------------------------------------------------- | ---------------------------------- |
| Eight adjacent API suites, including command processing, reconciliation and reporting | 206 passed; zero failed or skipped |
| Seven reconciliation UI suites                                                        | 36 passed; zero failed or skipped  |
| API TypeScript check                                                                  | Passed                             |
| Web TypeScript build                                                                  | Passed                             |
| Strict ESLint on all nine changed source/test files                                   | Passed                             |

Focused decision tests cover forged and prototype-like action values, forged
policy fields, non-resolution actions with misleading reason codes, stale
resolution previews, receipts attached to other actions, the fixed reopen
effect, and the existing revoked-checker, same-person and expiry rejections.

The source checkpoint is completed only after API TypeScript, formatting,
normal commit hooks and the committed-tree secret scan also pass. The publication
handoff records those exact outcomes and the commit SHA.

## Owned paths and remaining evidence

This correction owns `money-command.service.ts` and its spec only for the pure
confirmation identity extraction and regression; `reconciliation.service.ts`
and its spec; `reconciliation-exception.service.ts` and its spec;
`ReconciliationWorkspace.tsx` and its test; `reconciliation.copy.ts`; and this note.

The forward migration and real database/browser fixtures were committed
separately in `14d95b7f`. This correction does not rewrite that migration, the
historical financial guards, schema, contracts, provider configuration, policy
approvals, prices or canonical gate records.

Real PostgreSQL and browser acceptance remain subject to the existing CI gates.
No local PostgreSQL server or hosted Stripe run was used for these component
tests. Fresh PR checks, including CodeQL, must pass before merge. Canonical G3
remains **BLOCKED**; real provider and hosted acceptance remain **NOT_RUN**.
