# R27 controls for annual provider subscriptions

The provider directory generates its QR card in the browser with the pinned
`qrcode.react` dependency. The two comparison runtimes retain their original
application source, budgets and timing policies. Each control applies the
candidate's exact `apps/web/package.json` and `pnpm-lock.yaml` blobs to the
specified parent. All other dependency digests are unchanged.

| Runtime  | Immutable parent                           | Dependency-only commit                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `362e0c76eb02fdc3a56ac91981f58c2ff1b7cd16` | `97afcc9837a9074058bda2fc351c5af03aa4add1` | `46d8ee81e76808453a5fffd0acce6b8fad261665` |
| Repair   | `4e9814077d65fa631e892b4ca7718538c55435f4` | `0d40a2c71fa4029d3855fcb4bbd2f618f0f28060` | `a4b8fd7b05619b6b255d562997fdddcb75a0a319` |

The previous registered R27 baseline is the baseline parent. The repair
parent is the develop snapshot after PR #293.
The repair commit is retained as a second parent of the candidate history.
The workflow selects the pinned baseline and verifies both controls using
`.github/scripts/r27-dependency-controls.mjs` before any measurement.

The disposable Syrian workload uses the administrative plan API on runtimes
that support it. The fixture restores the default delay and concurrency
after sampling. All three lanes use the same request, offer and booking
volumes. A paid plan or customer transfer is never required for this test.
