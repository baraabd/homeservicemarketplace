# S2 — Durable continuation after provider onboarding failures

Date: 2026-12-12. Depends on S3's technical incident schema/service migration and S1's safe upload diagnostics.

## Problem and resulting behavior

A failed portfolio upload remained registered as unsaved work. The navigation guard correctly prevented a silent loss of the selected image, but the provider could only retry or discard it; there was no durable follow-up or urgent operational ticket. A failed hours/profile save similarly retained values only in browser memory.

The provider now has an explicit, localized **Continue and complete later** action for a technical failure in work photos, working hours, or the public profile. The action first records an incident, then saves an authenticated reminder. Only a successful durable response releases navigation. Photo copy explains that the image was not saved and must be selected and uploaded again. Hours and public text are retained in a provider-private, unapplied draft. They survive a reload and have an explicit retry action.

The task hub, review and task screens show the outstanding steps. The footer says **Deferred step**, rather than claiming that the operational values or image were saved. Review snapshots preserve the incident link and reminder metadata without copying the private pending draft into technical telemetry. Submission remains a request for review; required deferred inputs continue to block approval and marketplace access.

## Contracts and trust boundaries

- `POST /v1/me/provider/onboarding/deferred-steps` accepts a task, incident ID, current draft version and allowlisted pending values. Ownership comes exclusively from the authenticated session. Provider role, current capability and CSRF guards apply.
- Required hours/public-profile deferral requires a recent server-observed 5xx for the same actor and exact step route. A self-reported browser failure cannot waive required inputs. Optional portfolio failures can use explicitly classified upload/network reports.
- Only valid schedules and bounded public text can be retained. No identity, contact verification, legal consent, service/market validation, raw file, signed URL or role fields are accepted in pending data.
- Incident reports carry fixed codes, normalized routes, safe correlation IDs and status. Values from the provider's form remain in the private deferral record, not the technical incident.
- Deferral is serialized with the same profile lock and draft version used by ordinary saves. Separate public-field failures merge with existing unresolved values. An exact durable replay is a no-op; stale differing data is rejected.
- A successful partial public-profile save removes only the fields it actually applied from the retained draft. Unsaved fields remain available. A successful schedule write resolves its own hours reminder.
- `POST /v1/me/provider/onboarding/deferred-steps/portfolio/complete` resolves only an owned photo reminder backed by a newly saved, completed media asset. Old photos or incomplete reservations do not satisfy it. Replays do not create photos or advance the version again.
- Legacy admin approval reads the profile under the same row lock before checking deferred requirements. This prevents a withdrawal/deferral/resubmission race from hiding a new requirement. The full verification decision also refuses required deferrals. Optional photos and optional additional information do not become new approval requirements.
- The frontend serializes recovery commands with the autosave coordinator. It disables editing while the recovery command owns the draft version and keeps the failed work if reporting or persistence fails.

An unavailable authentication service, core database or network cannot truthfully acknowledge a submission. In that case the screen retains available browser values, states that persistence failed, and offers retry; it never reports a phantom submission. The deferred path is for a failed step when the core authenticated application/incident services remain reachable.

## Scope and rollout

The existing completeness policy is unchanged. The admission projection excludes only a validated, durably retained technical step from the blockers to sending an application for review. The stored profile, missing requirements and progress remain accurate. Consent and contact verification stay mandatory. An incident being marked resolved by a technician does not complete the provider's outstanding input.

Apply the S3 forward migration before deploying these API/web changes. No destructive migration or production storage fallback is introduced. Existing root restrictions, private media boundaries and work-access grants remain enforced. The screenshots do not reveal the original machine's storage configuration; S1's safe reason code and backend diagnostics are the way to identify that environment's failure.

## Validation

The changes are covered at four different boundaries:

