# Owner passkey performance controls

The API and web browser now depend on SimpleWebAuthn. Each comparison commit updates only
the two application manifests and pnpm lockfile. Both preserve the corresponding runtime
source, workloads and budgets.

| Runtime  | Parent                                   | Dependency-only commit                   | Tree                                     |
| -------- | ---------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| baseline | 32e0e2e25a21f6487d987838217c089265498f9f | 8da2f0ff8e767d30f8197039a1eba4607750684b | dbc5b81322cc0735ce24ff6112e751a4574128e6 |
| repair   | 2bba327b10bc18f8f08d7b7a6a0f5bf56564a0e9 | 7ed54ed3e4e6a3c7bc79e12b75e80f2e3b116264 | 25e7079c787ffc74d4a953d2084e5e4d9944e4ab |

The historical control is retained on the perf/r27-owner-passkeys-371-baseline branch.
The repair control has the original develop base as its only parent and is merged into
the candidate. The existing R27 validator checks both trees and the full dependency
inventory before measurement.
