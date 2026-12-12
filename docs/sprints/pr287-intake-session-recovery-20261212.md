# PR287: retain pending intake answers across session expiry

## Confirmed cause

The original recovery test kept `useRequestIntake` mounted and called the login
boundary directly. In the actual application, a refused PATCH and failed refresh
emit `auth:session-expired`. `AuthProvider` clears the authenticated identity and
private query cache; `Root` then unmounts the wizard and `useIdentityState` clears
its open/service/category context. The hook's pending answers disappeared before
its retry button could be reached. A PATCH already dispatched is also absent from
`pendingRef` until its catch runs, which happens after the expiry event.

A regression using the real `AuthProvider`, `Root`, route guards, API interceptor
and intake hook reproduces this failure on integration base
`b36a8a9ac95745bb9fea843ba759ca1f2280d32e`: after real session expiry and verified
sign-in, the unfinished request cannot be resumed. The same test passes with this
correction. It retains an unknown answer from the dispatched PATCH and a newer
description entered while that PATCH was waiting.

## Correction and boundaries

- The expiry listener synchronously captures the acknowledged draft, dispatched
  patch and newer pending edits, preserving their order. It then pauses the old
  hook and invalidates its generation so late completions cannot install state.
- `Root` retains one owner-bound payload only in the current mounted tab's memory.
  Anonymous pages render no private form or recovery control. A different verified
  account, deliberate logout, credential reset or cross-tab authentication change
  clears the retained entry. No draft content enters storage or diagnostics.
- After the same account has been verified, an explicit resume action restores
  the service/category context and answers. It consumes the retained entry and
  starts the form paused. A separate existing retry action reads the server-owned
  draft and verifies its category, status and acknowledged revision before any
  PATCH. A changed revision produces a conflict without replaying the write.
- Both the notice and hydration remain outside the eager public shell. An
  owner-gated resume button is available even while the notice chunk is loading
  or cannot render, using the wizard chunk already loaded by the original action.
  Recovery never requires a page reload that would discard the memory payload.
- Hydration tolerates StrictMode effect replay. Consumed data is removed from
  `Root`'s wizard props; subsequent closes or fresh requests cannot restore it.

This recovery preserves answers belonging to an established server draft. It is
not durable storage and does not retain local photos, location or scheduling
fields. The English and Arabic notice explicitly asks the customer to select
those fields again. The existing server draft remains available after a reload;
unsaved edits in this memory-only recovery do not. Authentication, safety,
readiness, review and publication guards are unchanged, and no mutation is
automatically replayed on login or resume.

## Verification

| Check                                                            | Result                                                                                                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exact-base lifecycle regression                                  | Fails on `b36a8a9a` at the missing recovery action after verified sign-in; passes after the correction                                                                                 |
| Real AuthProvider/Root lifecycle cases in StrictMode             | 9 passed: retained in-flight/newer data, same/different owner, ambiguous revision, explicit logout, credential reset, cross-tab boundary, discard, and notice loading/failure recovery |
| Scoped Root, intake, wizard and authentication regression suites | 115 passed across 8 files                                                                                                                                                              |
| Web TypeScript                                                   | Passed                                                                                                                                                                                 |
| Changed-source lint                                              | No errors; only Root's existing fast-refresh export warning                                                                                                                            |
| Production bundle and unchanged R27 limits                       | 10/10 passed; shell 184.9/185 KiB Brotli                                                                                                                                               |

These are local component/transport and production-build checks. The integration
PR still requires fresh hosted verification on its final published source. No
deployment, external notification or owner-data operation is part of this fix.
