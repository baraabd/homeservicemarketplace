# R34 reconciliation runtime preparation — 2026-12-11

Status: source preparation in progress. Canonical G3 remains **BLOCKED**. Actual Stripe sandbox execution, authorized manual evidence, hosted acceptance, and the complete operator UI remain **NOT_RUN / pending**. No business policy, live money activation, release approval, role grant, or production deployment is implied by these changes.

## Implemented source

- Default-off `MONEY_RECONCILIATION_ENABLED` worker, registered in the real application/reporting/outbox composition. Sensitive operations use fresh database grants and active administrator membership. The three reconciliation capabilities are definitions without automatic admin grants.
- Authenticated official pinned Stripe SDK balance-transaction reads on the selected sandbox account, with account-response identity verification, approved currencies, at most 24 hours per closed window, 25 rows per page, 100 total provider/local pages, 10-second SDK request timeout and no network retry. Source calls happen outside database transactions.
- Existing durable windows, runs, observations, cases and decisions. Row leases, incrementing fences, DB time, immutable per-run receipts, global source observation deduplication, bounded provider cursors and local reverse scans. Late responses after lease loss cannot persist. Overlap does not increase counters twice.
- Comparisons preserve separate provider, confirmation, posting and subscription authorities. Exact minor units, original account binding, currency, full capture, independent provider operation identity, balanced authorized ledger accounts, activation and refund compensation are checked. Unsupported balance lines and unresolved outcomes remain explicit differences. Missing local-window evidence is a timing difference until settlement timing has approved authority.
- Preview hashes, optimistic case revisions, server-held submitted proposals, independent expiring checker approval, immutable decisions, audit records, authorized re-open and durable recheck scheduling. No command issues a payment, refund, payout, ledger repair or entitlement activation. Correction links must identify a separately posted reversal of the related posting.
- Additive v2 run/case/action contracts and optional v1 report provenance; `ExternalObservation` is an explicit subject, never a fake ledger ID. Strict old report verification accepts the full existing taxonomy and rejects unknown fields, malformed provenance and live scope.
- Read-only authenticated inspection CLI and bounded wire verifier. Both state that wire consistency does not establish external acceptance.

`MoneyCommand` receipts reuse the existing `hsm.money.v1` database envelope and key constraints; reconciliation payloads retain the additive `hsm.reconciliation.v2` wire version. Existing migration files and the Prisma model definitions remain unchanged. The forward migration `20261211120000_r34_external_observation_provenance` extends the closed exception subject list with `ExternalObservation`, requires its durable immutable observation, and binds case provenance to the source scope, fact digest and chosen time window. See `DATABASE_CI_CORRECTIONS.md` for the actual CI failure, correction and remaining execution requirement.

## Remaining acceptance work

1. The additive server-held proposal workflow and authority-derived currency/source/window choices are implemented. The operator UI and hosted lifecycle evidence are being integrated separately; see `API_HANDOFF.md`.
2. Operator UI integration, bilingual responsive/accessibility evidence, hosted provider exercise, and independently authorized manual-source ingestion. The service refuses to treat local manual-payment rows as an external statement.
3. Real PostgreSQL execution in the mandatory integration job. Local discovery with DB gate disabled is NOT execution or acceptance.
4. G3 approved pricing/refund policy and chosen sandbox account, real provider credentials, approved hosted target/source identity and documented operator acceptance remain external gates.

## Verification

First checkpoint: API scoped unit/reporting/authority/contract suites **359 passed** and reconciliation/R33 script suites **67 passed**. The additive follow-up adds proposal, currency/source and refund coverage; its historical exact counts are recorded in `LOCAL_VERIFICATION.json`. API and web TypeScript, strict ESLint and workspace database/contracts build passed at those checkpoints. The first real PostgreSQL CI run executed the original **10** cases: **5 passed / 5 failed**. The failures exposed the missing external-observation subject migration and an incomplete partial-refund fixture. The corrected PostgreSQL suite now authors **12** cases, and the dedicated browser suite collects **4** cases. Neither corrected suite has executed locally because this executor has no PostgreSQL server or Docker. Exact-commit CI must execute all cases without skips before merge; discovery is not execution or acceptance.

The DB suite uses a separately created disposable database with all real migrations/triggers and real permission/audit/outbox/domain services. Only the authenticated Stripe SDK transport is a controlled contract double. It exercises no real provider or financial system. The existing CI full API integration job runs this suite under `RUN_DB_INTEGRATION=1`; its non-skipped case results must be inspected. Browser mock CI excludes R34; a real API job must explicitly select the file.

## Inspection

```sh
node scripts/production/reconciliation/inspect.cjs --api-url https://api.example.test/v1 --credential-file /private/operator.json
node scripts/production/reconciliation/inspect.cjs --api-url https://api.example.test/v1 --credential-file /private/operator.json --run-id RUN_ID
node scripts/production/reconciliation/verify-reconciliation.cjs captured-run.json
```

Credentials use the existing owner-only, non-symlink credential reader. Inspection uses only GET, requires HTTPS except literal loopback, refuses disabled TLS verification, does not follow redirects, has bounded responses and emits no credential or raw error data. Evidence files contain scoped internal financial identifiers and belong in approved access-controlled storage.

## Rollback and retention

Turn the rollout switch off to stop new claims and decisions. Preserve all durable rows, immutable evidence, decisions and command receipts. No migration rollback, data truncation or financial correction is a rollback method. A worker already reading a provider rechecks enablement and its lease before persistence. Pending rechecks remain durable outbox work; investigate and explicitly replay any dead letters after restoring authorized dependencies.

## Source references

- [Stripe list balance transactions](https://docs.stripe.com/api/balance_transactions/list?api-version=2026-09-30.endive)
- [Stripe balance transaction object](https://docs.stripe.com/api/balance_transactions/object?api-version=2026-09-30.endive)
- [Stripe expanding list objects](https://docs.stripe.com/api/expanding_objects)
- Existing `docs/money/RECONCILIATION.md`, R34 implementation/acceptance documents, frozen v2 contracts, and `20261024120000_g3_financial_integration` database foundation.

SDK/API versions remain the accepted existing pins. No test provider configuration or synthetic fixture is an approved commercial plan or policy.
