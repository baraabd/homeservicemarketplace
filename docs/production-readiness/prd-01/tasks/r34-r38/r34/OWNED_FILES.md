# R34 actual exclusive file leases

Coordinator granted R34 domain, SDK, env, access-reference definitions, application/reporting composition, contracts, query subject support, integration/browser smoke and script leases. The following files were edited in the initial source checkpoint. That checkpoint did not edit schema or migration files; the later narrow database correction is recorded below.

- `apps/api/src/app.module.spec.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/config/env.schema.ts`
- `apps/api/src/config/env.validation.spec.ts`
- `apps/api/src/modules/money/adapters/stripe/stripe-sdk.spec.ts`
- `apps/api/src/modules/money/adapters/stripe/stripe-sdk.ts`
- `apps/api/src/modules/money/application/money-query.service.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation-exception.service.spec.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation-exception.service.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation-outbox.handler.spec.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation-outbox.handler.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation.controller.spec.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation.controller.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation.module.spec.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation.module.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation.service.spec.ts`
- `apps/api/src/modules/money/reconciliation/reconciliation.service.ts`
- `apps/api/src/modules/money/reconciliation/statement-import.service.spec.ts`
- `apps/api/src/modules/money/reconciliation/statement-import.service.ts`
- `apps/api/src/modules/money/reporting/financial-report.service.ts`
- `apps/api/src/modules/money/reporting/financial-reporting.module.spec.ts`
- `apps/api/src/modules/money/reporting/financial-reporting.module.ts`
- `apps/api/test/integration/r34-reconciliation.integration.spec.ts`
- `apps/web/e2e/r34-reconciliation/reconciliation.real-api.spec.ts`
- `apps/web/playwright.config.ts`
- `docs/production-readiness/prd-01/tasks/r34-r38/r34/README.md`
- `packages/contracts/src/money/financial-contracts.ts`
- `packages/contracts/src/money/financial-operations.ts`
- `packages/database/src/access-reference-data.ts`
- `scripts/production/financial-reports/verify-report.cjs`
- `scripts/production/financial-reports/verify-report.test.cjs`
- `scripts/production/reconciliation/inspect.cjs`
- `scripts/production/reconciliation/inspect.test.cjs`
- `scripts/production/reconciliation/verify-reconciliation.cjs`
- `scripts/production/reconciliation/verify-reconciliation.test.cjs`
- `docs/production-readiness/prd-01/tasks/r34-r38/r34/OWNED_FILES.md`

## Additive follow-up

The coordinator approved server-held proposal receipts/reads, exact maker/checker approval binding, and authority-derived currency/source/window metadata within the same backend/contracts/script leases. No schema changes were authorized or made. `API_HANDOFF.md` and `LOCAL_VERIFICATION.json` document the delta. Frontend/e2e and Playwright configuration ownership transferred after checkpoint `42f41ec6`; this worker no longer edits those files.

## PostgreSQL CI correction — 2026-12-11

The coordinator subsequently authorized a new forward migration, the two R34 database regressions and existing fixture corrections, the seed permission regression, and the exact R34 browser fixture. This correction owns:

- `packages/database/prisma/migrations/20261211120000_r34_external_observation_provenance/migration.sql`
- `apps/api/test/integration/r34-reconciliation.integration.spec.ts`
- `apps/api/test/unit/seed-with-tx.spec.ts`
- `apps/web/e2e/r34-reconciliation/reconciliation.real-api.spec.ts`
- This scoped task's database correction documentation.

Existing migrations, seed grants, shared CI workflow and summary helper are outside this correction. The coordinator owns their integration and publication; a separate worker owns the Stripe canonical-identity runtime correction and legacy-case UI behavior.
