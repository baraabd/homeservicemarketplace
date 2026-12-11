# Current browser skip classification — PR263

Source: `9394ab024d3446d2ba940fe677247f2d055f80d3`. Generic Chromium job: `149690044534`.

The current generic browser result is **950 passed, 367 skipped, zero failed**, with zero observed runner retry markers. All367 skip entries were matched in its actual log; historical counts are not used.

## Exact classification

| Cause                                                                                            | Skipped project instances | Distinct scenarios | Evidence                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------ | ------------------------: | -----------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real API, PostgreSQL/Redis/mailbox and replica prerequisites absent from the generic fixture job |                       279 |                 93 | All93 distinct scenarios matched actual passing executions in completed final-head Phase5 job149691780942 by exact source file, line and title; no missing cases. |
| Phone-only provider review/submit suite                                                          |                        44 |                 22 | All22 passed in chromium-mobile in the same generic log; skipped on desktop/tablet because width>500.                                                             |
| Phone-only provider verification groups                                                          |                        10 |                  5 | All5 passed in chromium-mobile in the same generic log; skipped on desktop/tablet because width>500.                                                              |
| Historical desktop administrator verification groups                                             |                        34 |                 17 | All17 passed in chromium-desktop in the same generic log; skipped on mobile/tablet because width<1440.                                                            |
| Unclassified                                                                                     |                         0 |                  0 | Every skipped entry maps to the explicit source guards above.                                                                                                     |

The279 real-service skip instances equal93 scenarios enumerated across three generic projects. They are not279 passed runs. The dedicated workflow uses chromium-desktop, while individual real-service scenarios may create their own mobile contexts or resize through several widths. The88 viewport exclusions are44 scenarios omitted from two project variants each; their passing intended-size executions do not prove every excluded variant.

## Real-service families

| Source family                                                | Skipped instances in generic job | Distinct cases | Dedicated execution                                           |
| ------------------------------------------------------------ | -------------------------------: | -------------: | ------------------------------------------------------------- |
| `e2e/marketplace-session-identity.cases.ts`                  |                                6 |              2 | Phase5 real-route job149691780942; R09 imports this case file |
| `e2e/platform-transaction-commit.real-api.spec.ts`           |                                3 |              1 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r05-seeker-durability.real-api.spec.ts`                 |                                6 |              2 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r06-request-media.real-api.spec.ts`                     |                                6 |              2 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r07-request-provider-lifecycle.real-api.spec.ts`        |                                6 |              2 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r08-provider-v2-all-field-authority.real-api.spec.ts`   |                               42 |             14 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r09-work-area-geo-authority.real-api.spec.ts`           |                               54 |             18 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r10-working-hours-schedule-durability.real-api.spec.ts` |                               51 |             17 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r11-reviews-reputation.real-api.spec.ts`                |                               15 |              5 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r12-booking-communication.real-api.spec.ts`             |                               18 |              6 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r13-support.real-api.spec.ts`                           |                               12 |              4 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r14-budget-authority.real-api.spec.ts`                  |                                9 |              3 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r17-messaging-cross-instance.real-api.spec.ts`          |                               12 |              4 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r17-notifications.real-api.spec.ts`                     |                               18 |              6 | Phase5 real-route job149691780942; explicit workflow command  |
| `e2e/r18-functional-completion.real-api.spec.ts`             |                               21 |              7 | Phase5 real-route job149691780942; explicit workflow command  |

## Limits relevant to launch

- No unconditional disabled functional scenario was found among the367 entries. All93 real-service scenarios matched actual final-head passing executions, and all44 viewport-restricted scenarios passed at their intended size. No distinct scenario within this367-entry set remains wholly unexecuted.
- The88 intentionally omitted viewport variants remain outside this generic run. Separate responsive tests cover18 onboarding states in both languages across six widths, including review/terms/submitted states, but do not execute every action in these44 scenarios at every viewport.
- This generic matrix is Chromium only; it is not Safari/WebKit or Firefox acceptance.
- Files excluded through testIgnore or opt-in visual-reference settings are outside this367 denominator. The old Windows-reference pixel instrument is excluded by default; it must not be reported as a passing case. Required Phase5 visual/responsive acceptance is a separate job.
- Hosted release health, actual WhatsApp receipt, a live AI model call, backup/restore and G3 financial evidence are outside this browser-skip count.

Machine-readable exact families, source guard lines, per-family actual execution counts and log hashes are recorded in browser-skip-classification.json.

## Completed final-head crossmatch

The full Phase5 log contains146 passing executions. Of these,103 are matches to the93 distinct real-service scenarios represented in the generic skip count; ten are deliberate R05 stability repetitions. Every expected scenario matched, with zero missing. The R18 artifact separately confirms7/7 on source9394. Neither the repeated stability executions nor the three generic-project enumerations are added as independent functions.
