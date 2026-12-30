# Performance comparison for primary administrator controls

PR #350 updates ws, js-yaml and glob to address dependency audit findings.
Each comparison uses the candidate's root package manifest and lockfile.
Only these two files differ from each control's parent. The historical baseline
and develop each retain their own runtime code. The measurement scripts,
workloads and budgets are unchanged.

| Runtime | Parent | Dependency-only commit | Tree |
| --- | --- | --- | --- |
| Baseline | 94b2d28f6138ec950383708977e9203a969335f3 | 582a27743393d9751bcbb1f8bba9240de2988818 | 5ac0b3d693c4e7006416096addcd31d7c9e726d2 |
| Repair | 394cb5983da3cfc69c791a1ed2215149450c1884 | f6511d830f8201d8381949dd4a755756f084be73 | 48ba23e9c2ad13d2b15eaa9b638adb0802190047 |

The repair control is a parent of the candidate. R27 checks the Git trees and
all registered dependency file digests before running the comparisons.
