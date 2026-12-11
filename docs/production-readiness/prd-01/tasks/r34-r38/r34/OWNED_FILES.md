# R34 actual exclusive file leases

Coordinator granted R34 domain, SDK, env, access-reference definitions, application/reporting composition, contracts, query subject support, integration/browser smoke and script leases. The following files are edited in this source checkpoint. No schema or migration file is edited.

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
