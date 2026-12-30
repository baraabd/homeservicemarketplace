# ShamCash QR reader performance controls

The payment screen imports jsQR 1.4.0 when verifying a wallet or reading an admin screenshot.
Both comparison builds use the same dependency tree as the application under test.
The controls include the Mongoose 9.13.5 and minimatch 11.0.28 audit updates and the new
wallet reader. The runtime source, workloads, measurement scripts and budgets stay unchanged.

| Runtime | Parent | Dependency-only commit | Tree |
| --- | --- | --- | --- |
| Baseline | d7de40b6970dd82cd194cac5bff6c08963802060 | 94b2d28f6138ec950383708977e9203a969335f3 | bf5218fae853e06214bbf50a5b6af9563c20b7ae |
| Repair | 38dbe7f57b4faf5cd08fa0ac916bb0d3a871d0c7 | 940be51713b80dc48e4090b2bb7dfa03e8d4653d | dc30cbcc5d9d730e2b5b75ed8694d6073b733f14 |

The baseline keeps the historical application code. The repair control retains the develop
runtime and is a parent of the candidate. The workflow verifies both Git trees and dependency
digests before taking any measurements.
