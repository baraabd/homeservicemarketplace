# R34 database CI corrections — 2026-12-11

Status: source correction awaiting exact-commit real-service CI. G3 remains **BLOCKED**. Local PostgreSQL and browser execution remain **NOT_RUN**. No provider, hosted, production, recovery or financial acceptance is implied.

## Demonstrated failure

PR 272's first dedicated real PostgreSQL run, `48761245342` / job `149901442456`, executed 10 cases: 5 passed and 5 failed. Four failed because the existing closed `MoneyReconciliationException_subject_type` constraint rejected the runtime's new `ExternalObservation` subject. The partial-refund case failed the existing G1 guard, which requires the compensating posting's external reference to identify the refund. Main CI job `149913705541` also rejected an outdated seed test expectation that omitted the three newly defined, ungranted reconciliation capabilities.

## Forward compatibility and preservation

New migration: `20261211120000_r34_external_observation_provenance`.

SHA-256 of `migration.sql`: `a2d8164d97b2b5781e14850b0b692a9b9eefbc5a5209fa11015d5893717ff3a7`.

The migration preserves all four original subject types and adds exactly `ExternalObservation`. Its subject ID must refer to an existing immutable `MoneyReconciliationObservation`. An external case must retain that observation's adapter, mode, account, currency and fact digest; its observed time must be inside the selected half-open window, including the start and excluding the end. Global observation deduplication still permits a case window to differ from the observation's original window when their scope matches and their time ranges overlap at the observed instant.

Existing subject identity, observation immutability, case provenance, decision, financial posting and refund guards remain in force. The migration creates no grants, policy approval, financial rows or acceptance records and changes no existing migration file. It validates any pre-existing external rows and refuses inconsistent provenance instead of repairing financial history. Deployment is transactional. Retained-data migration compatibility and independent backup/restore evidence still require their own approved target and execution; the disposable CI database does not supply that evidence.

## Fixture and regression corrections

- The partial-refund fixture posts `externalReference: money.refund:<refund.id>`, so success exercises the existing compensation binding rather than bypassing it.
- The collection fixture stores the canonical `r24c_` confirmation identity produced by `MoneyCommandService.processExternalEvent`: SHA-256 of the canonical JSON array containing adapter, mode, account and the provider payment-intent ID. The raw provider ID remains on the event/dispatch authority. This prevents a simplified raw-ID fixture from hiding the canonical-identity runtime defect being corrected in the coordinated service change.
- The browser fixture inserts an actual immutable synthetic observation before its exception/case, with the same source scope and digest and an observed timestamp inside its window. The provider run remains explicitly blocked and synthetic; no Stripe response is fabricated as acceptance.
- The seed regression independently lists `money:reconciliation:approve`, `money:reconciliation:review` and `money:reconciliation:run` and checks that no default role is granted any money capability. Seed grant boundaries are unchanged.
- Two added real PostgreSQL cases raise the authored total from 10 to **12**. They reject unknown subject types, missing observations, identity rewriting, observation deletion, changed digests, mismatched adapter/mode/account/currency, and out-of-window evidence. They accept a valid distinct overlapping window, including its exact start instant, while preserving immutable case provenance.

## Local verification and required CI

| Check                                       | Result                           | Interpretation                                                                 |
| ------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------ |
| `seed-with-tx.spec.ts`                      | **11 passed / 0 failed**         | Definitions exist and all default-role money grants remain denied.             |
| API `tsc --noEmit --incremental false`      | **PASS**                         | API source and integration fixtures compile.                                   |
| Web `typecheck:e2e`                         | **PASS**                         | Dedicated real browser fixtures compile.                                       |
| Scoped ESLint and formatting                | **PASS**                         | Corrected TypeScript fixtures and task documentation pass their source checks. |
| Dedicated `playwright.r34.config.ts --list` | **4 collected**                  | Test discovery only; no browser execution.                                     |
| Corrected PostgreSQL suite                  | **12 authored; NOT_RUN locally** | Requires real PostgreSQL with every forward migration applied.                 |
| Hosted Stripe sandbox / G3                  | **NOT_RUN / BLOCKED**            | Requires actual approved provider and owner acceptance inputs.                 |

Before merging, inspect the corrected exact commit's dedicated CI and main integration CI. Every PostgreSQL case and all four dedicated real-API browser cases must execute without skips; failures and absent reports must retain failing status. The shared CI workflow and report verifier are maintained by the coordinator. Do not mark this migration or the financial workflow accepted from test collection or a synthetic provider transport alone.
