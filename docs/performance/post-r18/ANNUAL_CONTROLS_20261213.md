# R27 controls for annual provider subscriptions

The provider directory generates its QR card in the browser with the pinned
`qrcode.react` dependency. The two comparison runtimes retain their original
application source, budgets and timing policies. Each control applies the
candidate's exact `apps/web/package.json` and `pnpm-lock.yaml` blobs to the
specified parent. All other dependency digests are unchanged.

| Runtime  | Immutable parent                           | Dependency-only commit                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `362e0c76eb02fdc3a56ac91981f58c2ff1b7cd16` | `97afcc9837a9074058bda2fc351c5af03aa4add1` | `46d8ee81e76808453a5fffd0acce6b8fad261665` |
| Repair   | `61779016725cce0e371c548836683445a63c23e7` | `e2db682025634dba4784e6041616e07d1a6de512` | `3a72519045af24afccc99ee7d90b5cb7e7565bf5` |

The previous registered R27 baseline is the baseline parent. The repair
parent is the develop snapshot at the start of the annual plan work.
The repair commit is retained as a second parent of the candidate history.
The workflow selects the pinned baseline and verifies both controls using
`.github/scripts/r27-dependency-controls.mjs` before any measurement.

The disposable Syrian workload uses the administrative plan API on runtimes
that support it. The fixture restores the default delay and concurrency
after sampling. All three lanes use the same request, offer and booking
volumes. A paid plan or customer transfer is never required for this test.
