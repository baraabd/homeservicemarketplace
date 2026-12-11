# Retain financial identities before their first reference

Task date: 2026-12-11. Base source:
`83989c484dae4c53b0fce96735bb29738559b3d9`.

**Implementation is prepared. Real PostgreSQL verification is NOT_RUN locally
and must pass in CI before merge.** Local lint, generation, build and type
checks do not establish database behavior or G3 acceptance.

## Defect and forward migration

The R15 migration declares ledger accounts immutable once opened, but its
`LedgerAccount_immutable` trigger covers only `UPDATE`. Foreign keys prevent
deleting referenced accounts; an account with no references could be deleted
and its machine key reused.

The G3 reconciliation window has the same gap. Its existing update trigger
preserves scope and monotone revision/fence values, but an unreferenced window
could be deleted and recreated with an earlier cursor, revision or fence.

`20261211090000_preserve_financial_identities/migration.sql` adds two triggers
inside one transaction:

| Table                       | New trigger                  | Existing function reused          |
| --------------------------- | ---------------------------- | --------------------------------- |
| `LedgerAccount`             | `LedgerAccount_delete_guard` | `ledger_account_immutable`        |
| `MoneyReconciliationWindow` | `g3_window_delete_guard`     | `g3_immutable_financial_evidence` |

Both run `BEFORE DELETE`, including when the row has no foreign-key references.
Existing update guards remain in place. Inserts, normal reconciliation
checkpoint/lease updates, historical rows, schema columns, grants, enums and
commercial policy retain their existing behavior. Historical migration files
are unchanged. An application rollback keeps this forward protection installed.

## Real database regression suite

`apps/api/test/integration/financial-identity-retention.integration.spec.ts`
uses the existing isolated-database fixture. It creates a fresh database and
unique non-login, non-superuser migrator/runtime roles. The migrator owns the
six fixture tables; the runtime role receives row DML privileges, including
`DELETE`, and has neither table ownership nor `TRUNCATE` permission. Operations
run through `SET LOCAL ROLE` in real transactions, with current-user assertions.

The suite reconstructs the predecessor state only inside its newly created
database by removing the two new triggers. Both roles delete unreferenced
fixture rows there, establishing the regression. It then creates posted,
balanced ledger history and reconciliation observations/runs, and executes the
actual forward SQL file as the owning migrator role.

The eleven cases cover:

- The predecessor deletion hole and exact preservation of populated history
  through the forward migration.
- The two roles' effective ownership and row permissions.
- Successful account/window creation followed by rejected deletion, with
  PostgreSQL `restrict_violation` (`23001`) rather than a missing privilege or
  foreign-key error.
- Rejected identity reuse and preserved ledger-account update protection.
- Successful cursor, revision, lease and fence updates, plus rejection of
  backwards revision/fence or changed window scope.
- Exact preservation of referenced accounts, posted entries, observations,
  runs and checkpoint fields after rejected deletion.

Cleanup closes the suite client, drops only its generated database, then drops
only roles it successfully created. It does not truncate shared tables, force
disconnects or disable existing financial guards. The administrator fixture
needs `CREATEDB`/`CREATEROLE`; tested DML runs under the two restricted roles.

## Verification and merge gate

Local discovery found all eleven cases. With the DB gate disabled they were
all skipped: **0 passed, 0 failed, 11 skipped**. This is recorded as **NOT_RUN**,
not successful SQL verification. This executor has no available local
PostgreSQL service for the required database exercise.

The existing `integration-e2e` job runs the entire API suite with
`RUN_DB_INTEGRATION=1` against PostgreSQL 16. The new file is included by the
existing Jest pattern, without a workflow change. Before merge, verify that
its entry in `apps/api/g1-api-report.json` contains exactly eleven assertions,
all `passed`, with no failed, pending or skipped assertions. The existing
`g1-worker-process-evidence` artifact retains that report.

For an authorized disposable PostgreSQL fixture, the focused command is:

```bash
RUN_DB_INTEGRATION=1 pnpm --filter @homeservicemarketplace/api exec jest \
  --runInBand --runTestsByPath \
  test/integration/financial-identity-retention.integration.spec.ts \
  --json --outputFile=financial-identity-retention-report.json
```

`LOCAL_VERIFICATION.json` records local checks and source digests. External
Stripe acceptance, commercial approval, backup/restore acceptance, existing
production-data compatibility and G3 acceptance remain separate requirements.
