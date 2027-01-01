# Public reference codes

## Audit and scope

The marketplace uses Prisma 6 and PostgreSQL. Prisma creates, nested writes, bulk imports and parameterized SQL all issue customer-facing references. Existing PK types, FK columns, booking-to-bid assignment, message references and external gateway identifiers stay unchanged.

[The contract registry](../../packages/contracts/src/entity-code.ts) defines the display prefixes, UTC year, alphabet, validation and input normalization. The [Prisma schema](../../packages/database/prisma/schema.prisma) defines the persisted values. Each entity has a required unique `publicCode` with a B-tree index. Registration leads map that field to `public_code`.

| Domain     | Entities and prefixes                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Identity   | User U, ProviderProfile P, ProviderOnboardingSubmission V, RegistrationLead G                                                 |
| Requests   | ServiceRequest R, RequestIntakeDraft D, Bid B, Booking K                                                                      |
| Review     | Conversation C, Dispute N, SupportTicket S, TechnicalIncident E                                                               |
| Receipts   | MoneyPaymentIntent T, ShamCashPaymentSubmission A, MoneyPaymentAttempt M, MoneyPaymentConfirmation Z, MoneyManualSettlement W |
| Money      | MoneyRefund F, MoneyRefundRequest Q, MoneyReconciliationCase J, LedgerTransaction X                                           |
| Membership | ProviderSubscription H, ProgramCode Y                                                                                         |

There is no invoice model or invoice renderer in this schema. In particular, payment receipts and confirmations already have their own identities. The earlier referral flow issued 12-character tokens. `ProgramCode.code` remains non-null as an internal redemption alias for old links and API rollback, while new links use `publicCode`. Existing support ticket numbers and incident counters still serve older callers. External references, signed tokens, idempotency keys and internal event IDs retain their protocol semantics.

## Reading and writing

Normalize user input once with `normalizeEntityCode`, then validate with `isValidEntityCode(value, kind)`. Check the expected entity prefix before indexed lookup. Preserve ownership, visibility, role, case and session checks. Knowledge of a reference confers no rights. Render the canonical label from the record, including in links and notices. Never construct a label by shortening an internal ID.

For example, `r-27 8k4m2p` searches for `R278K4M2P`. The two digits represent the UTC creation year. The remaining six characters are random, so sorting by creation time uses the record timestamp. A prefix is permanent, including after deletion.

[The migration](../../packages/database/prisma/migrations/20270101080000_public_codes/migration.sql) contains the SQL snapshot of the registry. The API contract tests compare the snapshot with the TypeScript definitions. `generateEntityCode` creates a candidate with Web Crypto. For persistence, omit the code on insert and read the trigger-generated value returned by PostgreSQL. This also covers raw and nested inserts. The database ignores caller-proposed labels, rejects changed labels, and enforces the format with a check constraint.

The trigger takes six unbiased bytes from PostgreSQL's secure UUID source, redrawing values above 247 before mapping them into the 31-character alphabet. Each candidate is inserted into the primary key of `PublicCodeClaim` in the same transaction. The PL/pgSQL exception block isolates a duplicate on that key in a subtransaction. Other uniqueness errors propagate normally. Eight unsuccessful attempts raise SQLSTATE `BM001` (`PUBLIC_CODE_EXHAUSTED`). Investigate repeated occurrences before retrying the business operation. Claims store only a code and prevent reuse after deletion. An insert skipped by an upsert can consume a label. Monitor the claim table size independently of live row counts.

## Upgrade and verification

1. Rehearse on an isolated copy using the normal production migration command, `node packages/database/dist/deploy.js`. Check backup integrity, free disk space, WAL volume and lock duration. The atomic column transformations rewrite populated tables under exclusive locks. Plan a maintenance window appropriate to actual table sizes. The migration limits individual lock waits to 15 seconds.
2. Run the migrator before upgrading the API and web clients. Existing rows get their original UTC creation year, using `firstSeenAt` on incidents and `startedAt` on leads. Two legacy tables had no timestamp. Historical program codes use provider creation and reconciliation cases use exception detection as estimates. Future rows record their own creation time. No ledger guard is disabled and replay preserves assigned codes.
3. Confirm schema parity and compare the read-only migration metadata export using the repository's [lineage checker](../../infra/production/database/verify-migration-lineage.cjs). Keep earlier migration files byte-for-byte unchanged. Never reset a populated database.
4. Verify the [separate private-content permission catalog](../../packages/database/prisma/migrations/20270101081000_activity_private_review/migration.sql). It grants no automatic access. Scoped chat reads and pins require both `provider:messages:read` and `customer:messages:read`. Saved draft content requires `request:drafts:read` and primary administrator status. Account, case, evidence and audit permissions remain separate.

Run `pnpm --filter @homeservicemarketplace/database verify:migrations` only with an isolated test PostgreSQL server. The harness recreates disposable databases, upgrades legacy data, repeats the backfill and forces a real unique violation and allocator exhaustion. The [API integration suite](../../apps/api/test/integration/entity-code.integration.spec.ts) exercises nested writes, concurrency, immutable years and unrelated Prisma uniqueness errors with `RUN_DB_INTEGRATION=1`.
