# R34 API and UI handoff

The contract is `hsm.reconciliation.v2`; the route prefix is `/v1/money/reconciliation`. Existing `/v1/money/operations` v1 reads remain compatible, with optional operation/window provenance and the explicit `ExternalObservation` subject. All routes require an active administrator, current capability, and private/no-store responses. Browser mutations retain the application's real cookie/CSRF controls.

| Method and suffix              | Request                                                                            | Response                                  | Current capability             |
| ------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------ |
| GET `runs`                     | none                                                                               | `FinancialReconciliationRunsV2`           | `money:review:read`            |
| GET `runs/:id`                 | none                                                                               | `FinancialReconciliationRunV2`            | `money:review:read`            |
| POST `runs`                    | `FinancialReconciliationRunRequestV2`                                              | run                                       | `money:reconciliation:run`     |
| GET `exceptions/:id`           | none                                                                               | `FinancialReconciliationCaseV2`           | `money:review:read`            |
| POST `decisions`               | `FinancialReconciliationActionRequestV2`                                           | `FinancialReconciliationActionResultV2`   | `money:reconciliation:review`  |
| POST `proposals`               | `FinancialReconciliationProposalRequestV2`                                         | `FinancialReconciliationProposalV2`       | `money:reconciliation:review`  |
| GET `proposals/:id`            | none                                                                               | proposal                                  | `money:review:read`            |
| GET `exceptions/:id/proposals` | optional `beforeRevision`                                                          | `FinancialReconciliationProposalsV2`      | `money:review:read`            |
| POST `proposals/:id/approval`  | `FinancialReconciliationProposalApprovalRequestV2`                                 | `FinancialReconciliationApprovalResultV2` | `money:reconciliation:approve` |
| POST `approvals`               | explicit `FinancialReconciliationApprovalRequestV2`, including stored `proposalId` | approval result                           | `money:reconciliation:approve` |

## Run input authority

`runs` provides `allowedCurrencies`, an opaque `source.id` with fixed `STRIPE_SANDBOX` kind and `SANDBOX` mode, and `windowPolicy.maxWindowSeconds=86400` / `latestEndAt` from database time. The UI must choose only these currencies, send the observed `expectedSourceId`, and use UTC second-aligned timestamps with `startsAt < endsAt <= latestEndAt`. No free-form account selection, currency invention, price or money amount is accepted. Missing source configuration returns no source/currency choices and `canRun=false`. Changing the configured source while a form is open returns `RECONCILIATION_SOURCE_CHANGED`.

A run's `COMPLETED` state describes finished comparison, including runs with differences. Only zero unmatched observations and complete source evidence yield `AVAILABLE`; it is scoped to the displayed sandbox window and currency. It does not approve G3, live rails, financial policy or the launch. Unsupported manual-source authority stays unavailable.

## Maker and checker

1. The maker previews an allowed action with the current case revision, a stable 16–128-character `[A-Za-z0-9_-]` execution key, `dryRun=true`, `payloadHash=null`, and `approvalDecisionId=null`. The server returns the canonical hash without writing anything.
2. For `ACKNOWLEDGE`, `REQUEST_RECHECK` or `REOPEN`, execute that exact proposal with `dryRun=false` and the returned hash. A client must not add a checker receipt to these actions.
3. For `RESOLVE`, the maker explicitly submits the exact preview through `POST proposals`, changing only `dryRun=false` and `payloadHash` to the server hash, retaining `approvalDecisionId=null`. Submission has its own stable idempotency key. The server stores an immutable receipt; the checker retrieves it from the case's proposal list. No raw JSON transfer is needed.
4. A different authenticated checker approves the server proposal ID. The server derives and validates its maker, payload/hash, current revision, correction reference and expiry; client assertions do not establish another person's approval. Both people must retain current active admin status and the respective capability.
5. The maker reads the proposal, then executes its stored action through `POST decisions` with the returned `approvalDecisionId`. Exact retries retain the original execution key and payload. The committed decision is immutable and is returned on an authorized exact replay.

The proposal lasts 15 minutes; the checker approval cannot outlive it. A proposal can be `PENDING_APPROVAL`, `APPROVED`, `EXPIRED`, `STALE`, `ACCEPTED`, or `APPROVAL_REVOKED`. `canApprove` and `canExecute` are current server decisions, not local role assumptions. The checker cannot execute on the maker's behalf, and the maker cannot self-approve even if granted both capabilities.

There is one immutable proposal per case revision and one immutable checker approval per proposal. A changed, expired or revoked proposal is superseded by an explicit new reviewed case revision (acknowledge or recheck), then a fresh preview and submission. No historical receipt or decision is replaced. Proposal listing uses direct unique-key lookups for up to 25 case revisions; `nextBeforeRevision` continues older history without scanning arbitrary JSON.

A `409` revision/hash/source/idempotency conflict requires reloading the current authority; it never proves a payment or a correction. After a network-uncertain command response, preserve the exact payload/key and offer an explicit identical retry or read the stored receipt. Never silently issue a different execution key.

## Verification boundaries

The default-off real-stack smoke file and its Playwright configuration exclusion transferred to the frontend writer after checkpoint `42f41ec6`. The frontend writer owns subsequent UI, bilingual/accessibility/viewport and browser lifecycle evidence. This backend work does not claim that those checks ran. Database/SDK contract doubles prove source logic only; genuine Stripe and hosted acceptance remain separate mandatory evidence.
