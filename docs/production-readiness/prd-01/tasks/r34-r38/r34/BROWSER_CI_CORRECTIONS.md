# R34 browser acceptance corrections — 2026-12-11

Status: source correction requiring fresh exact-commit CI. **G3 remains BLOCKED;
hosted and production acceptance remain NOT_RUN.** No retries, timeout increases,
weakened assertions, provider calls or financial-history resets are introduced.

## Authenticated evidence from the failed candidate

The inspected candidate is PR [#272](https://github.com/baraabd/homeservicemarketplace/pull/272),
head `ae07a4e8fd7e5a502d113252eea7d0e0f088abb8`, workflow
[48769493012](https://github.com/baraabd/homeservicemarketplace/actions/runs/48769493012),
job `149929672286`. Local correction base `3630c8816da5e65526dad1f5830c170323b6d6ce`
has the same tree, `3977b5d61c44033a8f525777d3d4b443753f9522`.

The original GitHub artifact `r34-reconciliation-controls`, ID `16516619694`,
was downloaded as **1,377,185 bytes**. Its SHA-256 matched both GitHub metadata
and the upload log:

`b19a0ab6326c083c6aaa52d94adfaf3a53ef0c45685a45cbea47dd4602fc2857`

Its actual summaries report:

- PostgreSQL: **12 passed, 0 failed, 0 skipped, 0 todo**; controlled Stripe SDK
  transport and real disposable PostgreSQL, explicitly not production acceptance.
- Chromium: **1 passed, 2 failed, 1 skipped, 0 flaky**, out of four required
  journeys. The acceptance verifier correctly rejected this result.

The retained archive has two summaries and 15 screenshots from the first journey.
English desktop and 320px, Arabic 320px dialog, and Arabic dark 320px screenshots
were inspected. The failing maker journey's error-context file was named in the
job log but was not included in the artifact; no failure screenshot or trace was
retained. Those first-journey images do not prove the maker/checker journey passed.

## Root causes and corrections

### Exact action label

The maker journey waited for `getByLabel('Proposed action', { exact: true })`.
`ReconciliationCase` wrapped the `select` and every option inside its label.
The pinned Playwright 1.62.1 `getElementLabels`/`elementText` implementation includes
those option texts in label matching, so the exact label did not match. Existing
Testing Library queries treated the nested control differently and missed this
interoperability defect.

The actual pinned selector helpers were evaluated against JSDOM with both markup
forms: the original label included `Choose an action` and the resolution option;
the explicit label contained only `Proposed action`. This was a DOM/selector
reproduction, **not a Chromium execution**. The installed Chromium launcher had
no browser binary, so no local browser pass is claimed.

The control now has a React-generated unique ID and an explicit `htmlFor` label.
The label remains independent of option content in English and Arabic. The E2E
locator stays exact. Two focused component regressions failed before the change
and passed afterward, including label/control association and stable accessible
name after selection.

### Immutable source scope across workers

After the first failure, Playwright created another worker even though retries
were zero. Its `beforeAll` generated new row IDs but reused the fixed account,
currency and time window. PostgreSQL correctly rejected the duplicate
`money_reconciliation_window_scope_key` before that worker's journey ran.

Each worker now derives its synthetic account reference from its unique window
ID. The window and immutable observation receive the same parameterized account
reference; the run, observation, exception and case keep their original foreign
key/digest/time bindings. Earlier workers' rows are retained. No deletion,
TRUNCATE, conflict-ignore insert or financial reset masks a collision.

### Better failure evidence

The inspect helper now observes the actual case GET and requires HTTP 200, the
expected contract and exact exception identity. The maker journey requires the
server's `RESOLVE` capability and a visible, enabled action control before using
the existing exact locator. A failed test captures only the synthetic
reconciliation dialog/workspace through the existing PNG artifact path; it does
not capture login, OTP or surrounding account screens.

## Local verification and remaining execution

| Check                                                                | Result                         | Boundary                                                |
| -------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------- |
| English/Arabic label regressions before the correction               | 2 failed as expected           | Reproduced option text contaminating the exact label.   |
| `ReconciliationCase.test.tsx` and `ReconciliationWorkspace.test.tsx` | 16 passed, 0 failed, 0 skipped | Component/HTTP contract doubles; not real API journeys. |
| Web `typecheck:e2e`                                                  | PASS                           | The corrected browser fixture compiles.                 |
| Dedicated Playwright `--list`                                        | Exactly 4 journeys collected   | Discovery only; no browser execution.                   |

Web `tsc -b`, scoped ESLint, Prettier and `git diff --check` also passed.

The final source commit and its workflow results belong in the PR metadata and
coordinator register. Before merge, execute all **12 PostgreSQL cases and four
real-API Chromium journeys** on that exact final source, without skips or retries,
then inspect the retained summaries and PNGs. The previous PostgreSQL success
does not stand in for that new run or owner-data compatibility. No independent
Stripe sandbox, restored owner data, hosted rollout or financial approval was
created by this correction.
