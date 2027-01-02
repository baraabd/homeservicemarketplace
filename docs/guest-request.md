# Guest service requests

## Entry points

The customer card on `/select` opens `/explore`. The professional card opens `/explore/pro`. Both retain an explicit sign-in action. Authenticated workspaces, admin pages and mutation endpoints still use the existing access checks.

The public directory at `/explore/directory` uses the marketplace eligibility rules and returns an allowlist of public fields. The professional preview reads active annual plans and computes tile quantities locally. The estimate uses surface area, tile size, waste and whole boxes. An optional box price gives the purchase cost in whole Syrian pounds (SYP). Annual plan prices on `/explore/pro` also use SYP.

## Ownership and publication

- The visitor edits a single request on this device. IndexedDB stores the current revision, selected files and optional recipient. The timestamp expires after 24 hours of inactivity. The next storage access removes expired records. A shared browser profile can resume an anonymous draft until it expires or is deleted.
- If storage fails, the open editor retains its in-memory copy and warns that a reload can lose it. The draft store never receives passwords or verification codes.
- The guided editor loads the shared contracts policy on demand. Only the server can issue an intake ID or approve a revision. The visitor can edit the description, questions, media, schedule and location without creating a server draft. Choosing a map location still uses the existing map and reverse-geocoding services.
- The server's configured authentication channel, registration requirements and current consent versions apply. A successful verification in this checkout binds the draft to that account and returns to review. Opening another account cannot claim this draft.
- Final confirmation promotes the answers through the existing authenticated intake and review endpoints. A changed scope requires review again. Attachments are uploaded after confirmation. The request keeps one idempotency key and stores the exact authenticated request body for retry after an uncertain response. The user must explicitly retry. Success, discard and explicit logout clear local recovery data.

## Measurement

The web client sends only a stage name to `POST /v1/guest-funnel` without cookies or a referrer. Do Not Track disables these reports. The admin overview fetches `GET /v1/admin/analytics/guest-funnel` when expanded. Redis retains daily UTC event counts for up to 90 days. These are counts of actions. Repeated actions, blocked reports and throttling affect the totals. Use server request records for authoritative publication counts.

## Verification

Run the web and API builds after changing the shared contracts. Browser coverage is in `apps/web/e2e/guest-request.spec.ts` with controlled HTTP fixtures. The API integration test `apps/api/test/integration/request-intake.integration.spec.ts` uses PostgreSQL with `RUN_DB_INTEGRATION=1`. Use a disposable test database. Test actual OTP delivery and media storage separately with the configured environment before release.
