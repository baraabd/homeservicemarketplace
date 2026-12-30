# ShamCash QR reader performance controls

The payment screen imports jsQR 1.4.0 when verifying a wallet or reading an admin screenshot.
Both comparison builds use the same dependency tree as the application under test.
The controls include the Mongoose 9.13.5 and minimatch 11.0.28 audit updates and the new
wallet reader. The runtime source, workloads, measurement scripts and budgets stay unchanged.

| Runtime | Parent | Dependency-only commit | Tree |
| --- | --- | --- | --- |
| Baseline | d7de40b6970dd82cd194cac5bff6c08963802060 | 94b2d28f6138ec950383708977e9203a969335f3 | bf5218fae853e06214bbf50a5b6af9563c20b7ae |
| Repair | a7905412de36881bfbdf14dd0369e633d95a31fc | 671399c4b0c42cdc6a066dd19ff7c1c1c989f8f3 | 5096d37ba60606a95c2aaa244bdcf453ea09f8f6 |

The baseline keeps the historical application code. The repair control retains the develop
runtime and is a parent of the candidate. The workflow verifies both Git trees and dependency
digests before taking any measurements.