1. Pure policy and API tests reject malformed/overlapping schedules, short or overlong text, cross-step fields, authentication/validation failures, unsafe correlation IDs and phantom upload success.
2. Real React Query/router/autosave tests exercise failed photo navigation, retained schedules, durable reminders, retry, serialization, upload failure guards and old-response/version handling.
3. PostgreSQL 16.16 tests apply all 90 forward migrations and the normal isolated development seed. Real Nest HTTP, DTOs, error filter, persistence, transactions and capability guards cover observed 503 → report → deferral → reload/read → submission, ownership/proof expiry, legal/contact gates, retained-data recovery, photo completion, exact replay and competing mutations. Failure injection is at the save-service boundary; the original machine's storage environment is not simulated as if it were observed.
4. Real Chromium mobile tests exercise Arabic/RTL and English flows with controlled HTTP responses, full reloads, visible reminders and no horizontal overflow. Scoped axe checks cover the new recovery card. Actual persistence is covered separately by the PostgreSQL tests.

Commands are recorded in the PR verification report. Browser screenshots are generated by `apps/web/e2e/provider-onboarding-technical-recovery.spec.ts`; no frozen reference baseline was weakened.

## Review follow-up: focused fields and explicit public-data shape

The focused-field review reproduced a real event-order defect: after a failed public-profile autosave, clicking the recovery button blurred the bio/headline field first. Its unchanged blur commit changed the status to dirty and removed the recovery button before the click reached it. The coordinator now treats an identical failed patch as unchanged. Genuine edits still enqueue and explicit Retry still sends the failed value. A real Chromium regression first failed at the expected navigation boundary; Arabic and English tests now cover both focused fields, one-click continuation and restored pending values after reload.

Public-profile retention now constructs headline, bio and additional information through explicit property names, including the partial-save projection. No remote key is used as an assignment target. Tests reject prototype/constructor injection keys and preserve valid unapplied fields when DTO properties are present but undefined. This addresses the CodeQL source finding directly without suppressing the rule or relaxing validation.

## CI follow-up: deterministic session-cookie fixtures

PR285's Web verification on `1876bc41e8cb4f8683432169aa8135f34d5a037b` passed 3,883 cases but failed the inherited assertion that a refresh-service 503 must remain a transport failure. Holding `Date.now` constant reproduced the same single failure locally: Happy DOM distinguishes an omitted cookie path from `Path=/` and retains a `Max-Age=0` cookie until the clock advances. The preceding test's empty cookie shadowed the next test's session marker, so the intended refresh request never occurred.

The API test now uses the server's explicit `Path=/` for all cookie writes and rotation, owns its session precondition, and clears that scope with a past expiry after each case. This reuses the already-reviewed integration fixture correction without changing production authentication or weakening assertions. All 37 cases pass with the same held clock and with randomized order (seed 285). The integration branch has one additional technical-login case; that does not change this branch's 37-case count. Fresh exact-head CI remains required before merging.

## CI follow-up: provider tokens for the photo reminder

PR285's Phase 5 real-route job on `a88c6f3c18fc0668d241b256a7b978ed05ee7d64` completed its browser scenarios, but its final counter assertion correctly failed at 5/6. The public-profile source contained a raw `text-amber-800` utility in the message shown when a saved photo's reminder cannot be updated. That violated the existing provider design-token rule and prevented presentation credit; route and persistence credit depend on that presentation check.

The paragraph now uses the existing `text-pv-body` typography and `text-pv-blocked` semantic status tokens. Copy, reminder behavior, counters, source rules and evidence acceptance thresholds are unchanged. The six route and persistence identities were checked against the exact run's downloaded artifacts, including matching public-profile database, reload and fresh-sign-in values. The recorded merge SHA resolves to the same tree as the PR head. Artifact files and source bindings remain untouched; replaying those reports diagnoses the source violation and does not certify a new build.

The existing Phase 5 checks, public-profile component tests and technical-recovery tests pass together: 218 cases across eight files. Fresh exact-head Phase 5 browser evidence and all three 6/6 assertions are still required before merging.
