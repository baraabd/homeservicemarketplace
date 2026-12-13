# R27 controls for annual provider subscriptions

The provider directory generates its QR card in the browser with the pinned
`qrcode.react` dependency. The two comparison runtimes retain their original
application source, budgets and timing policies. Each control applies the
candidate's exact `apps/web/package.json` and `pnpm-lock.yaml` blobs to the
specified parent. All other dependency digests are unchanged.

| Runtime  | Immutable parent                           | Dependency-only commit                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `362e0c76eb02fdc3a56ac91981f58c2ff1b7cd16` | `97afcc9837a9074058bda2fc351c5af03aa4add1` | `46d8ee81e76808453a5fffd0acce6b8fad261665` |
| Repair   | `ee90c734066043dd2b46d0f3c444b42975d5a009` | `9a26ae2cf1d189ace8230a57bdb89f37ee53fbe9` | `21eb0d9b817c47e22140e8ddb6b60425af48f63f` |

The previous registered R27 baseline is the baseline parent. The repair
parent is the develop snapshot after the catalog and payment merges in PRs #290 and #291.
The repair commit is retained as a second parent of the candidate history.
The workflow selects the pinned baseline and verifies both controls using
`.github/scripts/r27-dependency-controls.mjs` before any measurement.

The disposable Syrian workload uses the administrative plan API on runtimes
that support it. The fixture restores the default delay and concurrency
after sampling. All three lanes use the same request, offer and booking
volumes. A paid plan or customer transfer is never required for this test.

The repair runtime contains the catalog but predates customer confirmation.
Before seeding bookings, the harness checks the authenticated cash monitor.
Only a pinned historical runtime may return 404. On those versions each
provider completion must return the completed booking. On the candidate
the provider leaves it in progress until the owning customer confirms,
and commission must be zero. The same capability determines which native
notification counts are required. The report records both features separately.
