# ShamCash QR reader performance controls

The payment screen imports jsQR 1.4.0 when verifying a wallet or reading an admin screenshot.
Both comparison builds use the same dependency tree as the application under test.
Only `apps/web/package.json` and `pnpm-lock.yaml` change in each control.
The runtime source, workloads, measurement scripts and budgets stay unchanged.

| Runtime | Parent | Dependency-only commit | Tree |
| --- | --- | --- | --- |
| Baseline | `875532dcb1c66e78c68ec0c6d7f013acb50a6702` | `43e58cd1a7a4d921b11381632cbc306d8c1800fd` | `d6240c4b82045142ce06764ebf980de404abfd4f` |
| Repair | `3fcf24b31e3ba61819c4f71d1c1d0c9649065c8f` | `20414d822a42ffb897f92af16095418d76cbd3b4` | `478c446cbeaa99136d9424fcb59e1b60d1498439` |

The previous registered baseline supplies the historical runtime. The repair control starts at
the develop commit used for the wallet change and is a parent of the candidate. The workflow
checks both Git trees and dependency digests before taking any measurements.
