# PR287: contextual intake browser acceptance

## Confirmed fixture drift

The first hosted run on head
`51d9e27e83464974d837f3cb68ae2b518b03384f` failed all four intake
browser cases in [Phase 5 job 150638578511](https://github.com/baraabd/homeservicemarketplace/actions/runs/48975523878/job/150638578511).
The fixture assumed every request had a blanket safety checklist. The accepted
contextual policy correctly omits that question for the ordinary sink, fan and
lighting descriptions used by these cases. No production policy is changed by
this correction.

The English and Arabic cases now answer the actual `propertyType` question and
verify its saved value before continuing the existing persistence and publication
journeys. The English case explicitly invokes the retained manual Assist action,
checks its real request revision and locale, and verifies the honest unconfigured
AI fallback. Safe descriptions explicitly assert the absence of unrelated hazards.

The stale-tab case retains its real conflict, unsaved text and reload checks. It
then enters an uncertain gas observation through the form, verifies the specific
gas question and incomplete state, and explicitly confirms the observation. That
answer must produce a persisted safety hold, disable review and create no request.

The mixed-item case also answers the required `installationSite` question for its
second item. Before answering, it verifies that this is the remaining required
field; the saved and reloaded item must retain `prepared_location`. Its existing
two-item details, real image upload and decoding, reviewed publication, and empty
console/API error assertions remain intact.

## Source-bound local evidence

All browser comparisons use the same production application source as the hosted
head, with only the test file changing. The test file SHA-256 accepted below is
`277f15ce86c61644bb2510566b17df8c9253a0a3ec1f30e07e1ac4ae82d4694b`.

| Comparison                                                         | Result                                                                                  |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Original fixture on fresh real services                            | 4 failures, reproducing the absent-question assumptions                                 |
| Contextual questions corrected                                     | 3 passes; the mixed case reached and exposed the omitted installation-site answer       |
| Final explicit fixture                                             | 4/4 passed in 38.2 seconds; zero skipped, retried or flaky cases and zero runner errors |
| Browser-harness TypeScript, scoped lint, formatting and whitespace | Passed                                                                                  |

The local harness uses fresh disposable PostgreSQL 16.16, Redis 7.4.2, all 92
forward migrations, the normal seed and guarded email policy fixture, official
Mailpit 1.35.0 verified against its release SHA-256, the compiled API, the V2
production browser bundle, and real Chromium. It uses one worker and zero retries.
Authentication, OTP delivery, intake, AI fallback, media and publication responses
are not intercepted. Existing pinned fonts and decorative map tiles remain
presentation fixtures. Owned services are stopped after each comparison.

No assertion, timeout, inventory, safety rule, rate limit or authentication guard
was relaxed. These local results and the first hosted run describe their exact
sources; neither accepts a later published head. Fresh hosted checks, including
the complete Phase 5 workflow, remain required before merging the final PR. The
unconfigured AI fallback does not establish a live AI-provider integration.
