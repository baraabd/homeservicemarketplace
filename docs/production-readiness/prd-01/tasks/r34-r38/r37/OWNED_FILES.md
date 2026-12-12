# R37 exact source ownership

Coordinator grants on 2026-12-11 cover only the following paths. No other lane's
source, tests, shared contracts, schemas/migrations, gate records or CI inventory
is edited. Shared HTTPS/build-identity/toolchain helpers are reused read-only.

## Original lease

- `scripts/production/hosted-acceptance/authorize-target.cjs`
- `scripts/production/hosted-acceptance/authorize-target.test.cjs`
- `scripts/production/hosted-acceptance/run-security.cjs`
- `scripts/production/hosted-acceptance/run-security.test.cjs`
- `scripts/production/hosted-acceptance/run-load.cjs`
- `scripts/production/hosted-acceptance/run-load.test.cjs`
- `scripts/production/hosted-acceptance/run-failures.cjs`
- `scripts/production/hosted-acceptance/run-failures.test.cjs`
- `scripts/production/hosted-acceptance/verify-evidence.cjs`
- `scripts/production/hosted-acceptance/verify-evidence.test.cjs`
- `infra/production/hosted-acceptance/README.md`
- `infra/production/hosted-acceptance/target-authorization.schema.json`
- `infra/production/hosted-acceptance/workload.template.json`
- `.github/workflows/hosted-acceptance-controls.yml`

## Explicit additional lease

The coordinator separately approved factoring shared containment/scheduling
instead of duplicating guards in the three runners:

- `scripts/production/hosted-acceptance/transport.cjs`
- `scripts/production/hosted-acceptance/transport.test.cjs`
- `scripts/production/hosted-acceptance/execution.cjs`
- `scripts/production/hosted-acceptance/execution.test.cjs`
- `scripts/production/hosted-acceptance/fixtures.test-support.cjs`

## Task evidence lease

- `docs/production-readiness/prd-01/tasks/r34-r38/r37/README.md`
- `docs/production-readiness/prd-01/tasks/r34-r38/r37/ACCEPTANCE.md`
- `docs/production-readiness/prd-01/tasks/r34-r38/r37/OWNED_FILES.md`
- `docs/production-readiness/prd-01/tasks/r34-r38/r37/RISKS.md`
- `docs/production-readiness/prd-01/tasks/r34-r38/r37/ROLLBACK.md`
- `docs/production-readiness/prd-01/tasks/r34-r38/r37/LOCAL_VERIFICATION.json`

The original canonical R37 and G3 histories are preserved. This task record
describes newer source preparation, not a rewrite of their previous evidence.
